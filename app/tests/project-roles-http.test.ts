// What each member role may do through the panel's content routes.
// "comment" and "view" are turned away from every editing route with role_too_low;
// "edit" goes through; dropping a published version out of the history stays the
// owner's alone. Driven through the route handlers with a stand-in session, so the
// guard in front of each route is exercised rather than inspected.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import * as authModule from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { accessMailSettled } from "@/lib/notifications/access";
import { grantAccess } from "@/lib/projects/invites";
import { createDraft, createProject, setActivePublication, type Project } from "@/lib/projects/repo";
import type { MemberRole } from "@/lib/publish/projects-access";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3 } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Snapshot at eval time: mock.module is global and live, so the stand-in session keeps
// every other export of the module and the real one is put back after each test.
const realAuth = { ...authModule };

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  LOG_LEVEL: "error",
  ANALYTICS_SALT: "test-analytics-salt-0123456789abcdef",
  ANALYTICS_TIMEZONE: "UTC",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let cake: Project;
// The live version by row id, and an older published one by the number routes name it by.
let liveId: string;
let olderId: string;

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
  // Deleting a version drops its files best-effort; keep that off the network.
  memS3(newStore());
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  cake = await createProject("owner", { name: "Cake", slug: "cake" });
  const older = await recordVersion(cake.id, "first", "", "owner", 10);
  const live = await recordVersion(cake.id, "second", "", "owner", 10);
  await setActivePublication(cake.id, live.id);
  liveId = live.id;
  olderId = String(older.version);
});

afterEach(async () => {
  // A grant fires an email nobody awaits; let it finish first.
  await accessMailSettled();
  restoreS3();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => realAuth);
});

/** A JSON request the way the panel sends it. */
function json(method: string, path: string, body?: unknown): Request {
  return new Request(`http://app${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

interface Call {
  name: string;
  run: () => Promise<Response>;
}

/** Every editing route a member below "edit" must be turned away from, as one table. */
function editingCalls(): Call[] {
  const slug = { params: Promise.resolve({ slug: "cake" }) };
  const version = (id: string): { params: Promise<{ slug: string; id: string }> } => ({
    params: Promise.resolve({ slug: "cake", id }),
  });
  return [
    {
      name: "PATCH rename",
      run: async () => (await import("../app/api/projects/[slug]/route")).PATCH(json("PATCH", "/api/projects/cake", { name: "Pie" }), slug),
    },
    {
      name: "POST publish",
      run: async () =>
        (await import("../app/api/projects/[slug]/versions/[id]/publish/route")).POST(
          json("POST", `/api/projects/cake/versions/${olderId}/publish`, {}),
          version(olderId),
        ),
    },
    {
      name: "POST rollback",
      run: async () =>
        (await import("../app/api/projects/[slug]/versions/[id]/rollback/route")).POST(
          json("POST", `/api/projects/cake/versions/${olderId}/rollback`, {}),
          version(olderId),
        ),
    },
    {
      name: "DELETE version",
      run: async () =>
        (await import("../app/api/projects/[slug]/versions/[id]/route")).DELETE(
          json("DELETE", `/api/projects/cake/versions/${olderId}`),
          version(olderId),
        ),
    },
    {
      name: "GET analytics",
      run: async () => (await import("../app/api/projects/[slug]/analytics/route")).GET(json("GET", "/api/projects/cake/analytics"), slug),
    },
    {
      name: "GET events",
      run: async () => (await import("../app/api/projects/[slug]/events/route")).GET(json("GET", "/api/projects/cake/events"), slug),
    },
  ];
}

const BELOW_EDIT: MemberRole[] = ["comment", "view"];

describe.each(BELOW_EDIT)("a member who can %s", (role) => {
  test("is turned away from every editing route with role_too_low, and nothing changes", async () => {
    await grantAccess(cake, "anna@example.com", role);
    mockSession("anna");

    for (const call of editingCalls()) {
      const res = await call.run();
      // The name rides along so a failure says which route let the member through.
      expect({ route: call.name, status: res.status }).toEqual({ route: call.name, status: 403 });
      expect(await res.json()).toMatchObject({ code: "role_too_low" });
    }
    const [row] = await db.select().from(schema.project);
    expect(row).toMatchObject({ name: "Cake", activePublicationId: liveId });
    expect(await db.select().from(schema.publication)).toHaveLength(2);
  });
});

test("an editor renames the project and throws a draft away", async () => {
  await grantAccess(cake, "anna@example.com", "edit");
  mockSession("anna");
  const { PATCH } = await import("../app/api/projects/[slug]/route");

  const renamed = await PATCH(json("PATCH", "/api/projects/cake", { name: "Pie" }), {
    params: Promise.resolve({ slug: "cake" }),
  });
  expect(renamed.status).toBe(200);
  const [row] = await db.select().from(schema.project);
  expect(row?.name).toBe("Pie");

  const draft = await createDraft(cake.id, null, "", "anna");
  const { DELETE } = await import("../app/api/projects/[slug]/versions/[id]/route");
  const dropped = await DELETE(json("DELETE", `/api/projects/cake/versions/${draft.version}`), {
    params: Promise.resolve({ slug: "cake", id: String(draft.version) }),
  });
  expect(dropped.status).toBe(200);
  expect(await dropped.json()).toMatchObject({ status: "deleted", wasDraft: true });
});

test("a published version leaves the history only by the owner's hand", async () => {
  await grantAccess(cake, "anna@example.com", "edit");
  const { DELETE } = await import("../app/api/projects/[slug]/versions/[id]/route");
  const ctx = (): { params: Promise<{ slug: string; id: string }> } => ({
    params: Promise.resolve({ slug: "cake", id: olderId }),
  });

  mockSession("anna");
  const editor = await DELETE(json("DELETE", `/api/projects/cake/versions/${olderId}`), ctx());
  expect(editor.status).toBe(403);
  expect(await editor.json()).toMatchObject({ code: "owner_only" });
  expect(await db.select().from(schema.publication)).toHaveLength(2);

  mockSession("owner");
  const owner = await DELETE(json("DELETE", `/api/projects/cake/versions/${olderId}`), ctx());
  expect(owner.status).toBe(200);
  expect(await owner.json()).toMatchObject({ status: "deleted", wasDraft: false });
  expect(await db.select().from(schema.publication)).toHaveLength(1);
});
