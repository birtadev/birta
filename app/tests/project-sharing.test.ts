// Sharing as the surfaces answer it: the access endpoints, what a member
// may and may not do over HTTP, and what their agent sees. The access rules
// themselves live in project-access.test.ts; this file is about the answers.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import { accessMailSettled } from "@/lib/notifications/access";
import * as schema from "@/lib/db/schema";
import { grantAccess } from "@/lib/projects/invites";
import { resetGrantRateLimit } from "@/lib/projects/access-rate-limit";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";
import * as s3 from "@/lib/s3";

// Snapshot at eval time — see versions.test.ts: restoring from the live namespace
// would re-register the active mock instead of the real module.
const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const VALID_ENV: Record<string, string> = {
  BETTER_AUTH_URL: "http://localhost:3000",
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  DOMAIN_TARGET_IP: "203.0.113.10",
  ANALYTICS_SALT: "test-analytics-salt-0123456789abcdef",
  ANALYTICS_TIMEZONE: "UTC",
  ACCESS_GRANT_WINDOW_SECONDS: "60",
  ACCESS_GRANT_MAX: "4",
  ACCESS_CREATE_MAX: "100",
  ACCESS_SHARE_MAX: "40",
  INVITE_RECIPIENTS_WINDOW_SECONDS: "86400",
  INVITE_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_DAYS: "0",
  DOMAIN_VERIFY_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_MAX: "5",
  DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_PROJECT_MAX: "5",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

/** Stub the panel session. */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(userId ? { user: { id: userId, email: `${userId}@example.com` } } : null),
      },
    }),
  }));
}

beforeEach(async () => {
  savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  await seedUser(db, "bob", "bob@example.com");
});

afterEach(async () => {
  // Granting access fires a message nobody awaits. Let it finish before the
  // database goes: otherwise its reads land in whichever database the NEXT suite
  // installs.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  mock.module("@/lib/auth", () => ({}));
  mock.module("@/lib/s3", () => realS3);
});

function accessCtx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

function memberCtx(slug: string, userId: string): { params: Promise<{ slug: string; userId: string }> } {
  return { params: Promise.resolve({ slug, userId }) };
}

function grantRequest(email: unknown, role?: string): Request {
  return new Request("http://app/api/projects/cake-shop/access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(role === undefined ? { email } : { email, role }),
  });
}

function deleteRequest(path: string): Request {
  return new Request(`http://app${path}`, { method: "DELETE" });
}

/** The owner's live project: one published version, served at its address. */
async function liveProject(): Promise<Awaited<ReturnType<typeof createProject>>> {
  const project = await createProject("owner", { name: "Pâtisserie Maria", slug: "cake-shop" });
  const version = await recordVersion(project.id, "first", "", "owner", 1024);
  await setActivePublication(project.id, version.id);
  return project;
}

// --- POST /api/projects/[slug]/access ----------------------------------------

test("the owner gives access by email; the person appears in the project's list", async () => {
  mockSession("owner");
  await liveProject();
  const { POST } = await import("../app/api/projects/[slug]/access/route");

  const res = await POST(grantRequest("anna@example.com", "comment"), accessCtx("cake-shop"));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({
    member: { userId: "anna", email: "anna@example.com", name: "anna", role: "comment" },
  });
  const rows = await db.select().from(schema.projectAccess);
  expect(rows).toHaveLength(1);
  expect(rows[0].userId).toBe("anna");
  expect(rows[0].role).toBe("comment");

  // No role named: "edit", the default of an invitation .
  await POST(grantRequest("bob@example.com"), accessCtx("cake-shop"));
  const [bob] = await db.select().from(schema.projectAccess).where(eq(schema.projectAccess.userId, "bob"));
  expect(bob.role).toBe("edit");
});

test("an email with no account is invited rather than refused", async () => {
  mockSession("owner");
  await liveProject();
  const { POST } = await import("../app/api/projects/[slug]/access/route");

  const res = await POST(grantRequest("Nobody@Example.com", "view"), accessCtx("cake-shop"));
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({ invite: { email: "nobody@example.com", role: "view" } });
  expect(await db.select().from(schema.projectAccess)).toHaveLength(0);
  const invites = await db.select().from(schema.projectInvite);
  expect(invites.map((i) => `${i.email}:${i.role}`)).toEqual(["nobody@example.com:view"]);
});

test("several addresses in one field are not one invitation", async () => {
  mockSession("owner");
  await liveProject();
  const { POST } = await import("../app/api/projects/[slug]/access/route");

  // A mailer would send this to both, past every count of recipients.
  for (const list of ["one@nowhere.test, two@nowhere.test", "one@nowhere.test two@nowhere.test", "not-an-address"]) {
    const res = await POST(grantRequest(list), accessCtx("cake-shop"));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("no_email");
  }
  expect(await db.select().from(schema.projectInvite)).toHaveLength(0);
  const { readInvites } = await import("@/lib/projects/invites");
  expect(readInvites(["one@nowhere.test, two@nowhere.test"])).toBe("invalid");
  expect(readInvites(["one@nowhere.test", { email: "two@nowhere.test", role: "view" }])).toMatchObject({
    invites: [{ email: "one@nowhere.test" }, { email: "two@nowhere.test", role: "view" }],
  });
});

test("giving access is refused with its own reason for each thing the owner can fix", async () => {
  mockSession("owner");
  await liveProject();
  const { POST } = await import("../app/api/projects/[slug]/access/route");

  const own = await POST(grantRequest("owner@example.com"), accessCtx("cake-shop"));
  expect(own.status).toBe(409);
  expect(((await own.json()) as { code: string }).code).toBe("own_project");

  await POST(grantRequest("anna@example.com"), accessCtx("cake-shop"));
  const again = await POST(grantRequest("anna@example.com"), accessCtx("cake-shop"));
  expect(again.status).toBe(409);
  expect(((await again.json()) as { code: string }).code).toBe("already_granted");
  expect(await db.select().from(schema.projectAccess)).toHaveLength(1);

  // An invitation already sent is not sent twice; its role is changed in its row.
  // A fresh budget: four lookups above spent all of ACCESS_GRANT_MAX here.
  await resetGrantRateLimit();
  await POST(grantRequest("nobody@example.com"), accessCtx("cake-shop"));
  const reinvited = await POST(grantRequest("NOBODY@example.com"), accessCtx("cake-shop"));
  expect(reinvited.status).toBe(409);
  expect(((await reinvited.json()) as { code: string }).code).toBe("already_invited");
  expect(await db.select().from(schema.projectInvite)).toHaveLength(1);

  const badRole = await POST(grantRequest("bob@example.com", "owner"), accessCtx("cake-shop"));
  expect(badRole.status).toBe(400);
  expect(((await badRole.json()) as { code: string }).code).toBe("invalid_role");

  const blank = await POST(grantRequest("   "), accessCtx("cake-shop"));
  expect(blank.status).toBe(400);
});

test("attempts to give access are throttled per account", async () => {
  // The refusals tell an email with an account apart from one without, so a budget is
  // what keeps that from being run over a list. ACCESS_GRANT_MAX = 4 here.
  mockSession("owner");
  await liveProject();
  const { POST } = await import("../app/api/projects/[slug]/access/route");

  for (const email of ["a@nowhere.test", "b@nowhere.test", "c@nowhere.test", "d@nowhere.test"]) {
    const res = await POST(grantRequest(email), accessCtx("cake-shop"));
    // Each becomes an invitation — an answer that still tells "no account" apart.
    expect(res.status).toBe(201);
  }
  const throttled = await POST(grantRequest("e@nowhere.test"), accessCtx("cake-shop"));
  expect(throttled.status).toBe(429);
  expect(((await throttled.json()) as { code: string }).code).toBe("too_many");

  // A request with no email never reaches the lookup, so it costs nothing either way.
  const blank = await POST(grantRequest(""), accessCtx("cake-shop"));
  expect(blank.status).toBe(400);
});

test("a member cannot give access", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  const { POST } = await import("../app/api/projects/[slug]/access/route");

  mockSession("anna");
  const asMember = await POST(grantRequest("bob@example.com"), accessCtx("cake-shop"));
  expect(asMember.status).toBe(403);
  expect(((await asMember.json()) as { code: string }).code).toBe("owner_only");

  expect(await db.select().from(schema.projectAccess)).toHaveLength(1);
});

test("a stranger asking about the project gets the same answer as for an unknown one", async () => {
  mockSession("bob");
  await liveProject();
  const { POST } = await import("../app/api/projects/[slug]/access/route");
  const res = await POST(grantRequest("anna@example.com"), accessCtx("cake-shop"));
  expect(res.status).toBe(404);
});

// --- DELETE /api/projects/[slug]/access/[userId] ------------------------------

test("the owner takes access away; the member leaves on their own", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  await grantAccess(project, "bob@example.com");
  const { DELETE } = await import("../app/api/projects/[slug]/access/[userId]/route");

  mockSession("owner");
  const revoked = await DELETE(
    deleteRequest("/api/projects/cake-shop/access/anna"),
    memberCtx("cake-shop", "anna"),
  );
  expect(revoked.status).toBe(200);
  expect(await revoked.json()).toEqual({ status: "revoked", left: false });

  mockSession("bob");
  const left = await DELETE(
    deleteRequest("/api/projects/cake-shop/access/bob"),
    memberCtx("cake-shop", "bob"),
  );
  expect(left.status).toBe(200);
  expect(await left.json()).toEqual({ status: "revoked", left: true });

  // Both rows are tombstones, not deletions: that is what the refusal reads.
  const rows = await db.select().from(schema.projectAccess);
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
});

test("a member cannot remove anyone else, and nobody removes the owner", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  await grantAccess(project, "bob@example.com");
  const { DELETE } = await import("../app/api/projects/[slug]/access/[userId]/route");

  mockSession("anna");
  const other = await DELETE(
    deleteRequest("/api/projects/cake-shop/access/bob"),
    memberCtx("cake-shop", "bob"),
  );
  expect(other.status).toBe(403);

  mockSession("owner");
  const itsOwner = await DELETE(
    deleteRequest("/api/projects/cake-shop/access/owner"),
    memberCtx("cake-shop", "owner"),
  );
  expect(itsOwner.status).toBe(409);
  expect(((await itsOwner.json()) as { code: string }).code).toBe("owner_stays");
});

// --- what a member may and may not do ----------------------------------------

test("a member renames the project; the owner's other names still block the name", async () => {
  const project = await liveProject();
  await createProject("owner", { name: "Florist", slug: "florist" });
  await grantAccess(project, "anna@example.com");
  mockSession("anna");
  const { PATCH } = await import("../app/api/projects/[slug]/route");

  const renamed = await PATCH(
    new Request("http://app/api/projects/cake-shop", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Pâtisserie on Main Street" }),
    }),
    accessCtx("cake-shop"),
  );
  expect(renamed.status).toBe(200);
  const [row] = await db
    .select()
    .from(schema.project)
    .where(eq(schema.project.slug, "cake-shop"));
  expect(row.name).toBe("Pâtisserie on Main Street");

  // Names are unique inside the account the project belongs to, and those names are
  // not the member's — so the refusal has to say whose they are.
  const clash = await PATCH(
    new Request("http://app/api/projects/cake-shop", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Florist" }),
    }),
    accessCtx("cake-shop"),
  );
  expect(clash.status).toBe(409);
  const body = (await clash.json()) as { code: string; error: string };
  expect(body.code).toBe("name_taken_by_owner");
  expect(body.error).toContain("owner of this project");
});

test("a member cannot delete the project or touch its domain", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  mockSession("anna");

  const { DELETE } = await import("../app/api/projects/[slug]/route");
  const deleted = await DELETE(deleteRequest("/api/projects/cake-shop"), accessCtx("cake-shop"));
  expect(deleted.status).toBe(403);
  expect(((await deleted.json()) as { code: string }).code).toBe("owner_only");
  // Still alive for everyone.
  const [row] = await db
    .select()
    .from(schema.project)
    .where(eq(schema.project.slug, "cake-shop"));
  expect(row.deletedAt).toBeNull();

  const domain = await import("../app/api/projects/[slug]/domain/route");
  const connect = await domain.POST(
    new Request("http://app/api/projects/cake-shop/domain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain: "cake.example" }),
    }),
    accessCtx("cake-shop"),
  );
  expect(connect.status).toBe(403);
  expect(await db.select().from(schema.customDomain)).toHaveLength(0);
});

test("a member's reach ends once access is taken back, and the answer says so", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  mockSession("anna");
  const { PATCH } = await import("../app/api/projects/[slug]/route");
  const rename = (name: string): Request =>
    new Request("http://app/api/projects/cake-shop", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });

  expect((await PATCH(rename("While a member"), accessCtx("cake-shop"))).status).toBe(200);

  const { revokeAccess } = await import("@/lib/projects/access");
  await revokeAccess(project.id, "anna");
  const after = await PATCH(rename("After the revoke"), accessCtx("cake-shop"));
  expect(after.status).toBe(404);
  expect(((await after.json()) as { error: string }).error).toContain("no longer have access");
  const [row] = await db.select().from(schema.project).where(eq(schema.project.slug, "cake-shop"));
  expect(row.name).toBe("While a member");
});

test("leads open for a member through the same boundary", async () => {
  // That route names the guard itself (lib/leads/http.ts), so the delegation is
  // worth proving end to end rather than by inspection.
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  mockSession("anna");
  const { DELETE } = await import("../app/api/projects/[slug]/leads/[id]/route");
  const drop = (): Promise<Response> =>
    DELETE(new Request("http://app/api/projects/cake-shop/leads/nope", { method: "DELETE" }), {
      params: Promise.resolve({ slug: "cake-shop", id: "nope" }),
    });

  // Past the boundary: the miss is the lead's, not the project's.
  const reached = await drop();
  expect(reached.status).toBe(404);
  expect(((await reached.json()) as { code: string }).code).toBe("no_such_lead");

  // And a stranger still gets nothing from it.
  mockSession("bob");
  const refused = await drop();
  expect(refused.status).toBe(404);
  expect(((await refused.json()) as { code: string }).code).toBe("no_such_project");
});

// --- what the member's agent sees --------------------------------------------

test("the agent's project list marks a shared project and names its owner", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  const { listProjectsTool } = await import("@/lib/mcp/tools");

  const shared = await listProjectsTool("anna");
  expect(shared.text).toContain("address: cake-shop");
  expect(shared.text).toContain("shared with you by owner@example.com");

  // The owner's own list says nothing of the kind.
  const own = await listProjectsTool("owner");
  expect(own.text).toContain("address: cake-shop");
  expect(own.text).not.toContain("shared with you");
});

test("the agent of a former member is told the access ended, not that nothing exists", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  const { revokeAccess } = await import("@/lib/projects/access");
  await revokeAccess(project.id, "anna");

  const { statsTool } = await import("@/lib/mcp/tools");
  const refused = await statsTool("anna", "cake-shop");
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("no longer have access");

  // Someone who never had access learns nothing about the project.
  const stranger = await statsTool("bob", "cake-shop");
  expect(stranger.text).toContain('No project with the address "cake-shop"');
});

test("the agent of a member works the project: stats, rename, version history", async () => {
  const project = await liveProject();
  await grantAccess(project, "anna@example.com");
  const { renameProjectTool, statsTool } = await import("@/lib/mcp/tools");
  const { listVersionsTool } = await import("@/lib/mcp/version-tools");

  expect((await statsTool("anna", "cake-shop")).isError).toBe(false);
  const renamed = await renameProjectTool("anna", "cake-shop", "Pâtisserie on Main Street");
  expect(renamed.isError).toBe(false);
  const versions = await listVersionsTool("anna", "cake-shop");
  // The history a shared project shows says who uploaded each version.
  expect(versions.text).toContain("by owner");
});
