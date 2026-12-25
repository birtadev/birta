// The daily cap on invitation recipients, seen from each surface that sends emails:
// what a refusal says, that nothing is created or sent for it, and that it is checked
// before the per-attempt throttle, so hitting the cap does not also spend the
// allowance meant for re-inviting people already reached today.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProjectTool } from "@/lib/mcp/create-project-tool";
import { accessMailSettled } from "@/lib/notifications/access";
import { createProject, type Project } from "@/lib/projects/repo";
import { shareProjectWith } from "@/lib/projects/sharing-actions";
import { handleAccessWindow } from "@/lib/review/access-window";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ENV = {
  BETTER_AUTH_URL: "http://localhost:3000",
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
  ACCESS_GRANT_WINDOW_SECONDS: "60",
  // Small, so a few refusals would exhaust it if they were charged to it.
  ACCESS_GRANT_MAX: "3",
  // The list allowances cannot go below one full list (20), so tests send more lists.
  ACCESS_CREATE_MAX: "20",
  ACCESS_SHARE_MAX: "20",
  INVITE_RECIPIENTS_WINDOW_SECONDS: "86400",
  INVITE_RECIPIENTS_MAX: "50",
  INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: "2",
  INVITE_NEW_ACCOUNT_DAYS: "7",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let project: Project;

/** Stand in for the owner's panel session. */
function mockSession(userId: string): void {
  mock.module("@/lib/auth", () => ({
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
  project = await createProject("owner", { name: "Cake shop", slug: "cake-shop" });
  mockSession("owner");
  // The new account's whole daily cap, spent on two people.
  expect((await shareProjectWith("owner", project, ["a@example.com", "b@example.com"])).kind).toBe("shared");
});

afterEach(async () => {
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

/** Every address with a live or revoked invitation to any of the owner's projects. */
async function invited(): Promise<string[]> {
  const rows = await db.select({ email: schema.projectInvite.email }).from(schema.projectInvite);
  return rows.map((row) => row.email).sort();
}

/** The panel's single-address invite on the project's access tab. */
async function panelInvite(email: string): Promise<Response> {
  const { POST } = await import("@/app/api/projects/[slug]/access/route");
  const req = new Request("http://app/api/projects/cake-shop/access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, role: "view" }),
  });
  return POST(req, { params: Promise.resolve({ slug: "cake-shop" }) });
}

/** The owner's invite from the access window on the site itself. */
async function windowInvite(email: string): Promise<Response | null> {
  const req = new Request("https://cake-shop.pages.example/_review/access/invite", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://cake-shop.pages.example", host: "cake-shop.pages.example" },
    body: JSON.stringify({ email, role: "view" }),
  });
  return handleAccessWindow(req, ["access", "invite"], project, { kind: "member", userId: "owner", role: "owner" });
}

/** Creating a project with people from the panel form. */
async function panelCreate(slug: string, emails: string[]): Promise<Response> {
  const { POST } = await import("@/app/api/projects/route");
  const body = { name: slug, slug, emails };
  return POST(
    new Request("http://app/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

test("panel invite: a refusal at the cap neither sends nor spends the grant allowance", async () => {
  for (let i = 0; i < 5; i++) {
    const res = await panelInvite(`new${i}@example.com`);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { code: string }).code).toBe("too_many");
  }
  expect(await invited()).toEqual(["a@example.com", "b@example.com"]);
  // Five refusals with an allowance of three: re-inviting someone already reached still
  // reaches the grant itself (it answers "already invited", not "too many").
  const again = await panelInvite("a@example.com");
  expect(((await again.json()) as { code: string }).code).not.toBe("too_many");
});

test("access window: a refusal at the cap neither sends nor spends the grant allowance", async () => {
  for (let i = 0; i < 5; i++) {
    const res = await windowInvite(`new${i}@example.com`);
    expect(res?.status).toBe(429);
  }
  expect(await invited()).toEqual(["a@example.com", "b@example.com"]);
  const again = await windowInvite("a@example.com");
  expect(again?.status).toBe(409);
});

test("panel create: over the cap says so for today, creates nothing, spends no allowance", async () => {
  // Each refused list names three people; charged to the 20-address allowance, the
  // seventh would already be refused as "too many attempts".
  for (let i = 0; i < 8; i++) {
    const res = await panelCreate(`shop-${i}`, [`x${i}@example.com`, `y${i}@example.com`, `z${i}@example.com`]);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { code: string }).code).toBe("too_many_invited");
  }
  expect(await db.select().from(schema.project).where(eq(schema.project.slug, "shop-0"))).toHaveLength(0);
  expect(await invited()).toEqual(["a@example.com", "b@example.com"]);
  const reached = await panelCreate("bakery", ["a@example.com", "b@example.com"]);
  expect(reached.status).toBe(201);
});

test("agent create: over the cap is an error that creates nothing", async () => {
  const result = await createProjectTool("owner", { name: "Bakery", invites: [{ email: "c@example.com" }] });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("Too many people invited today");
  expect(await db.select().from(schema.project).where(eq(schema.project.name, "Bakery"))).toHaveLength(0);
});
