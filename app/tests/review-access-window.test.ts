// The menu's access window on a project's address: what each
// viewer is shown, the owner's changes made from the page through the panel's own
// core, and a request for more access from a member, an account by link and a guest.
//
// Driven through the route the browser reaches, so the access decision in front of
// the surface and the window's own checks are exercised together.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import type { LinkRole, MemberRole } from "@/lib/publish/projects-access";

import { links } from "@/extensions/links";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProject, setActivePublication, type Project } from "@/lib/projects/repo";
import { issueGuestCookie, issueSessionCookie, projectScope } from "@/lib/review/access";
import { resetGuestRateLimit } from "@/lib/review/guest-rate-limit";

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
  ACCESS_GRANT_WINDOW_SECONDS: "300",
  ACCESS_GRANT_MAX: "20",
  ACCESS_CREATE_MAX: "100",
  ACCESS_SHARE_MAX: "40",
  INVITE_RECIPIENTS_WINDOW_SECONDS: "86400",
  INVITE_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_DAYS: "0",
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
  await resetGuestRateLimit();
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
async function call(method: "GET" | "POST", path: string, cookie: string, body?: unknown, origin = `https://${host()}`): Promise<Answer> {
  const route = await import("@/app/api/site/[project]/[...path]/route");
  const segments = path.split("?")[0]?.replace(/^\//, "").split("/") ?? [];
  const req = new Request(`https://${host()}${path}`, {
    method,
    headers: {
      host: host(),
      origin,
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await route[method](req, { params: Promise.resolve({ project: project.slug, path: segments }) });
  const text = await res.text();
  return { status: res.status, json: text === "" ? {} : JSON.parse(text) };
}

/** The window as this reader gets it. */
function windowOf(cookie: string): Promise<Answer> {
  return call("GET", "/_review/access", cookie);
}

/** One change from the window. */
function act(cookie: string, action: string, body: unknown): Promise<Answer> {
  return call("POST", `/_review/access/${action}`, cookie, body);
}

/** The roles of the project's current members, by user; a revoked row is history. */
async function roles(): Promise<Record<string, string>> {
  const rows = await db.select().from(schema.projectAccess);
  const live = rows.filter((r) => r.projectId === project.id && r.revokedAt === null);
  return Object.fromEntries(live.map((r) => [r.userId, r.role]));
}

describe("what the window shows", () => {
  test("the owner gets the people, the invites and the requests", async () => {
    await openProject("link");
    await addMember("commenter", "comment");
    const answer = await windowOf(as("owner"));
    expect(answer.status).toBe(200);
    expect(answer.json.role).toBe("owner");
    expect(answer.json.access).toBe("link");
    expect(answer.json.members).toEqual([{ email: "commenter@example.com", name: expect.any(String), role: "comment", you: false }]);
    expect(answer.json.requests).toEqual([]);
    expect(JSON.stringify(answer.json)).not.toContain("cipher");
  });

  test("a member gets the list; an account by link gets none", async () => {
    await openProject("link");
    await addMember("commenter", "comment");
    const member = await windowOf(as("commenter"));
    expect(member.json.role).toBe("comment");
    expect(member.json.nextRole).toBe("edit");
    expect(Array.isArray(member.json.members)).toBe(true);
    // The password's value is the owner's alone.
    expect(member.json.password).toBeNull();

    const stranger = await windowOf(as("stranger"));
    expect(stranger.json.role).toBe("view");
    expect(stranger.json.members).toBeUndefined();
    expect(stranger.json.requestPending).toBe(false);
  });

  test("a guest is told where to sign in", async () => {
    await openProject("link");
    const answer = await windowOf(asGuest());
    expect(answer.json.role).toBe("view");
    expect(String(answer.json.signIn)).toStartWith("https://instance.example/");
  });
});

describe("the owner's changes", () => {
  test("change a role, take access away, and answer with the window afresh", async () => {
    await openProject("link");
    await addMember("commenter", "comment");
    const changed = await act(as("owner"), "role", { email: "commenter@example.com", role: "edit" });
    expect(changed.status).toBe(200);
    expect((await roles()).commenter).toBe("edit");
    expect(changed.json.members).toEqual([expect.objectContaining({ role: "edit" })]);

    const removed = await act(as("owner"), "remove", { email: "commenter@example.com" });
    expect(removed.status).toBe(200);
    expect((await roles()).commenter).toBeUndefined();
  });

  test("an invitation to an existing account makes it a member with the role", async () => {
    await openProject("invited");
    const answer = await act(as("owner"), "invite", { email: "viewer@example.com", role: "view" });
    expect(answer.status).toBe(200);
    expect((await roles()).viewer).toBe("view");
    const again = await act(as("owner"), "invite", { email: "viewer@example.com", role: "edit" });
    expect(again.json.code).toBe("already_granted");
  });

  test("general access, link role and indexing change from the window", async () => {
    await openProject("invited");
    const answer = await act(as("owner"), "general", { access: "link", linkRole: "comment" });
    expect(answer.status).toBe(200);
    expect(answer.json.access).toBe("link");
    expect(answer.json.linkRole).toBe("comment");
    const bad = await act(as("owner"), "general", { access: "everyone" });
    expect(bad.json.code).toBe("invalid");
  });

  test("the password switches on with a value long enough, shows to the owner, and off", async () => {
    await openProject("link");
    expect((await act(as("owner"), "password", { on: true, password: "ab" })).json.code).toBe("too_short");
    const on = await act(as("owner"), "password", { on: true, password: "long enough secret" });
    expect(on.json.passwordOn).toBe(true);
    // The owner sees and copies it in the window, as in the panel.
    expect(on.json.password).toBe("long enough secret");
    const off = await act(as("owner"), "password", { on: false });
    expect(off.json.passwordOn).toBe(false);
    // Switching on again starts from the previous value.
    expect(off.json.password).toBe("long enough secret");
  });

  test("a member cannot change access, and a foreign page cannot write", async () => {
    await openProject("link");
    await addMember("editor", "edit");
    const refused = await act(as("editor"), "general", { access: "invited" });
    expect(refused.json.code).toBe("role_changed");
    const foreign = await call("POST", "/_review/access/general", as("owner"), { access: "invited" }, "https://evil.example");
    expect(foreign.json.code).toBe("bad_origin");
  });
});

describe("asking for more", () => {
  test("a member asks for the next role, the owner sees and grants it", async () => {
    await openProject("link");
    await addMember("commenter", "comment");
    const asked = await act(as("commenter"), "request", { role: "edit" });
    expect(asked.status).toBe(200);
    expect(asked.json.requestPending).toBe(true);

    const owner = await windowOf(as("owner"));
    const requests = owner.json.requests;
    expect(Array.isArray(requests) ? requests.length : 0).toBe(1);
    const id = Array.isArray(requests) ? Reflect.get(requests[0], "id") : null;
    const granted = await act(as("owner"), "decide", { id, role: "edit" });
    expect(granted.status).toBe(200);
    expect((await roles()).commenter).toBe("edit");
  });

  test("an account by link asks too; a role not above its own is refused", async () => {
    await openProject("link");
    expect((await act(as("stranger"), "request", { role: "view" })).json.code).toBe("invalid_role");
    expect((await act(as("stranger"), "request", { role: "comment" })).status).toBe(200);
  });

  test("a guest is sent to sign in, and the owner has nothing to ask for", async () => {
    await openProject("link");
    expect((await act(asGuest(), "request", { role: "comment" })).json.code).toBe("sign_in");
    expect((await act(as("owner"), "request", { role: "edit" })).json.code).toBe("owner");
  });
});

describe("Make your own page in the menu", () => {
  const CHAT = "https://instance.example/chat";
  const { makeOwnPage } = links;

  // The version names the page a newcomer starts from; an instance names none.
  beforeEach(() => {
    links.makeOwnPage = () => CHAT;
  });
  afterEach(() => {
    links.makeOwnPage = makeOwnPage;
  });

  test("on an instance nobody is offered it", async () => {
    links.makeOwnPage = makeOwnPage;
    await openProject("link");
    expect((await menuOf(as("stranger"))).menu.makeOwn).toBeNull();
    expect((await menuOf(asGuest())).menu.makeOwn).toBeNull();
  });

  /** The menu part of the widget's state, as this reader gets it. */
  async function menuOf(cookie: string, locale?: string): Promise<{ menu: Record<string, unknown>; ui: Record<string, string> }> {
    const route = await import("@/app/api/site/[project]/[...path]/route");
    const req = new Request(`https://${host()}/_review/state?page=%2F`, {
      headers: { host: host(), origin: `https://${host()}`, cookie, ...(locale ? { "accept-language": locale } : {}) },
    });
    const res = await route.GET(req, { params: Promise.resolve({ project: project.slug, path: ["_review", "state"] }) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { menu: Record<string, unknown>; strings: { ui: Record<string, string> } };
    return { menu: body.menu, ui: body.strings.ui };
  }

  test("an account with no project of its own is offered the panel's chat", async () => {
    await openProject("link");
    const { menu } = await menuOf(as("stranger"));
    expect(menu.makeOwn).toBe(CHAT);
    // Nothing else about the account travels with it.
    expect(Object.keys(menu).sort()).toEqual(["access", "makeOwn", "role", "signedIn"]);
  });

  test("a member of a closed project with nothing of their own gets it too", async () => {
    await openProject("invited");
    await addMember("viewer", "view");
    expect((await menuOf(as("viewer"))).menu.makeOwn).toBe(CHAT);
  });

  test("the owner, and anyone with a live project, does not", async () => {
    await openProject("link");
    expect((await menuOf(as("owner"))).menu.makeOwn).toBeNull();
    await createProject("stranger", { name: "Mine", slug: "mine" });
    expect((await menuOf(as("stranger"))).menu.makeOwn).toBeNull();
  });

  test("a deleted project does not count as one's own", async () => {
    await openProject("link");
    const mine = await createProject("stranger", { name: "Mine", slug: "mine" });
    await db.update(schema.project).set({ deletedAt: new Date() }).where(eq(schema.project.id, mine.id));
    expect((await menuOf(as("stranger"))).menu.makeOwn).toBe(CHAT);
  });

  test("a guest who sees the menu is offered it too", async () => {
    await openProject("link", "comment");
    const { menu } = await menuOf(asGuest());
    expect(menu.makeOwn).toBe(CHAT);
    expect(menu.signedIn).toBe(false);
    expect(Object.keys(menu).sort()).toEqual(["access", "makeOwn", "role", "signedIn"]);
  });
});
