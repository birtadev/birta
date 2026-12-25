import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as auth from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import { connectDomain, markDomainActive } from "@/lib/domains/repo";
import * as verify from "@/lib/domains/verify";
import { createProject } from "@/lib/projects/repo";

// Snapshot the real modules at eval time: mock.module is global to the whole run
// and mock.restore() does not undo it, so afterEach must restore the real module
// or later test files (this one sorts before mcp-auth) import the stubs and fail.
const realAuth = { ...auth };
const realVerify = { ...verify };

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// Routes run against pglite (real repo + unique constraints); only the session
// and the DNS check are mocked. SITE_BASE_DOMAIN rejects platform domains;
// DOMAIN_TARGET_IP is read by the verify route.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  DOMAIN_TARGET_IP: "213.188.195.149",
  DOMAIN_VERIFY_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_MAX: "3",
  // Its own window per project, kept loose here: the account's window is
  // what these tests exercise, and one check per minute would refuse the second.
  DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_PROJECT_MAX: "10",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

/** Stub the admin session to a signed-in user id (or null). */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(userId ? { user: { id: userId, email: "u@x.com" } } : null),
      },
    }),
  }));
}

/** Stub the DNS check so verify is deterministic (no real resolution). */
function mockVerify(pointsToUs: boolean): void {
  mock.module("@/lib/domains/verify", () => ({
    checkDomainRecords: () => Promise.resolve({ verified: pointsToUs, seen: pointsToUs ? ["203.0.113.10"] : ["198.51.100.1"] }),
  }));
}

beforeEach(async () => {
  savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
  db = await makeTestDb();
  setTestDb(db);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  mock.module("@/lib/auth", () => realAuth);
  mock.module("@/lib/domains/verify", () => realVerify);
});

function ctx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

function connectReq(body: unknown): Request {
  return new Request("http://app/api/projects/x/domain", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// --- POST connect ------------------------------------------------------------

test("connect requires a session", async () => {
  mockSession(null);
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "example.com" }), ctx("cake-shop"));
  expect(res.status).toBe(401);
});

test("connect rejects an invalid domain with 400", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "not a domain" }), ctx("cake-shop"));
  expect(res.status).toBe(400);
  expect(((await res.json()) as { code: string }).code).toBe("invalid");
});

test("connect returns 404 for an unknown or foreign project (non-probing)", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u2", { name: "theirs", slug: "theirs" });
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "example.com" }), ctx("theirs"));
  expect(res.status).toBe(404);
});

test("connect stores a pending domain and returns 201", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "Example.com" }), ctx("cake-shop"));
  expect(res.status).toBe(201);
  // The sentence for the agent connections rides along with the state: it
  // carries the registrar values, which only this deployment knows.
  expect(await res.json()).toMatchObject({ domain: "example.com", status: "pending" });
});

test("connect maps a domain active elsewhere to 409 taken", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u1", { name: "mine", slug: "mine" });
  const theirs = await createProject("u2", { name: "theirs", slug: "theirs" });
  await connectDomain("u2", "theirs", "example.com");
  // Only an active domain blocks a connect; activate theirs to make it exclusive.
  await markDomainActive(theirs.id);
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "example.com" }), ctx("mine"));
  expect(res.status).toBe(409);
  expect(((await res.json()) as { code: string }).code).toBe("taken");
});

test("connect allows a domain only pending elsewhere with 201", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u1", { name: "mine", slug: "mine" });
  await createProject("u2", { name: "theirs", slug: "theirs" });
  await connectDomain("u2", "theirs", "example.com"); // pending, reserves nothing
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "example.com" }), ctx("mine"));
  expect(res.status).toBe(201);
});

test("connect maps a project that already has a domain to 409", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(connectReq({ domain: "another.com" }), ctx("cake-shop"));
  expect(res.status).toBe(409);
  expect(((await res.json()) as { code: string }).code).toBe("project-has-domain");
});

// --- POST verify -------------------------------------------------------------

function verifyReq(): Request {
  return new Request("http://app/api/projects/x/domain/verify", { method: "POST" });
}

test("verify requires a session", async () => {
  mockSession(null);
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  const res = await POST(verifyReq(), ctx("cake-shop"));
  expect(res.status).toBe(401);
});

test("verify returns 404 when the project has no domain", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  const res = await POST(verifyReq(), ctx("cake-shop"));
  expect(res.status).toBe(404);
});

test("verify activates the domain when it points to us", async () => {
  mockSession("u1");
  mockVerify(true);
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  const res = await POST(verifyReq(), ctx("cake-shop"));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ status: "active", verified: true });
});

test("verify keeps the domain pending when it does not point to us", async () => {
  mockSession("u1");
  mockVerify(false);
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  const res = await POST(verifyReq(), ctx("cake-shop"));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ status: "pending", verified: false });
});

test("verify reports 409 taken when the domain is already active elsewhere", async () => {
  mockSession("u1");
  mockVerify(true); // both point real DNS at us
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u1", { name: "mine", slug: "mine" });
  const theirs = await createProject("u2", { name: "theirs", slug: "theirs" });
  await connectDomain("u1", "mine", "example.com");
  await connectDomain("u2", "theirs", "example.com");
  await markDomainActive(theirs.id); // u2 won the race
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  const res = await POST(verifyReq(), ctx("mine"));
  expect(res.status).toBe(409);
  expect(((await res.json()) as { code: string }).code).toBe("taken");
});

test("verify throttles after DOMAIN_VERIFY_MAX checks in the window", async () => {
  mockSession("u1");
  mockVerify(false); // stays pending, so each call is a fresh attempt
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  // DOMAIN_VERIFY_MAX = 3 in VALID_ENV: three checks pass, the fourth is refused.
  for (let i = 0; i < 3; i++) {
    expect((await POST(verifyReq(), ctx("cake-shop"))).status).toBe(200);
  }
  expect((await POST(verifyReq(), ctx("cake-shop"))).status).toBe(429);
});

// --- DELETE disconnect -------------------------------------------------------

function deleteReq(): Request {
  return new Request("http://app/api/projects/x/domain", { method: "DELETE" });
}

test("disconnect requires a session", async () => {
  mockSession(null);
  const { DELETE } = await import("../app/api/projects/[slug]/domain/route");
  const res = await DELETE(deleteReq(), ctx("cake-shop"));
  expect(res.status).toBe(401);
});

test("disconnect returns 404 when there is no domain to remove", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  const { DELETE } = await import("../app/api/projects/[slug]/domain/route");
  const res = await DELETE(deleteReq(), ctx("cake-shop"));
  expect(res.status).toBe(404);
});

test("disconnect removes the domain", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  const { DELETE } = await import("../app/api/projects/[slug]/domain/route");
  const res = await DELETE(deleteReq(), ctx("cake-shop"));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ status: "disconnected" });
});
