// The core starts from one migration holding the whole schema. A database that
// went through the migrations before it goes on; one stopped halfway is refused.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";

import journal from "../drizzle/meta/_journal.json";
import { BASELINE_AT, migrationSets, refuseOlderDatabase } from "../lib/db/migrations";

import { closeTestDb, makeTestDb, seedUser } from "./helpers/test-db";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NEWEST_AT = Math.max(...journal.entries.map((entry) => entry.when));

let db: Awaited<ReturnType<typeof makeTestDb>>;

beforeEach(async () => {
  db = await makeTestDb();
});

afterEach(async () => {
  await closeTestDb(db);
});

/** Make the journal look like the one of a database whose last migration ran at `at`. */
async function journalEndsAt(at: number): Promise<void> {
  await db.execute(sql`delete from drizzle.__drizzle_migrations`);
  await db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('older', ${at})`);
}

test("a database with every older migration skips the first one and keeps its rows", async () => {
  await seedUser(db, "u1", "owner@example.com");
  // The test database already has the whole schema, so its journal ends at the newest
  // migration; the first one, dated before it, must not run again over the tables.
  expect(NEWEST_AT).toBeGreaterThanOrEqual(BASELINE_AT);
  await journalEndsAt(NEWEST_AT);

  await refuseOlderDatabase(db);
  for (const set of migrationSets(ROOT)) await migrate(db, set);

  expect((await db.query.user.findMany()).map((row) => row.id)).toEqual(["u1"]);
});

test("a database stopped before the last older migration is refused", async () => {
  await journalEndsAt(BASELINE_AT - 1);

  await expect(refuseOlderDatabase(db)).rejects.toThrow("Start the last release that still carries the older migrations");
});

test("an empty database is let through", async () => {
  await db.execute(sql`drop schema drizzle cascade`);

  await refuseOlderDatabase(db);
});
