// The slices over the People list and their counts under the search.
// The slices are all and banned.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { listPeople, sliceParam, type PeopleSlice } from "@/lib/admin/people";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, type TestDb } from "./helpers/test-db";

const NOW = new Date("2026-10-27T12:00:00Z");

const ENV: Record<string, string> = { SITE_BASE_DOMAIN: "pages.example" };
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

/** One account, created at a fixed time. */
async function person(id: string): Promise<void> {
  await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com`, createdAt: NOW });
}

/** The ids in one slice under a text. */
async function ids(slice: PeopleSlice, text = ""): Promise<string[]> {
  return (await listPeople(text, slice, 1)).rows.map((r) => r.id).sort();
}

test("counts follow the search, and a slice combines with it", async () => {
  await person("anna");
  await person("anton");
  await person("bob");
  await db.insert(schema.accountBan).values({ userId: "anton", bannedByEmail: "a@instance.example" });

  const all = await listPeople("", "all", 1);
  expect(all.counts).toEqual({ all: 3, banned: 1 });

  const an = await listPeople("an", "banned", 1);
  expect(an.counts).toEqual({ all: 2, banned: 1 });
  expect(an.total).toBe(1);
  expect(an.rows.map((r) => r.id)).toEqual(["anton"]);

  expect(await ids("banned")).toEqual(["anton"]);
  // A slice with nobody in it under the search is still a list, just empty.
  const none = await listPeople("bob", "banned", 3);
  expect(none.rows).toEqual([]);
  expect(none.page).toBe(1);
});

test("an unknown slice in the address reads as all", () => {
  expect(sliceParam("banned")).toBe("banned");
  expect(sliceParam("unknown")).toBe("all");
  expect(sliceParam(undefined)).toBe("all");
  expect(sliceParam(["banned", "all"])).toBe("banned");
});
