import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { connectDomain, markDomainActive } from "@/lib/domains/repo";
import { createProject } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { startEventRecorder, type EventRecorder } from "./helpers/event-recorder";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// The domain funnel is where owners drop out most visibly: connected, checked,
// checked again, live — or removed. Every step carries the surface it was asked from:
// the panel's own card, and an agent's tools.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  DOMAIN_TARGET_IP: "203.0.113.10",
  DOMAIN_VERIFY_WINDOW_SECONDS: "600",
  DOMAIN_VERIFY_MAX: "50",
  DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_PROJECT_MAX: "50",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

const OWNER = "u1";
const SLUG = "cake-shop";
const DOMAIN = "cakes.example.com";

let savedEnv: Map<string, string | undefined>;
let db: TestDb;
let recorder: EventRecorder;
let projectId: string;

/** Stub the panel session — every domain endpoint is session-only. */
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

/** Stand in for the DNS lookup; `points` decides what the owner's registrar says. */
function mockVerify(points: boolean): void {
  mock.module("@/lib/domains/verify", () => ({
    checkDomainRecords: () => Promise.resolve({ verified: points, seen: [] }),
  }));
}

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, OWNER, "u1@example.com");
  const project = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
  projectId = project.id;
  mockSession(OWNER);
  recorder = startEventRecorder();
});

afterEach(async () => {
  recorder.stop();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
  mock.module("@/lib/auth", () => ({}));
  mock.module("@/lib/domains/verify", () => ({}));
});

const ctx = { params: Promise.resolve({ slug: SLUG }) };

/** Connect a domain the way the panel's card does. */
async function connect(domain: string): Promise<number> {
  const { POST } = await import("../app/api/projects/[slug]/domain/route");
  const res = await POST(
    new Request(`http://app/api/projects/${SLUG}/domain`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain }),
    }),
    ctx,
  );
  return res.status;
}

/** Press "Check" once. */
async function verify(): Promise<number> {
  const { POST } = await import("../app/api/projects/[slug]/domain/verify/route");
  const res = await POST(
    new Request(`http://app/api/projects/${SLUG}/domain/verify`, { method: "POST" }),
    ctx,
  );
  return res.status;
}

test("connecting a domain is reported once, a refused connect not at all", async () => {
  expect(await connect(DOMAIN)).toBe(201);
  expect(recorder.names()).toEqual(["domain_added"]);
  expect(recorder.only("domain_added").properties.surface).toBe("panel");

  recorder.events.length = 0;
  // One domain per project: the second connect is refused.
  expect(await connect("other.example.com")).toBe(409);
  expect(recorder.names()).toEqual([]);
});

test("a domain an agent connects and checks is reported as the agent's, not the panel's", async () => {
  // The three domain operations reach one core from both surfaces, so the
  // funnel has to keep them apart — otherwise it says nobody ever connects a domain from
  // an agent, and the whole point of the feature is invisible in the numbers.
  const { connectDomainTool, disconnectDomainTool, verifyDomainTool } = await import("@/lib/mcp/domain-tools");

  expect((await connectDomainTool(OWNER, SLUG, DOMAIN)).isError).toBe(false);
  expect(recorder.only("domain_added").properties.surface).toBe("agent");

  recorder.events.length = 0;
  mockVerify(true);
  expect((await verifyDomainTool(OWNER, SLUG)).isError).toBe(false);
  expect(recorder.only("domain_activated").properties.surface).toBe("agent");

  recorder.events.length = 0;
  expect((await disconnectDomainTool(OWNER, SLUG, true)).isError).toBe(false);
  expect(recorder.only("domain_removed").properties.surface).toBe("agent");
});

test("an invalid domain is not a connected domain", async () => {
  expect(await connect("not a domain")).toBe(400);
  expect(recorder.names()).toEqual([]);
});

test("a check that finds no route here is a failed check, not an activation", async () => {
  await connect(DOMAIN);
  recorder.events.length = 0;
  mockVerify(false);

  expect(await verify()).toBe(200);

  expect(recorder.names()).toEqual(["domain_check_failed"]);
  expect(recorder.only("domain_check_failed").properties).toMatchObject({
    reason: "not_pointing",
    surface: "panel",
  });
});

test("the check that finally succeeds reports the activation, and only once", async () => {
  await connect(DOMAIN);
  mockVerify(false);
  await verify();
  await verify();
  recorder.events.length = 0;

  mockVerify(true);
  expect(await verify()).toBe(200);
  expect(recorder.names()).toEqual(["domain_activated"]);

  recorder.events.length = 0;
  // Checking an already-live domain confirms a state; it is not going live again.
  expect(await verify()).toBe(200);
  expect(recorder.names()).toEqual([]);
});

test("a resolver miss on an already-live domain is not a failed check", async () => {
  await connect(DOMAIN);
  mockVerify(true);
  await verify();
  recorder.events.length = 0;

  // The domain stays active (we never demote), so this check did not stop
  // anything from going live and must not read as the check that failed.
  mockVerify(false);
  expect(await verify()).toBe(200);

  expect(recorder.names()).toEqual([]);
});

test("a domain another project already holds is a refused check", async () => {
  // Both owners may point real DNS here; only one can go active. Ours is connected
  // first — pending reserves nothing — and the other one proves control meanwhile.
  await connect(DOMAIN);
  await seedUser(db, "u2", "u2@example.com");
  const theirs = await createProject("u2", { name: "Theirs", slug: "theirs" });
  await connectDomain("u2", "theirs", DOMAIN);
  await markDomainActive(theirs.id);
  recorder.events.length = 0;
  mockVerify(true);

  expect(await verify()).toBe(409);

  expect(recorder.names()).toEqual(["domain_check_failed"]);
  expect(recorder.only("domain_check_failed").properties.reason).toBe("taken");
  // The site never opened on it, so no activation is reported for this project.
  expect(recorder.names()).not.toContain("domain_activated");
  expect(projectId).not.toBe(theirs.id);
});

test("removing a domain says whether the site was actually opening on it", async () => {
  const { DELETE } = await import("../app/api/projects/[slug]/domain/route");
  const remove = async (): Promise<number> =>
    (
      await DELETE(
        new Request(`http://app/api/projects/${SLUG}/domain`, { method: "DELETE" }),
        ctx,
      )
    ).status;

  await connect(DOMAIN);
  mockVerify(true);
  await verify();
  recorder.events.length = 0;
  expect(await remove()).toBe(200);
  expect(recorder.only("domain_removed").properties).toMatchObject({
    was_active: true,
    surface: "panel",
  });

  recorder.events.length = 0;
  await connect(DOMAIN);
  recorder.events.length = 0;
  expect(await remove()).toBe(200);
  expect(recorder.only("domain_removed").properties.was_active).toBe(false);

  recorder.events.length = 0;
  // Nothing to disconnect is not a disconnection.
  expect(await remove()).toBe(404);
  expect(recorder.names()).toEqual([]);
});
