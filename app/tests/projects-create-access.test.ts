// Setting a project's general access and its first people while creating it, and changing
// the general access afterwards. The panel and an agent part company only over the
// creator's own email: refused on the spot in the form, skipped in a conversation.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { and, eq, isNull } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import { accessMailSettled } from "@/lib/notifications/access";
import * as schema from "@/lib/db/schema";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  // Creating names a whole list at once, so it spends from its own allowance — small
  // here because the allowance itself is what two tests below have to reach.
  ACCESS_GRANT_WINDOW_SECONDS: "60",
  ACCESS_GRANT_MAX: "20",
  // Both list allowances have a floor: each must fit one full list, or a full list could
  // never be sent at all (the config refuses a smaller value on first read). So the
  // budget is reached below by naming lists, not by setting a small number here.
  ACCESS_CREATE_MAX: "20",
  ACCESS_SHARE_MAX: "20",
  INVITE_RECIPIENTS_WINDOW_SECONDS: "86400",
  INVITE_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_DAYS: "0",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;

/** Stand in for the panel session; without one the caller is nobody. */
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

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "Anna@Mail.com");
  mockSession("owner");
});

afterEach(async () => {
  // Creating a project with emails grants access through the route, and a grant fires
  // a message nobody awaits. Let it finish before the database goes.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

/** Create a project the way the panel does — a browser session, JSON body. */
async function create(body: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/projects/route");
  const headers: Record<string, string> = { "content-type": "application/json" };
  return POST(new Request("http://app/api/projects", { method: "POST", headers, body: JSON.stringify(body) }));
}

/** Who reaches this project right now, as `account:role`. */
async function membersOf(slug: string): Promise<string[]> {
  const rows = await db
    .select({ userId: schema.projectAccess.userId, role: schema.projectAccess.role })
    .from(schema.projectAccess)
    .innerJoin(schema.project, eq(schema.projectAccess.projectId, schema.project.id))
    .where(and(eq(schema.project.slug, slug), isNull(schema.projectAccess.revokedAt)));
  return rows.map((row) => `${row.userId}:${row.role}`);
}

/** The live invitations of this project, as `email:role`. */
async function invitesOf(slug: string): Promise<string[]> {
  const rows = await db
    .select({ email: schema.projectInvite.email, role: schema.projectInvite.role })
    .from(schema.projectInvite)
    .innerJoin(schema.project, eq(schema.projectInvite.projectId, schema.project.id))
    .where(and(eq(schema.project.slug, slug), isNull(schema.projectInvite.revokedAt)));
  return rows.map((row) => `${row.email}:${row.role}`);
}

/** Whether a project with this address was created at all. */
async function exists(slug: string): Promise<boolean> {
  const rows = await db.select().from(schema.project).where(eq(schema.project.slug, slug));
  return rows.length > 0;
}

/** A visibility change as the panel sends it. */
function visibilityPut(body: unknown): Request {
  return new Request("http://app/api/projects/cake/visibility", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const CAKE_CTX = { params: Promise.resolve({ slug: "cake" }) };

test("a project nobody said anything about is born private: invited only, not indexed", async () => {
  // A new project opens for its owner alone until
  // they say otherwise; the role by link waits at "view" for the day it is opened.
  const res = await create({ name: "Cake", slug: "cake" });
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({ access: "invited", linkRole: "view", indexing: false, invited: [] });
  expect(await membersOf("cake")).toEqual([]);
});

test("the general access, role by link and indexing asked for are what is stored", async () => {
  const res = await create({ name: "Cake", slug: "cake", access: "link", linkRole: "comment", indexing: true });
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({ access: "link", linkRole: "comment", indexing: true });
  const [row] = await db.select().from(schema.project).where(eq(schema.project.slug, "cake"));
  expect(row.generalAccess).toBe("link");
  expect(row.linkRole).toBe("comment");
  expect(row.indexing).toBe(true);
  // The password is never set on creation.
  expect(row.passwordOn).toBe(false);
});

test("named people are in force the moment it exists, each with their role", async () => {
  const res = await create({
    name: "Cake",
    slug: "cake",
    invites: [{ email: "anna@mail.com", role: "comment" }, { email: "nobody@mail.com" }],
  });
  expect(res.status).toBe(201);
  // An account gets the role at once; an email nobody uses becomes an invitation
  // with the role "edit" it defaults to.
  expect(await res.json()).toMatchObject({
    invited: [
      { email: "Anna@Mail.com", role: "comment", how: "member" },
      { email: "nobody@mail.com", role: "edit", how: "invite" },
    ],
  });
  expect(await membersOf("cake")).toEqual(["anna:comment"]);
  expect(await invitesOf("cake")).toEqual(["nobody@mail.com:edit"]);
});

test("the older plain email list still works, each address with the default role", async () => {
  const res = await create({ name: "Cake", slug: "cake", emails: ["anna@mail.com"] });
  expect(res.status).toBe(201);
  expect(await membersOf("cake")).toEqual(["anna:edit"]);
});

test("an email is matched however it was capitalised, and named once however often it was typed", async () => {
  const res = await create({ name: "Cake", slug: "cake", invites: ["ANNA@mail.com", "anna@MAIL.com"] });
  // The owner types what they read off a business card, and typing it twice is not
  // two people.
  expect(await res.json()).toMatchObject({ invited: [{ email: "Anna@Mail.com", how: "member" }] });
  expect(await membersOf("cake")).toEqual(["anna:edit"]);
});

test("the panel refuses the owner's own email before anything is created", async () => {
  const res = await create({
    name: "Cake",
    slug: "cake",
    access: "link",
    invites: ["anna@mail.com", "OWNER@example.com"],
  });
  // Refused on the spot so the form keeps everything else typed.
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "own_email" });
  expect(await exists("cake")).toBe(false);
});

test("the email check is throttled per ADDRESS, so a long list is not a free oracle", async () => {
  // The answer tells an account apart from an invitation, so it is a "does an account
  // use this email" probe — and one request naming twenty of them probes twenty times.
  const full = Array.from({ length: 20 }, (_, i) => `p${i}@mail.com`);
  const spent = await create({ name: "Cake", slug: "cake", invites: full });
  expect(spent.status).toBe(201);

  const refused = await create({ name: "Cake two", slug: "cake-two", invites: ["one@mail.com"] });
  expect(refused.status).toBe(429);
  expect(await refused.json()).toMatchObject({ code: "too_many" });
  expect(await exists("cake-two")).toBe(false);
});

test("a list given as anything but a list is refused, not read as nobody", async () => {
  // The panel's own field holds a comma-separated string before it is split, so this
  // is the shape of the mistake — and creating the project without the people who were
  // named is the silent failure the parser refuses to make.
  const res = await create({ name: "Cake", slug: "cake", invites: "anna@mail.com" });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "emails_invalid" });
  expect(await exists("cake")).toBe(false);
});

test("a role outside the three is refused rather than read as the default", async () => {
  const res = await create({ name: "Cake", slug: "cake", invites: [{ email: "anna@mail.com", role: "owner" }] });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "emails_invalid" });
  expect(await exists("cake")).toBe(false);
});

test("more emails than the cap are refused, not silently dropped", async () => {
  // The field invites several at once, so a pasted column is the expected mistake —
  // and truncating it would hand back a success screen for colleagues who never got in.
  const many = Array.from({ length: 21 }, (_, i) => `person-${i}@mail.com`);
  const res = await create({ name: "Cake", slug: "cake", invites: many });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "too_many_emails" });
  expect(await exists("cake")).toBe(false);
});

test("an access value outside its set is refused rather than quietly closed or opened", async () => {
  // Creating a closed project for someone who asked for an open one — or the other way
  // round — is the wrong kind of forgiving. "Edit" by link does not exist.
  for (const asked of [{ access: "public" }, { linkRole: "edit" }, { indexing: "yes" }]) {
    const res = await create({ name: "Cake", slug: "cake", ...asked });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "access_invalid" });
  }
  expect(await exists("cake")).toBe(false);
});

test("the general access is changed afterwards by the owner, and a field left out stays as it was", async () => {
  await create({ name: "Cake", slug: "cake" });
  const { PUT } = await import("@/app/api/projects/[slug]/visibility/route");

  const opened = await PUT(visibilityPut({ access: "link", linkRole: "comment" }), CAKE_CTX);
  expect(opened.status).toBe(200);
  expect(await opened.json()).toMatchObject({ access: "link", linkRole: "comment", indexing: false, passwordOn: false });

  const indexed = await PUT(visibilityPut({ indexing: true }), CAKE_CTX);
  expect(indexed.status).toBe(200);
  const body: unknown = await indexed.json();
  expect(body).toMatchObject({ access: "link", linkRole: "comment", indexing: true });
  expect(JSON.stringify(body)).toContain("Search engines may index the project address.");

  const closed = await PUT(visibilityPut({ access: "invited" }), CAKE_CTX);
  // Indexing is kept as saved, it is simply not in force while invited only.
  expect(await closed.json()).toMatchObject({ access: "invited", linkRole: "comment", indexing: true });
});

test("a password in a visibility change is refused, and nothing else in it is applied", async () => {
  // Only the owner sets the password, in the access window; a caller
  // that was silently ignored would report it as set.
  await create({ name: "Cake", slug: "cake" });
  const { PUT } = await import("@/app/api/projects/[slug]/visibility/route");
  const res = await PUT(visibilityPut({ access: "link", password: "secret-pass" }), CAKE_CTX);
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "password_owner_only" });
  const [row] = await db.select().from(schema.project).where(eq(schema.project.slug, "cake"));
  expect(row.generalAccess).toBe("invited");
  expect(row.passwordOn).toBe(false);
});

test("a visibility change with a value outside its set is refused whole", async () => {
  await create({ name: "Cake", slug: "cake" });
  const { PUT } = await import("@/app/api/projects/[slug]/visibility/route");
  const res = await PUT(visibilityPut({ access: "link", linkRole: "edit" }), CAKE_CTX);
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: "invalid" });
  const [row] = await db.select().from(schema.project).where(eq(schema.project.slug, "cake"));
  expect(row.generalAccess).toBe("invited");
});

test("a member of any role sees the general access but cannot set it", async () => {
  await create({ name: "Cake", slug: "cake", invites: ["anna@mail.com"] });
  mockSession("anna");
  const { PUT } = await import("@/app/api/projects/[slug]/visibility/route");
  const res = await PUT(visibilityPut({ access: "link" }), CAKE_CTX);
  // 403 rather than 404: they can see the project, so pretending it does not exist
  // would send them hunting for the wrong problem. "Edit" does not reach it.
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({ code: "owner_only" });
});
