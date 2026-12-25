// Limits against abuse: throttle counters that every machine of
// the app shares (Postgres, not process memory), and a daily ceiling on how many
// different people one account sends invitation emails to.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { accessMailSettled } from "@/lib/notifications/access";
import { withinInviteRecipientCap } from "@/lib/projects/invite-recipients";
import { grantAccess, grantRequested } from "@/lib/projects/invites";
import { createProject, type Project } from "@/lib/projects/repo";
import { shareProjectWith } from "@/lib/projects/sharing-actions";
import { createSlidingWindow } from "@/lib/rate-limit";

import { makeEnvHelpers } from "./helpers/env";
import { captureMail, type MailCapture } from "./helpers/mail";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ENV = {
  ACCESS_GRANT_WINDOW_SECONDS: "300",
  ACCESS_GRANT_MAX: "100",
  ACCESS_CREATE_MAX: "100",
  ACCESS_SHARE_MAX: "100",
  INVITE_RECIPIENTS_WINDOW_SECONDS: "86400",
  INVITE_RECIPIENTS_MAX: "5",
  INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: "2",
  INVITE_NEW_ACCOUNT_DAYS: "7",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

const DAY_MS = 86_400_000;
const realNow = Date.now;

let db: TestDb;
let mail: MailCapture;
let saved: Map<string, string | undefined>;
let project: Project;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  mail = captureMail();
  await seedUser(db, "owner", "owner@example.com");
  project = await createProject("owner", { name: "Cake shop", slug: "cake-shop" });
});

afterEach(async () => {
  Date.now = realNow;
  await accessMailSettled();
  mail.restore();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

/** Make the owner's account as old as `days`, so the established cap applies. */
async function ageOwner(days: number): Promise<void> {
  await db
    .update(schema.user)
    .set({ createdAt: new Date(Date.now() - days * DAY_MS) })
    .where(eq(schema.user.id, "owner"));
}

// --- shared throttle counters ----------------------------------------------------

test("two windows over one bucket spend one allowance, as two machines would", async () => {
  // A module per machine builds its own window object; the count must still be one.
  const a = createSlidingWindow("test-bucket");
  const b = createSlidingWindow("test-bucket");
  expect(await a.allow("k", 60, 2)).toBe(true);
  expect(await b.allow("k", 60, 2)).toBe(true);
  expect(await a.allow("k", 60, 2)).toBe(false);
  // Another bucket is another action's allowance.
  expect(await createSlidingWindow("other-bucket").allow("k", 60, 2)).toBe(true);
});

test("a batch that does not fit spends nothing, and the window slides", async () => {
  let now = 1_800_000_000_000;
  Date.now = () => now;
  const w = createSlidingWindow("test-batch");
  expect(await w.allow("k", 60, 3, 2)).toBe(true);
  expect(await w.allow("k", 60, 3, 2)).toBe(false);
  // The refused batch was not charged: one slot is still free.
  expect(await w.peek("k", 60, 3)).toBe(true);
  expect(await w.allow("k", 60, 3)).toBe(true);
  expect(await w.allow("k", 60, 3)).toBe(false);
  now += 61_000;
  expect(await w.allow("k", 60, 3, 3)).toBe(true);
});

test("concurrent attempts on one key never spend more than the limit", async () => {
  const w = createSlidingWindow("test-race");
  const results = await Promise.all(Array.from({ length: 6 }, async () => await w.allow("k", 60, 3)));
  expect(results.filter(Boolean)).toHaveLength(3);
});

// --- invitation recipients per day ------------------------------------------------

test("a new account reaches only a few different people a day", async () => {
  const shared = await shareProjectWith("owner", project, ["a@example.com", "b@example.com"]);
  expect(shared.kind).toBe("shared");
  // A third person is over the new account's cap, whatever the surface.
  expect((await shareProjectWith("owner", project, ["c@example.com"])).kind).toBe("too-many-attempts");
  expect(await withinInviteRecipientCap("owner", ["c@example.com"])).toBe(false);
  // Nobody was written or mailed for the refused one.
  await accessMailSettled();
  expect(mail.to("c@example.com")).toHaveLength(0);
});

test("people already reached today are free, so re-sending to them is not refused", async () => {
  await shareProjectWith("owner", project, ["a@example.com", "b@example.com"]);
  expect(await withinInviteRecipientCap("owner", ["A@example.com", "b@example.com"])).toBe(true);
});

test("a whole list over the cap is refused before any of it is sent", async () => {
  const outcome = await shareProjectWith("owner", project, ["a@example.com", "b@example.com", "c@example.com"]);
  expect(outcome.kind).toBe("too-many-attempts");
  await accessMailSettled();
  expect(mail.sent).toHaveLength(0);
});

test("an established account gets the larger cap", async () => {
  await ageOwner(30);
  const five = ["a", "b", "c", "d", "e"].map((x) => `${x}@example.com`);
  expect((await shareProjectWith("owner", project, five)).kind).toBe("shared");
  expect((await shareProjectWith("owner", project, ["f@example.com"])).kind).toBe("too-many-attempts");
});

test("the count covers every project of the owner and existing accounts too", async () => {
  await seedUser(db, "anna", "anna@example.com");
  const second = await createProject("owner", { name: "Bakery", slug: "bakery" });
  expect((await grantAccess(project, "anna@example.com")).kind).toBe("granted");
  expect((await grantAccess(second, "x@example.com")).kind).toBe("invited");
  expect(await withinInviteRecipientCap("owner", ["y@example.com"])).toBe(false);
});

test("a revoked invitation still counts: its email went out", async () => {
  await shareProjectWith("owner", project, ["a@example.com", "b@example.com"]);
  await db.update(schema.projectInvite).set({ revokedAt: new Date() });
  expect(await withinInviteRecipientCap("owner", ["c@example.com"])).toBe(false);
});

test("letting in someone who asked is not the owner reaching out", async () => {
  await seedUser(db, "anna", "anna@example.com");
  await seedUser(db, "bob", "bob@example.com");
  for (const id of ["anna", "bob"]) {
    await db.insert(schema.accessRequest).values({ id: `r-${id}`, projectId: project.id, userId: id });
    await db
      .update(schema.accessRequest)
      .set({ status: "granted" })
      .where(eq(schema.accessRequest.id, `r-${id}`));
    await grantRequested(project.id, id, "view");
  }
  expect(await withinInviteRecipientCap("owner", ["a@example.com", "b@example.com"])).toBe(true);
});

test("yesterday's recipients no longer count", async () => {
  await shareProjectWith("owner", project, ["a@example.com", "b@example.com"]);
  // Date the invitations a day back; ageing the account keeps the new-account cap out of it.
  await ageOwner(30);
  await db.update(schema.projectInvite).set({ createdAt: new Date(Date.now() - DAY_MS - 1000) });
  // The check's reservations for those emails age with them.
  await db.update(schema.throttleHit).set({ at: new Date(Date.now() - DAY_MS - 1000) });
  const five = ["c", "d", "e", "f", "g"].map((x) => `${x}@example.com`);
  expect(await withinInviteRecipientCap("owner", five)).toBe(true);
});

test("a burst of parallel requests cannot pass the cap together", async () => {
  // Each request names a fresh address; unserialised, all of them would read "0 reached".
  await ageOwner(30);
  const verdicts = await Promise.all(
    Array.from({ length: 12 }, async (_, i) => await withinInviteRecipientCap("owner", [`p${i}@example.com`])),
  );
  expect(verdicts.filter(Boolean)).toHaveLength(5);
  // The reserved ones count for the next request too, before any email row exists.
  expect(await withinInviteRecipientCap("owner", ["late@example.com"])).toBe(false);
  expect(await withinInviteRecipientCap("owner", ["p0@example.com"])).toBe(verdicts[0]);
});
