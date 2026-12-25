// Asking the owner for access or for the next role, and the owner's
// answer — grant with a role, or decline. Against pglite, so "one request until it is
// decided" is the unique index doing its job rather than a described rule.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as authModule from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { accessMailSettled } from "@/lib/notifications/access";
import { projectForUser } from "@/lib/projects/access";
import {
  decideRequest,
  hasPendingRequest,
  listPendingRequests,
  requestAccess,
} from "@/lib/projects/access-requests";
import { grantAccess } from "@/lib/projects/invites";
import { createProject, type Project } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// Snapshot at eval time: mock.module is global and live, so the stand-in session keeps
// every other export of the module and the real one is put back after each test.
const realAuth = { ...authModule };

const ENV = { SITE_BASE_DOMAIN: "pages.example", BETTER_AUTH_URL: "https://instance.example", LOG_LEVEL: "error" };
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
  await seedUser(db, "bob", "bob@example.com");
  cake = await createProject("owner", { name: "Cake", slug: "cake" });
});

afterEach(async () => {
  // Requests and answers fire emails nobody awaits; let them finish first.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => realAuth);
});

test("a request is filed once: repeating it while it waits sends nothing new", async () => {
  expect(await requestAccess(cake, "bob", null, null)).toBe("sent");
  // The screen says "request sent" again and the owner gets no second email.
  expect(await requestAccess(cake, "bob", null, null)).toBe("pending");
  expect(await db.select().from(schema.accessRequest)).toHaveLength(1);
  expect(await hasPendingRequest(cake.id, "bob")).toBe(true);

  // Preselected on "Grant": what was asked for, else "edit" .
  const [pending] = await listPendingRequests(cake.id);
  expect(pending).toMatchObject({ userId: "bob", email: "bob@example.com", currentRole: null, requestedRole: "edit" });
});

test("granting makes a member with the role the owner picked, and closes the request", async () => {
  await requestAccess(cake, "bob", null, null);
  const [pending] = await listPendingRequests(cake.id);

  expect(await decideRequest(cake, pending.id, { grant: "comment" })).toBe(true);
  expect((await projectForUser("bob", "cake"))?.role).toBe("comment");
  expect(await listPendingRequests(cake.id)).toEqual([]);
  // Decided once: another tab's click finds nothing to decide.
  expect(await decideRequest(cake, pending.id, "decline")).toBe(false);
  expect((await projectForUser("bob", "cake"))?.role).toBe("comment");
});

test("declining gives nothing, and the next request goes through again", async () => {
  await requestAccess(cake, "bob", null, null);
  const [pending] = await listPendingRequests(cake.id);

  expect(await decideRequest(cake, pending.id, "decline")).toBe(true);
  expect(await projectForUser("bob", "cake")).toBeNull();
  expect(await hasPendingRequest(cake.id, "bob")).toBe(false);
  expect(await requestAccess(cake, "bob", null, null)).toBe("sent");
});

test("a member asking for more is granted it as a role change", async () => {
  await grantAccess(cake, "anna@example.com", "view");
  await requestAccess(cake, "anna", "comment", "view");
  const [pending] = await listPendingRequests(cake.id);
  expect(pending).toMatchObject({ currentRole: "view", requestedRole: "comment" });

  await decideRequest(cake, pending.id, { grant: "comment" });
  expect((await projectForUser("anna", "cake"))?.role).toBe("comment");
  expect(await db.select().from(schema.projectAccess)).toHaveLength(1);
});

test("inviting someone whose request waits answers it as granted", async () => {
  // The owner invited them directly meanwhile — one email, the invitation.
  await requestAccess(cake, "bob", null, null);
  await grantAccess(cake, "bob@example.com", "view");
  expect(await hasPendingRequest(cake.id, "bob")).toBe(false);
  expect((await projectForUser("bob", "cake"))?.role).toBe("view");
});

// --- the panel's routes ----------------------------------------------------------

/** POST to the request routes as the panel sends it. */
function post(path: string, body?: unknown): Request {
  return new Request(`http://app${path}`, {
    method: "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("a member below edit asks for the next role up; edit and the owner have nothing to ask", async () => {
  await grantAccess(cake, "anna@example.com", "view");
  await grantAccess(cake, "bob@example.com", "edit");
  const { POST } = await import("../app/api/projects/[slug]/requests/route");
  const ctx = { params: Promise.resolve({ slug: "cake" }) };

  mockSession("anna");
  const asked = await POST(post("/api/projects/cake/requests"), ctx);
  expect(asked.status).toBe(200);
  expect(await asked.json()).toEqual({ status: "sent" });
  const again = await POST(post("/api/projects/cake/requests"), { params: Promise.resolve({ slug: "cake" }) });
  expect(await again.json()).toEqual({ status: "pending" });
  const [pending] = await listPendingRequests(cake.id);
  expect(pending).toMatchObject({ userId: "anna", currentRole: "view", requestedRole: "comment" });

  mockSession("bob");
  const top = await POST(post("/api/projects/cake/requests"), { params: Promise.resolve({ slug: "cake" }) });
  expect(top.status).toBe(409);
  expect(await top.json()).toMatchObject({ code: "top_role" });

  mockSession("owner");
  const owner = await POST(post("/api/projects/cake/requests"), { params: Promise.resolve({ slug: "cake" }) });
  expect(owner.status).toBe(409);
});

test("the owner grants a request with a role or declines it; nobody else decides", async () => {
  await requestAccess(cake, "bob", null, null);
  await grantAccess(cake, "anna@example.com", "edit");
  const [pending] = await listPendingRequests(cake.id);
  const { POST } = await import("../app/api/projects/[slug]/requests/[id]/route");
  const ctx = (): { params: Promise<{ slug: string; id: string }> } => ({
    params: Promise.resolve({ slug: "cake", id: pending.id }),
  });
  const path = `/api/projects/cake/requests/${pending.id}`;

  // Deciding requests is the owner's, "edit" included.
  mockSession("anna");
  const member = await POST(post(path, { role: "edit" }), ctx());
  expect(member.status).toBe(403);
  expect(await member.json()).toMatchObject({ code: "owner_only" });

  mockSession("owner");
  const badRole = await POST(post(path, { role: "owner" }), ctx());
  expect(badRole.status).toBe(400);
  expect(await badRole.json()).toMatchObject({ code: "invalid_role" });

  const granted = await POST(post(path, { role: "view" }), ctx());
  expect(granted.status).toBe(200);
  expect(await granted.json()).toEqual({ status: "granted" });
  expect((await projectForUser("bob", "cake"))?.role).toBe("view");

  const twice = await POST(post(path, { decision: "decline" }), ctx());
  expect(twice.status).toBe(404);
  expect(await twice.json()).toMatchObject({ code: "no_request" });
});

test("a declined request through the route leaves the person outside", async () => {
  await requestAccess(cake, "bob", null, null);
  const [pending] = await listPendingRequests(cake.id);
  const { POST } = await import("../app/api/projects/[slug]/requests/[id]/route");
  mockSession("owner");

  const res = await POST(post(`/api/projects/cake/requests/${pending.id}`, { decision: "decline" }), {
    params: Promise.resolve({ slug: "cake", id: pending.id }),
  });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "declined" });
  expect(await projectForUser("bob", "cake")).toBeNull();
});
