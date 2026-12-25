// An invitation to an email nobody uses yet, turned into a role the
// first time that email signs in, and the owner's changes to roles and invitations in
// the panel. Sign-up runs through the real auth instance over a migrated pglite DB, so
// the hook that redeems invitations is exercised rather than called by hand.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";

// Replaced before lib/auth is imported, so no code email leaves the test.
mock.module("@/lib/email", () => ({ sendOtpEmail: async (): Promise<void> => undefined }));

import * as emailReal from "../lib/email";

import * as authModule from "@/lib/auth";
import { buildAuthOptions, type Auth } from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { accessMailSettled } from "@/lib/notifications/access";
import { listInvites, projectForUser } from "@/lib/projects/access";
import { grantAccess, redeemInvites } from "@/lib/projects/invites";
import { createProject, type Project } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// Snapshot at eval time: mock.module is global and live, so the panel session below is
// stood in by spreading the real module — sign-up keeps its real auth options.
const realAuth = { ...authModule };

const ORIGIN = "http://localhost:3000";
const VALID_ENV: Record<string, string> = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "000000",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: ORIGIN,
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "20",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
  LOG_LEVEL: "error",
  SMTP_URL: "",
  EMAIL_FROM: "Birta <no-reply@example.com>",
  EMAIL_SEND_MAX_ATTEMPTS: "3",
  EMAIL_SEND_RETRY_DELAY_MS: "0",
  EMAIL_SEND_TIMEOUT_MS: "5000",
  GOOGLE_SIGNIN_ENABLED: "false",
  GITHUB_SIGNIN_ENABLED: "false",
  OAUTH_SIGNIN_ENABLED: "false",
  SITE_BASE_DOMAIN: "pages.example",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

let db: TestDb;
let savedEnv: Map<string, string | undefined>;

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
});

afterEach(async () => {
  // An invitation fires an email nobody awaits; let it finish first.
  await accessMailSettled();
  setTestDb(undefined);
  restoreEnv(savedEnv);
  await closeTestDb(db);
  mock.module("@/lib/auth", () => realAuth);
});

afterAll(() => {
  mock.module("@/lib/email", () => ({ ...emailReal }));
});

/** The auth instance the app builds, over this test's database. */
function makeAuth(): Auth {
  return betterAuth(buildAuthOptions(drizzleAdapter(db, { provider: "pg", schema })));
}

let nextIp = 0;

/** Sign in with the fixed code, the way a first visit creates an account; its id. */
async function signUp(auth: Auth, email: string): Promise<string> {
  nextIp += 1;
  const headers = {
    "content-type": "application/json",
    origin: ORIGIN,
    "x-forwarded-for": `10.91.0.${nextIp}`,
  };
  const sent = await auth.handler(
    new Request(`${ORIGIN}/api/auth/email-otp/send-verification-otp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, type: "sign-in" }),
    }),
  );
  expect(sent.status).toBe(200);
  const signed = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, otp: "000000" }),
    }),
  );
  expect(signed.status).toBe(200);
  const [row] = await db.select().from(schema.user).where(eq(schema.user.email, email.toLowerCase()));
  if (!row) throw new Error("the sign-in created no account");
  return row.id;
}

/** A project of the owner's, by address. */
async function ownersProject(slug: string): Promise<Project> {
  return createProject("owner", { name: slug, slug });
}

/** Stand in for the panel session of one account. */
function mockSession(userId: string): void {
  mock.module("@/lib/auth", () => ({
    ...realAuth,
    getAuth: () => ({
      api: { getSession: () => Promise.resolve({ user: { id: userId, email: `${userId}@example.com` } }) },
    }),
  }));
}

test("an invitation becomes the role it carries at the email's first sign-in", async () => {
  const cake = await ownersProject("cake");
  const shop = await ownersProject("shop");
  expect((await grantAccess(cake, "New.Person@Example.com", "comment")).kind).toBe("invited");
  expect((await grantAccess(shop, "new.person@example.com", "view")).kind).toBe("invited");

  const id = await signUp(makeAuth(), "new.person@example.com");

  // Every project it was invited to, each with its own role.
  expect((await projectForUser(id, "cake"))?.role).toBe("comment");
  expect((await projectForUser(id, "shop"))?.role).toBe("view");
  // Spent: the list shows a member now, not an invitation still waiting.
  expect(await listInvites(cake.id)).toEqual([]);
  expect(await listInvites(shop.id)).toEqual([]);
});

test("a role changed on the invitation is the one that starts at sign-in", async () => {
  const cake = await ownersProject("cake");
  const invited = await grantAccess(cake, "late@example.com", "view");
  if (invited.kind !== "invited") throw new Error("expected an invitation");
  const { PATCH } = await import("../app/api/projects/[slug]/access/invites/[inviteId]/route");
  mockSession("owner");

  const res = await PATCH(
    new Request(`http://app/api/projects/cake/access/invites/${invited.invite.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "edit" }),
    }),
    { params: Promise.resolve({ slug: "cake", inviteId: invited.invite.id }) },
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ role: "edit" });

  const id = await signUp(makeAuth(), "late@example.com");
  expect((await projectForUser(id, "cake"))?.role).toBe("edit");
});

test("a withdrawn invitation gives nothing at sign-in", async () => {
  const cake = await ownersProject("cake");
  const invited = await grantAccess(cake, "gone@example.com", "edit");
  if (invited.kind !== "invited") throw new Error("expected an invitation");
  const { DELETE } = await import("../app/api/projects/[slug]/access/invites/[inviteId]/route");
  mockSession("owner");

  const res = await DELETE(
    new Request(`http://app/api/projects/cake/access/invites/${invited.invite.id}`, { method: "DELETE" }),
    { params: Promise.resolve({ slug: "cake", inviteId: invited.invite.id }) },
  );
  expect(res.status).toBe(200);

  const id = await signUp(makeAuth(), "gone@example.com");
  expect(await projectForUser(id, "cake")).toBeNull();
  expect(await db.select().from(schema.projectAccess)).toHaveLength(0);
});

test("an invitation is redeemed once, however often the redemption runs", async () => {
  const cake = await ownersProject("cake");
  await grantAccess(cake, "twice@example.com", "comment");
  await seedUser(db, "twice", "twice@example.com");

  await redeemInvites("twice@example.com", "twice");
  await redeemInvites("twice@example.com", "twice");
  const rows = await db.select().from(schema.projectAccess);
  expect(rows.map((r) => `${r.userId}:${r.role}`)).toEqual(["twice:comment"]);
});

test("only the owner changes an invitation, and a member is told whose it is", async () => {
  const cake = await ownersProject("cake");
  await seedUser(db, "anna", "anna@example.com");
  await grantAccess(cake, "anna@example.com", "edit");
  const invited = await grantAccess(cake, "pending@example.com", "view");
  if (invited.kind !== "invited") throw new Error("expected an invitation");
  const { PATCH } = await import("../app/api/projects/[slug]/access/invites/[inviteId]/route");
  mockSession("anna");

  const res = await PATCH(
    new Request(`http://app/api/projects/cake/access/invites/${invited.invite.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "edit" }),
    }),
    { params: Promise.resolve({ slug: "cake", inviteId: invited.invite.id }) },
  );
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({ code: "owner_only" });
  expect((await listInvites(cake.id)).map((i) => i.role)).toEqual(["view"]);
});

test("the owner changes a member's role in its row; a role outside the three is refused", async () => {
  const cake = await ownersProject("cake");
  await seedUser(db, "anna", "anna@example.com");
  await grantAccess(cake, "anna@example.com", "view");
  const { PATCH } = await import("../app/api/projects/[slug]/access/[userId]/route");
  mockSession("owner");
  const patch = (role: string): Request =>
    new Request("http://app/api/projects/cake/access/anna", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role }),
    });
  const ctx = { params: Promise.resolve({ slug: "cake", userId: "anna" }) };

  const changed = await PATCH(patch("comment"), ctx);
  expect(changed.status).toBe(200);
  // In force on the member's very next request.
  expect((await projectForUser("anna", "cake"))?.role).toBe("comment");

  const refused = await PATCH(patch("owner"), { params: Promise.resolve({ slug: "cake", userId: "anna" }) });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "invalid_role" });
  expect((await projectForUser("anna", "cake"))?.role).toBe("comment");
});
