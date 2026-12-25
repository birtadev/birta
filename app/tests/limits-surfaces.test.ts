// The same common limit, met from the panel's API and from an agent's tool.
// Both are checked here in one file because the point of the check is that they cannot
// answer differently — the panel hides the control, but the server is what protects
// the limit, and the agent only ever sees the server's answer.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { setSiteMarkTool } from "@/lib/mcp/settings-tools";
import { createProjectTool } from "@/lib/mcp/create-project-tool";
import { accessMailSettled } from "@/lib/notifications/access";
import * as schema from "@/lib/db/schema";
import { PROJECTS_LIMIT } from "@/lib/limits";
import { createProject, findActiveProjectBySlug } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const OWNER = "owner";
const MEMBER = "member";
const PANEL = "https://app.birta.test";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: PANEL,
  // The mark's answer names the edition's brand, which comes from its config.
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta OÜ",
  COMPANY_CONTACT_EMAIL: "hi@birta.test",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;

/** Stub the panel session; the agent path resolves its owner from the same helper. */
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
  await seedUser(db, OWNER, "owner@example.com");
  await seedUser(db, MEMBER, "member@example.com");
  mockSession(OWNER);
});

afterEach(async () => {
  // Granting access fires a message nobody awaits. Let it finish before the
  // database goes: otherwise its reads land in whichever database the NEXT suite
  // installs.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

/** Fill the account with live projects in one insert — creating them one by one is slow. */
async function fillSites(count: number): Promise<void> {
  await db.insert(schema.project).values(
    Array.from({ length: count }, (_, i) => ({ id: `p${i}`, userId: OWNER, slug: `site-${i}`, name: `Site ${i}` })),
  );
}

function createRequest(body: unknown): Request {
  return new Request("http://app/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function markRequest(show: boolean): Request {
  return new Request("http://app/api/projects/one/mark", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ show }),
  });
}

function ctx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

// --- one more site ---------------------------------------------------------------

test("the panel's API refuses a project over the common limit", async () => {
  await fillSites(PROJECTS_LIMIT);
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(createRequest({ name: "One more" }));

  expect(res.status).toBe(422);
  const body = (await res.json()) as { error: string; code: string };
  expect(body.code).toBe("limit");
  expect(body.error).toContain(`${PROJECTS_LIMIT} projects`);
  expect(body.error).not.toMatch(/plan/i);
  // Nothing was created: the refusal is the whole outcome.
  expect(await findActiveProjectBySlug("one-more")).toBeNull();
});

test("an agent hears the same refusal, in the same words", async () => {
  await fillSites(PROJECTS_LIMIT);
  const answer = await createProjectTool(OWNER, { name: "One more" });
  expect(answer.isError).toBe(true);
  expect(answer.text).toContain(`${PROJECTS_LIMIT} projects`);
  expect(answer.text).not.toMatch(/plan|\$|checkout|card/i);
});

test("one under the limit lets the next project through on both surfaces", async () => {
  await fillSites(PROJECTS_LIMIT - 2);

  const { POST } = await import("../app/api/projects/route");
  expect((await POST(createRequest({ name: "Next one" }))).status).toBe(201);
  expect((await createProjectTool(OWNER, { name: "Last one" })).isError).toBe(false);
  expect((await createProjectTool(OWNER, { name: "Over" })).isError).toBe(true);
});

// --- the mark on a site ----------------------------------------------------------

test("any owner hides the mark, and the answer is the state a visitor would see", async () => {
  await createProject(OWNER, { name: "One", slug: "one" });
  const { PUT } = await import("../app/api/projects/[slug]/mark/route");

  const off = await PUT(markRequest(false), ctx("one"));
  expect(off.status).toBe(200);
  expect((await off.json()) as { show: boolean }).toMatchObject({ show: false });
  expect((await findActiveProjectBySlug("one"))?.hideBadge).toBe(true);

  const on = await PUT(markRequest(true), ctx("one"));
  expect((await on.json()) as { show: boolean }).toMatchObject({ show: true });
});

test("the agent's tool hides the mark too, and only the site's owner may set it", async () => {
  await createProject(OWNER, { name: "One", slug: "one" });
  const set = await setSiteMarkTool(OWNER, "one", false);
  expect(set.isError).toBe(false);
  expect(set.text).toContain("off for this project");

  // A member of a shared project does not carry the owner's right; it is
  // answered as "not yours to do".
  const { grantAccess } = await import("@/lib/projects/invites");
  const project = await findActiveProjectBySlug("one");
  if (!project) throw new Error("the project set up above is gone");
  await grantAccess(project, "member@example.com");
  const member = await setSiteMarkTool(MEMBER, "one", true);
  expect(member.isError).toBe(true);
  expect(member.text).toContain("owner");
});
