// An instance without a single account makes its first administrator, once.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { accounts } from "@/extensions/accounts";

import { awaitsFirstAdmin, createFirstAdmin } from "../lib/account/first-launch";
import { setTestDb } from "../lib/db";

import { closeTestDb, makeTestDb, seedUser } from "./helpers/test-db";

let db: Awaited<ReturnType<typeof makeTestDb>>;
// One object for the whole run, and other files open sign-up on it: given back as it was.
const selfSignUp = accounts.selfSignUp;

beforeEach(async () => {
  accounts.selfSignUp = false;
  db = await makeTestDb();
  setTestDb(db);
});

afterEach(async () => {
  accounts.selfSignUp = selfSignUp;
  setTestDb(undefined);
  await closeTestDb(db);
});

/** Post the form the screen sends. */
async function post(body: unknown): Promise<Response> {
  const { POST } = await import("../app/api/account/first-admin/route");
  return POST(
    new Request("http://localhost/api/account/first-admin", { method: "POST", body: JSON.stringify(body) }),
  );
}

test("the first account is an administrator with a password, and the offer ends there", async () => {
  expect(await awaitsFirstAdmin()).toBe(true);

  expect((await post({ email: " Anna@Example.com ", password: "long enough" })).status).toBe(201);

  const people = await db.query.user.findMany();
  expect(people.map(({ email, isAdmin }) => ({ email, isAdmin }))).toEqual([
    { email: "anna@example.com", isAdmin: true },
  ]);
  expect(await db.query.account.findMany()).toHaveLength(1);
  expect(await awaitsFirstAdmin()).toBe(false);
  expect((await post({ email: "eve@example.com", password: "long enough" })).status).toBe(404);
  expect(await db.query.user.findMany()).toHaveLength(1);
});

test("two people at once leave one administrator", async () => {
  const outcomes = await Promise.all([
    createFirstAdmin("a@example.com", "long enough"),
    createFirstAdmin("b@example.com", "long enough"),
  ]);

  expect(outcomes.sort()).toEqual(["closed", "created"]);
  expect(await db.query.user.findMany()).toHaveLength(1);
});

test("an instance with an ordinary account is closed too", async () => {
  await seedUser(db, "u1", "member@example.com");

  expect((await post({ email: "eve@example.com", password: "long enough" })).status).toBe(404);
});

test("a bad email or password makes nothing", async () => {
  expect((await post({ email: "anna", password: "long enough" })).status).toBe(400);
  expect((await post({ email: "anna@example.com", password: "short" })).status).toBe(400);
  expect((await post({ email: "anna@example.com" })).status).toBe(400);
  expect(await db.query.user.findMany()).toHaveLength(0);
});

test("where people sign up themselves there is no first launch", async () => {
  accounts.selfSignUp = true;

  expect(await awaitsFirstAdmin()).toBe(false);
  expect((await post({ email: "eve@example.com", password: "long enough" })).status).toBe(404);
});
