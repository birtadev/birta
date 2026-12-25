// The owner's password switch in the panel. A value shorter than the
// minimum is refused, "on" stores it and hands it back for the owner to copy, "off"
// keeps it for the next time the switch goes on, and only the owner's session gets in.
// The agent credential being refused is covered in agent-settings-surface.test.ts.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { PASSWORD_MIN_LENGTH } from "@/lib/publish/projects-access";

import * as authModule from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { accessMailSettled } from "@/lib/notifications/access";
import { grantAccess } from "@/lib/projects/invites";
import { createProject, type Project } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// Snapshot at eval time: mock.module is global and live, so the stand-in session keeps
// every other export of the module and the real one is put back after each test.
const realAuth = { ...authModule };

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  // The stored password is encrypted under a key derived from this secret.
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let cake: Project;

/** Stand in for the panel session of one account. */
function mockSession(userId: string): void {
  mock.module("@/lib/auth", () => ({
    ...realAuth,
    getAuth: () => ({
      api: { getSession: () => Promise.resolve({ user: { id: userId, email: `${userId}@example.com` } }) },
    }),
  }));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  cake = await createProject("owner", { name: "Cake", slug: "cake" });
});

afterEach(async () => {
  // A grant fires an email nobody awaits; let it finish first.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => realAuth);
});

/** PUT the password the way the panel's switch sends it. */
async function put(body: unknown): Promise<Response> {
  const { PUT } = await import("../app/api/projects/[slug]/password/route");
  return PUT(
    new Request("http://app/api/projects/cake/password", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ slug: "cake" }) },
  );
}

/** Whether the project's password is in force, as stored. */
async function passwordOn(): Promise<boolean | undefined> {
  const [row] = await db.select().from(schema.project);
  return row?.passwordOn;
}

test("a password shorter than the minimum is refused and nothing is switched on", async () => {
  mockSession("owner");
  const res = await put({ on: true, password: "a".repeat(PASSWORD_MIN_LENGTH - 1) });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "too_short", min: 6 });
  expect(await passwordOn()).toBe(false);
});

test("switching it on stores the value and hands it back to the owner", async () => {
  mockSession("owner");
  const res = await put({ on: true, password: "letmein" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ on: true, password: "letmein" });
  expect(await passwordOn()).toBe(true);
  // Stored encrypted, never as the plain value.
  const [row] = await db.select().from(schema.project);
  expect(JSON.stringify(row)).not.toContain("letmein");
});

test("switching it off keeps the value for the next time it goes on", async () => {
  mockSession("owner");
  await put({ on: true, password: "letmein" });

  const res = await put({ on: false });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ on: false, password: "letmein" });
  expect(await passwordOn()).toBe(false);
});

test("a body that is neither off nor on-with-a-value is refused", async () => {
  mockSession("owner");
  for (const body of [{}, { on: true }, { on: "yes" }, { on: true, password: 123456 }]) {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid" });
  }
  expect(await passwordOn()).toBe(false);
});

test("a member, even an editor, is told the password is the owner's", async () => {
  await grantAccess(cake, "anna@example.com", "edit");
  mockSession("anna");
  const res = await put({ on: true, password: "letmein" });
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({ code: "owner_only" });
  expect(await passwordOn()).toBe(false);
});
