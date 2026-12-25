// The role matrix on the review surface of a project's address: who reads threads, who
// writes, who resolves — for members by role, and for a signed-in account and a guest by
// the role by link — and what a write is told when the role or the access changes under an
// open page.
//
// Driven through the route the browser reaches, so the access decision in front of
// the surface and the surface's own role checks are exercised together.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { LinkRole, MemberRole } from "@/lib/publish/projects-access";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { revokeAccess } from "@/lib/projects/access";
import { setMemberRole } from "@/lib/projects/invites";
import { createProject, setActivePublication, type Project } from "@/lib/projects/repo";
import { issueGuestCookie, issueSessionCookie, projectScope } from "@/lib/review/access";
import { resetGuestRateLimit } from "@/lib/review/guest-rate-limit";
import { setGeneralAccess } from "@/lib/visibility/general-access";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  REVIEW_COMMENT_MAX_LENGTH: "2000",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta Ltd",
  COMPANY_CONTACT_EMAIL: "hello@example.com",
  COMPANY_ABUSE_EMAIL: "abuse@example.com",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "200",
  REVIEW_SESSION_TTL_SECONDS: "43200",
  REVIEW_GRANT_TTL_SECONDS: "60",
  REVIEW_HANDOFF_TTL_SECONDS: "15",
  REVIEW_HANDSHAKE_RETRY_SECONDS: "60",
  REVIEW_GUEST_TTL_SECONDS: "31536000",
  REVIEW_GUEST_WINDOW_SECONDS: "60",
  // Small, so the budget is reachable in a few writes.
  REVIEW_GUEST_MAX: "2",
  REVIEW_MAX_GUESTS_PER_PROJECT: "1000",
  PROJECT_PASSWORD_MAX_FAILURES: "10",
  PROJECT_PASSWORD_PAUSE_SECONDS: "900",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let project: Project;

/** Create the project under test with the general access a scenario needs. */
async function openProject(generalAccess: "invited" | "link", linkRole: LinkRole = "view"): Promise<void> {
  project = await createProject("owner", { name: "Cake", slug: "cake", generalAccess, linkRole });
  const version = await recordVersion(project.id, null, "", "owner", 1024);
  // The review surface of the address works on the version standing there.
  await setActivePublication(project.id, version.id);
}

/** Make an account a member with a role, without the invitation email. */
async function addMember(userId: string, role: MemberRole): Promise<void> {
  await db.insert(schema.projectAccess).values({ id: `access-${userId}`, projectId: project.id, userId, role });
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  resetGuestRateLimit();
  for (const id of ["owner", "editor", "commenter", "viewer", "stranger"]) {
    await seedUser(db, id, `${id}@example.com`);
    await seedSession(db, `${id}-session`, id);
  }
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

/** The cookie pair as a request carries it, without the Set-Cookie attributes. */
function carried(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

/** An account's cookie for the project's address, as the handshake leaves it. */
function as(userId: string): string {
  return carried(issueSessionCookie(projectScope(project.id), userId, `${userId}-session`));
}

/** A guest's cookie for the project's address. */
function asGuest(): string {
  return carried(issueGuestCookie(projectScope(project.id)).cookie);
}

const host = (): string => `${project.slug}.pages.example`;

interface Answer {
  status: number;
  json: Record<string, unknown>;
}

/** Call one review endpoint the way the widget on the project's address would. */
async function call(method: "GET" | "POST", path: string, cookie: string, body?: unknown): Promise<Answer> {
  const route = await import("@/app/api/site/[project]/[...path]/route");
  const segments = path.split("?")[0]?.replace(/^\//, "").split("/") ?? [];
  const req = new Request(`https://${host()}${path}`, {
    method,
    headers: {
      host: host(),
      origin: `https://${host()}`,
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await route[method](req, { params: Promise.resolve({ project: project.slug, path: segments }) });
  const text = await res.text();
  return { status: res.status, json: text === "" ? {} : JSON.parse(text) };
}

/** The widget's state for this reader. */
function state(cookie: string): Promise<Answer> {
  return call("GET", "/_review/state?page=%2F", cookie);
}

/** Try to open a thread on the headline. */
function remark(cookie: string, body = "Bigger, please"): Promise<Answer> {
  return call("POST", "/_review/threads", cookie, {
    page: "/",
    selector: "html > body > h1",
    label: "h1 · «Ceramics»",
    body,
  });
}

/** Open a thread as the owner and hand back its id. */
async function ownerThread(): Promise<string> {
  const answer = await remark(as("owner"));
  expect(answer.status).toBe(200);
  const thread = answer.json.thread;
  const id = typeof thread === "object" && thread !== null ? Reflect.get(thread, "id") : undefined;
  if (typeof id !== "string") throw new Error("no thread id in the answer");
  return id;
}

/** Try to reply in a thread. */
function reply(cookie: string, threadId: string): Promise<Answer> {
  return call("POST", `/_review/threads/${threadId}/messages`, cookie, { body: "Agreed" });
}

/** Try to resolve a thread. */
function resolve(cookie: string, threadId: string): Promise<Answer> {
  return call("POST", `/_review/threads/${threadId}/resolve`, cookie, { resolved: true });
}

describe("members by role", () => {
  beforeEach(async () => {
    await openProject("invited");
    await addMember("editor", "edit");
    await addMember("commenter", "comment");
    await addMember("viewer", "view");
  });

  test("view sees no threads, pins or count, and can neither write nor reply", async () => {
    const id = await ownerThread();
    const seen = await state(as("viewer"));
    expect(seen.status).toBe(200);
    expect(seen.json.viewer).toEqual({ name: "", guest: false, canResolve: false, canComment: false, mention: null });
    expect(seen.json.threads).toEqual([]);
    expect(seen.json.openCount).toBeNull();

    for (const answer of [await remark(as("viewer")), await reply(as("viewer"), id)]) {
      expect(answer.status).toBe(403);
      expect(answer.json.code).toBe("role_changed");
    }
  });

  test("comment reads and writes, but cannot resolve", async () => {
    const id = await ownerThread();
    const seen = await state(as("commenter"));
    expect(seen.json.viewer).toEqual({ name: "", guest: false, canResolve: false, canComment: true, mention: null });
    expect(seen.json.threads).toHaveLength(1);
    expect(seen.json.openCount).toBe(1);

    expect((await remark(as("commenter"))).status).toBe(200);
    expect((await reply(as("commenter"), id)).status).toBe(200);
    const refused = await resolve(as("commenter"), id);
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("role_changed");
  });

  test("edit resolves, and so does the owner", async () => {
    const id = await ownerThread();
    expect((await state(as("editor"))).json.viewer).toMatchObject({ canResolve: true, canComment: true });
    const closed = await resolve(as("editor"), id);
    expect(closed.status).toBe(200);
    expect(closed.json.openCount).toBe(0);
    expect((await call("POST", `/_review/threads/${id}/resolve`, as("owner"), { resolved: false })).status).toBe(200);
  });

  test("a signed-in stranger on an invited-only project reaches nothing", async () => {
    const answer = await state(as("stranger"));
    expect(answer.status).toBe(401);
  });
});

describe("the role by link", () => {
  test("view: an account and a guest read the site, but no threads, and write nothing", async () => {
    await openProject("link", "view");
    await ownerThread();
    const readers: { cookie: string; guest: boolean }[] = [
      { cookie: as("stranger"), guest: false },
      { cookie: asGuest(), guest: true },
    ];
    for (const { cookie, guest } of readers) {
      const seen = await state(cookie);
      expect(seen.status).toBe(200);
      expect(seen.json.viewer).toEqual({ name: "", guest, canResolve: false, canComment: false, mention: null });
      expect(seen.json.threads).toEqual([]);
      const refused = await remark(cookie);
      expect(refused.status).toBe(403);
      expect(refused.json.code).toBe("role_changed");
    }
  });

  test("comment: an account and a guest write and reply, and neither resolves", async () => {
    await openProject("link", "comment");
    const id = await ownerThread();
    for (const cookie of [as("stranger"), asGuest()]) {
      const seen = await state(cookie);
      expect(seen.json.viewer).toMatchObject({ canResolve: false, canComment: true });
      // The owner's thread at least; the account's own from the turn before, too.
      expect(Array.isArray(seen.json.threads) && seen.json.threads.length > 0).toBe(true);
      expect((await remark(cookie)).status).toBe(200);
      expect((await reply(cookie, id)).status).toBe(200);
      expect((await resolve(cookie, id)).json.code).toBe("role_changed");
    }
  });

  test("a member keeps their own role on a project open by link", async () => {
    // The role by link is "comment", but the member's own "view" is what counts
    //.
    await openProject("link", "comment");
    await addMember("viewer", "view");
    expect((await state(as("viewer"))).json.viewer).toMatchObject({ canComment: false });
    expect((await remark(as("viewer"))).json.code).toBe("role_changed");
  });
});

describe("a change under an open page", () => {
  test("a member's role lowered refuses their next write with role_changed", async () => {
    await openProject("invited");
    await addMember("commenter", "comment");
    const cookie = as("commenter");
    expect((await remark(cookie)).status).toBe(200);

    await setMemberRole(project.id, "commenter", "view");
    const refused = await remark(cookie, "Still here");
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("role_changed");
  });

  test("a member's role raised lets them resolve on the next request", async () => {
    await openProject("invited");
    await addMember("commenter", "comment");
    const id = await ownerThread();
    expect((await resolve(as("commenter"), id)).json.code).toBe("role_changed");
    await setMemberRole(project.id, "commenter", "edit");
    expect((await resolve(as("commenter"), id)).status).toBe(200);
  });

  test("a member's access taken away refuses their next write with access_lost", async () => {
    await openProject("invited");
    await addMember("commenter", "comment");
    const cookie = as("commenter");
    expect((await remark(cookie)).status).toBe(200);

    expect(await revokeAccess(project.id, "commenter")).toBe(true);
    const refused = await remark(cookie, "Still here");
    expect(refused.status).toBe(401);
    expect(refused.json.code).toBe("access_lost");
  });

  test("a revoked member on a project open by link falls back to the role by link", async () => {
    // Access stays — by the link — so the refusal is about the role, not the access.
    await openProject("link", "view");
    await addMember("commenter", "comment");
    const cookie = as("commenter");
    expect((await remark(cookie)).status).toBe(200);

    await revokeAccess(project.id, "commenter");
    const refused = await remark(cookie, "Still here");
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("role_changed");
  });

  test("the role by link lowered refuses a guest's next write with role_changed", async () => {
    await openProject("link", "comment");
    const guest = asGuest();
    expect((await remark(guest)).status).toBe(200);

    await setGeneralAccess(project, { linkRole: "view" });
    const refused = await remark(guest, "Still here");
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("role_changed");
  });

  test("the project made private refuses an account by link with access_lost", async () => {
    await openProject("link", "comment");
    const cookie = as("stranger");
    expect((await remark(cookie)).status).toBe(200);

    await setGeneralAccess(project, { generalAccess: "invited" });
    const refused = await remark(cookie, "Still here");
    expect(refused.status).toBe(401);
    expect(refused.json.code).toBe("access_lost");
  });
});

describe("the link budget", () => {
  test("counts an account that arrived by the link, like a guest", async () => {
    await openProject("link", "comment");
    for (const cookie of [as("stranger"), asGuest()]) {
      expect((await remark(cookie, "one")).status).toBe(200);
      expect((await remark(cookie, "two")).status).toBe(200);
      const third = await remark(cookie, "three");
      expect(third.status).toBe(429);
      expect(third.json.code).toBe("too_many");
    }
  });

  test("does not count a member, whatever their role", async () => {
    await openProject("link", "comment");
    await addMember("commenter", "comment");
    for (const body of ["one", "two", "three", "four"]) {
      expect((await remark(as("commenter"), body)).status).toBe(200);
    }
  });
});
