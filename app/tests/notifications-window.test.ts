// The window itself: when a digest opens, what folds into it, and what
// taking a batch out of the queue guarantees.
//
// Against a real migrated pglite DB, because every promise here is a property of the
// statements — the DELETE ... RETURNING claim and the `min(created_at)` that IS the
// window — and none of them would be exercised by a fake.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { LeadEntry } from "@/lib/publish";
import { insertLead } from "@/lib/leads/lead-repo";
import {
  WINDOWS_PER_PASS,
  claimWindow,
  dueWindows,
  enqueueLead,
  subjectIds,
} from "@/lib/notifications/queue";
import { createProject } from "@/lib/projects/repo";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const FIELDS: LeadEntry[] = [{ key: "name", type: "short_text", value: "Anna" }];
const HOST = "cake-shop.pages.example";
// Fifteen minutes, as the deployment sets it.
const WINDOW = 900;

let db: TestDb;
let projectId: string;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  const project = await createProject("owner", { name: "Cake shop", slug: "cake-shop" });
  projectId = project.id;
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
});

/** Store a lead and queue it, the way intake does. */
async function arrive(): Promise<string> {
  const row = await insertLead(projectId, "order", FIELDS, HOST);
  await enqueueLead(projectId, row.id);
  return row.id;
}

/**
 * When the project's leads window opened — the oldest row waiting in it, which is what
 * the window IS (there is no window row). Read straight from the table: the sweep
 * asks the same question in SQL, and a test that went through its helper would be
 * asserting the helper rather than the property.
 */
async function openedAt(): Promise<Date | null> {
  const [row] = await db
    .select({ at: schema.notificationPending.createdAt })
    .from(schema.notificationPending)
    .where(
      and(
        eq(schema.notificationPending.projectId, projectId),
        eq(schema.notificationPending.kind, "lead"),
      ),
    )
    .orderBy(asc(schema.notificationPending.createdAt))
    .limit(1);
  return row?.at ?? null;
}

/** Age the whole queue by moving its rows back in time — a window that has run out. */
async function ageQueue(seconds: number): Promise<void> {
  await db.execute(
    `update notification_pending set created_at = created_at - interval '${seconds} seconds'`,
  );
}

test("the first lead opens a window and the ones after it fold into the same one", async () => {
  const first = await arrive();
  const opened = await openedAt();
  expect(opened).not.toBeNull();

  const second = await arrive();
  const third = await arrive();
  // Still the one window: its opening time did not move when the others arrived.
  expect((await openedAt())?.getTime()).toBe(opened?.getTime());

  await ageQueue(WINDOW + 1);
  const batch = await claimWindow(projectId, "lead");
  expect(subjectIds(batch, "lead")).toEqual([first, second, third]);
});

test("leads that share a timestamp keep the order they arrived in", async () => {
  const first = await arrive();
  const second = await arrive();
  const third = await arrive();
  // The same instant for all three — which is what two submissions landing together
  // actually look like, and what makes a uuid or a timestamp useless as the order.
  await db.execute(`update notification_pending set created_at = now() - interval '${WINDOW + 1} seconds'`);

  expect(subjectIds(await claimWindow(projectId, "lead"), "lead")).toEqual([
    first,
    second,
    third,
  ]);
});

test("a window is not due before its time and is due after it", async () => {
  await arrive();
  expect(await dueWindows(WINDOW)).toEqual([]);

  await ageQueue(WINDOW + 1);
  expect(await dueWindows(WINDOW)).toEqual([{ projectId, kind: "lead" }]);
});

test("taking a batch empties the queue, so the next lead opens a new window", async () => {
  const first = await arrive();
  await ageQueue(WINDOW + 1);

  const batch = await claimWindow(projectId, "lead");
  expect(subjectIds(batch, "lead")).toEqual([first]);
  // The slot is free in the same statement: nothing is left waiting to be tidied up.
  expect(await openedAt()).toBeNull();

  const second = await arrive();
  expect(await openedAt()).not.toBeNull();
  // And the new window is not due yet — it opened just now, not when the first did.
  expect(await dueWindows(WINDOW)).toEqual([]);

  await ageQueue(WINDOW + 1);
  expect(subjectIds(await claimWindow(projectId, "lead"), "lead")).toEqual([second]);
});

test("only one claim of a window ever gets the batch", async () => {
  await arrive();
  await arrive();
  await ageQueue(WINDOW + 1);

  // What two machines sweeping at the same moment do. The claim is one statement, so
  // exactly one of them comes back with the rows and the other with nothing.
  const [left, right] = await Promise.all([
    claimWindow(projectId, "lead"),
    claimWindow(projectId, "lead"),
  ]);
  expect(left.length + right.length).toBe(2);
  expect(Math.min(left.length, right.length)).toBe(0);
});

test("leads and remarks are separate windows of the same project", async () => {
  await arrive();
  await ageQueue(WINDOW + 1);
  // The remark queue is untouched by a leads window closing.
  expect(await dueWindows(WINDOW)).toEqual([{ projectId, kind: "lead" }]);
  expect(await claimWindow(projectId, "remark")).toEqual([]);
  expect((await claimWindow(projectId, "lead")).length).toBe(1);
});

test("a backlog is taken oldest first, a bounded number of windows per pass", async () => {
  // More overdue windows than one pass takes on, each on its own project so they are
  // separate windows rather than one long one.
  const projects: string[] = [];
  for (let i = 0; i < WINDOWS_PER_PASS + 3; i++) {
    const slug = `site-${String(i).padStart(3, "0")}`;
    const created = await createProject("owner", { name: slug, slug });
    projects.push(created.id);
    const row = await insertLead(created.id, "order", FIELDS, HOST);
    await enqueueLead(created.id, row.id);
    await db.execute(
      `update notification_pending set created_at = now() - interval '${WINDOW + 100 - i} seconds'
       where project_id = '${created.id}'`,
    );
  }

  const first = await dueWindows(WINDOW);
  // Bounded, so a pass stays finite however far behind the queue has fallen — and
  // ordered by age, so nobody waits behind a backlog that keeps growing in front of them.
  expect(first).toHaveLength(WINDOWS_PER_PASS);
  expect(first.map((window) => window.projectId)).toEqual(
    projects.slice(0, WINDOWS_PER_PASS),
  );

  for (const window of first) await claimWindow(window.projectId, window.kind);
  // The rest is not lost: it goes out on the next pass.
  expect(await dueWindows(WINDOW)).toHaveLength(3);
});

test("a row the code could not read is refused rather than stored", async () => {
  const row = await insertLead(projectId, "order", FIELDS, HOST);
  // A kind nothing claims would leave its window overdue for ever, and enough of them
  // would fill every slot of every pass — so the database refuses the row instead.
  // Wrapped in a real promise: drizzle's query object is a thenable, and `rejects`
  // wants something it can await.
  await expect(
    (async () => {
      await db.execute(
        `insert into notification_pending (id, project_id, kind, lead_id)
         values ('bad', '${projectId}', 'payment', '${row.id}')`,
      );
    })(),
  ).rejects.toThrow();
  // And a subject that does not match the kind, for the same reason: it would be
  // claimed and then found to describe nothing.
  await expect(
    (async () => {
      await db.execute(
        `insert into notification_pending (id, project_id, kind, message_id)
         values ('bad2', '${projectId}', 'lead', null)`,
      );
    })(),
  ).rejects.toThrow();
});

test("a lead deleted before its window closes leaves nothing behind in the queue", async () => {
  const id = await arrive();
  await db.execute(`delete from lead where id = '${id}'`);
  // The queue row went with it (cascade), so the window is simply not there any more.
  expect(await openedAt()).toBeNull();
});
