// The overview's events feed once leads and remarks collapse.
//
// The collapsing is done in SQL, so it is asserted against a real migrated pglite DB:
// the day boundary, the per-form and per-version grouping and the keyset that walks
// four sources at once are all properties of the statements.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import type { LeadEntry } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { insertLead, markLeadRead } from "@/lib/leads/lead-repo";
import { revokeAccess } from "@/lib/projects/access";
import { decodeCursor, eventsPage, type SerializedEvent } from "@/lib/projects/events";
import { createDraft, createProject, deletePublication, type VersionRow } from "@/lib/projects/repo";

import { recordVersion } from "./helpers/versions";
import { createThread, setThreadResolved } from "@/lib/review/writes";

import { account } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const FIELDS: LeadEntry[] = [{ key: "name", type: "short_text", value: "Anna" }];
const HOST = "cake-shop.pages.example";

let db: TestDb;
let project: Awaited<ReturnType<typeof createProject>>;
let savedDomain: string | undefined;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  savedDomain = process.env.SITE_BASE_DOMAIN;
  process.env.SITE_BASE_DOMAIN = "pages.example";
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  project = await createProject("owner", { name: "Pâtisserie Maria", slug: "cake-shop" });
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  if (savedDomain === undefined) delete process.env.SITE_BASE_DOMAIN;
  else process.env.SITE_BASE_DOMAIN = savedDomain;
});

/** A lead stored on a given day — the collapsing is about days, so they are set. */
async function leadOn(day: string, formKey: string): Promise<string> {
  const row = await insertLead(project.id, formKey, FIELDS, HOST);
  await db
    .update(schema.lead)
    .set({ createdAt: new Date(day) })
    .where(eq(schema.lead.id, row.id));
  return row.id;
}

/** A remark on a version, written on a given day. */
async function remarkOn(on: VersionRow, day: string, author = "owner"): Promise<string> {
  const scope = { projectId: on.projectId, publicationId: on.id, version: on.version };
  const thread = await createThread(scope, account(author), {
    page: "/",
    selector: "body > h1",
    label: "Heading",
    body: "Edit",
  });
  await db
    .update(schema.reviewMessage)
    .set({ createdAt: new Date(day) })
    .where(eq(schema.reviewMessage.threadId, thread.id));
  return thread.id;
}

/**
 * Share the project by writing the grant row directly.
 *
 * Not through the grant function: that one also sends its own message, off the
 * caller's path, and its database reads would then land after this file has closed its
 * database. What a grant sends is asserted in notifications-access.test.ts; what the
 * feed reads is the row.
 */
async function share(userId: string): Promise<void> {
  await db.insert(schema.projectAccess).values({
    id: `access-${userId}`,
    projectId: project.id,
    userId,
  });
}

/** The feed's first page, as the overview renders it. */
async function feed(): Promise<SerializedEvent[]> {
  return (await eventsPage(project.id)).events;
}

/** One kind of row out of a page. */
function rows<K extends SerializedEvent["kind"]>(
  events: SerializedEvent[],
  kind: K,
): Extract<SerializedEvent, { kind: K }>[] {
  const matches = (event: SerializedEvent): event is Extract<SerializedEvent, { kind: K }> =>
    event.kind === kind;
  return events.filter(matches);
}

test("a day's leads through one form are one row with their count and the last time", async () => {
  await leadOn("2026-08-21T10:00:00.000Z", "order");
  await leadOn("2026-08-21T14:20:00.000Z", "order");
  await leadOn("2026-08-21T12:00:00.000Z", "order");

  const collapsed = rows(await feed(), "leads");
  expect(collapsed).toHaveLength(1);
  expect(collapsed[0]?.count).toBe(3);
  expect(collapsed[0]?.formKey).toBe("order");
  // The time of the LAST one of the day.
  expect(collapsed[0]?.at).toBe("2026-08-21T14:20:00.000Z");
});

test("another form and another day each get a row of their own", async () => {
  await leadOn("2026-08-21T10:00:00.000Z", "order");
  await leadOn("2026-08-21T11:00:00.000Z", "callback");
  await leadOn("2026-08-20T18:03:00.000Z", "callback");

  const collapsed = rows(await feed(), "leads");
  expect(collapsed).toHaveLength(3);
  // Newest first, and no row straddles two dates.
  expect(collapsed.map((row) => `${row.at.slice(0, 10)}:${row.formKey}`)).toEqual([
    "2026-08-21:callback",
    "2026-08-21:order",
    "2026-08-20:callback",
  ]);
});

test("a collapsed row does not change when a lead is opened or a thread is closed", async () => {
  const id = await leadOn("2026-08-21T10:00:00.000Z", "order");
  const version = await recordVersion(project.id, null, "", "owner", 1024);
  const thread = await remarkOn(version, "2026-08-21T13:41:00.000Z");
  const before = await feed();

  await markLeadRead(project.id, id);
  expect(await setThreadResolved(project.id, thread, "owner", true)).toBe("changed");

  // The row is a fact about the day; whether anyone has dealt with it lives where the
  // row points.
  expect(rows(await feed(), "leads")).toEqual(rows(before, "leads"));
  expect(rows(await feed(), "remarks")).toEqual(rows(before, "remarks"));
});

test("a day's remarks on one version are one row with their count and the version", async () => {
  const version = await recordVersion(project.id, null, "", "owner", 1024);
  await remarkOn(version, "2026-08-21T12:00:00.000Z");
  await remarkOn(version, "2026-08-21T13:41:00.000Z", "anna");
  await remarkOn(version, "2026-08-20T09:00:00.000Z");

  const collapsed = rows(await feed(), "remarks");
  expect(collapsed).toHaveLength(2);
  expect(collapsed[0]?.count).toBe(2);
  expect(collapsed[0]?.version).toBe(version.version);
  expect(collapsed[0]?.at).toBe("2026-08-21T13:41:00.000Z");
  expect(collapsed[1]?.count).toBe(1);
});

test("remarks keep their row, on the version they were left on, once that version is gone", async () => {
  const version = await recordVersion(project.id, null, "", "owner", 1024);
  await remarkOn(version, "2026-08-21T12:00:00.000Z");
  const draft = await createDraft(project.id, null, "", "owner");
  await remarkOn(draft, "2026-08-21T13:00:00.000Z");
  await deletePublication(draft.id);

  // The threads are the project's: a discarded draft takes its files,
  // not what was said on it.
  const collapsed = rows(await feed(), "remarks");
  expect(collapsed.map((row) => [row.version, row.count])).toEqual([
    [draft.version, 1],
    [version.version, 1],
  ]);
});

test("access given to somebody is its own row, and it survives the revocation", async () => {
  await share("anna");

  const granted = rows(await feed(), "access");
  expect(granted).toHaveLength(1);
  // Their name, or the email their account signs in with when they set none.
  expect(granted[0]?.member).toBe("anna");

  expect(await revokeAccess(project.id, "anna")).toBe(true);
  // The history of the project does not stop being true when somebody leaves it.
  expect(rows(await feed(), "access")).toHaveLength(1);
});

test("a member reads the whole history, including what happened before they were let in", async () => {
  await recordVersion(project.id, "First version", "", "owner", 1024);
  await leadOn("2026-08-20T10:00:00.000Z", "order");
  await share("anna");

  // The feed is one history for everyone who reaches the project — it takes no viewer
  // at all, which is exactly what keeps the feed quiet about it.
  const events = await feed();
  expect(rows(events, "version")).toHaveLength(1);
  expect(rows(events, "leads")).toHaveLength(1);
  expect(rows(events, "access")).toHaveLength(1);
});

test("the four kinds are ordered together, newest first, and paginate without loss", async () => {
  // Twelve rows across four kinds: more than one page, so the boundary is exercised.
  const version = await recordVersion(project.id, null, "", "owner", 1024);
  await share("anna");
  for (let day = 10; day < 15; day++) {
    await leadOn(`2026-08-${day}T10:00:00.000Z`, "order");
    await remarkOn(version, `2026-08-${day}T11:00:00.000Z`);
  }

  const first = await eventsPage(project.id);
  expect(first.events).toHaveLength(10);
  expect(first.nextCursor).not.toBeNull();
  const cursor = decodeCursor(first.nextCursor);
  if (cursor === null) throw new Error("expected a usable cursor");
  const second = await eventsPage(project.id, cursor);

  const all = [...first.events, ...second.events];
  expect(all).toHaveLength(12);
  // Each row exactly once, and the whole list is newest-first.
  const keys = all.map((event) => `${event.kind}:${event.at}`);
  expect(new Set(keys).size).toBe(12);
  const times = all.map((event) => Date.parse(event.at));
  expect([...times].sort((a, b) => b - a)).toEqual(times);
});

test("a collapsed day survives a page boundary without being counted twice", async () => {
  // One day, one form, its two leads far apart, and enough versions between them to
  // push the page boundary into the middle of that day. A pre-filter that cut by the
  // cursor rather than by the day would TRUNCATE this group on the second page:
  // its max would drop to the surviving lead, it would qualify again, and the same
  // day would come back with the leftover half of its count.
  await leadOn("2026-08-21T01:00:00.000Z", "order");
  await leadOn("2026-08-21T23:30:00.000Z", "order");
  for (let hour = 12; hour < 23; hour++) {
    const version = await recordVersion(project.id, null, "", "owner", 1024);
    await db
      .update(schema.publication)
      .set({ publishedAt: new Date(`2026-08-21T${String(hour).padStart(2, "0")}:00:00.000Z`) })
      .where(eq(schema.publication.id, version.id));
  }

  const first = await eventsPage(project.id);
  const cursor = decodeCursor(first.nextCursor);
  if (cursor === null) throw new Error("expected a usable cursor");
  const second = await eventsPage(project.id, cursor);

  const collapsed = rows([...first.events, ...second.events], "leads");
  // One row, counted once and whole.
  expect(collapsed).toHaveLength(1);
  expect(collapsed[0]?.count).toBe(2);
});

test("a project with nothing on it has an empty feed and no cursor", async () => {
  const page = await eventsPage(project.id);
  expect(page.events).toEqual([]);
  expect(page.nextCursor).toBeNull();
});
