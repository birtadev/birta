// What a guest can and cannot do on a project's address opened by link with the role
// "comment", through the route the browser actually
// reaches. The owner's half of this surface is covered by review-api.test.ts; here the
// question is only what changes when the reader has no account. The role matrix
// itself is review-roles.test.ts.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { versionAddressLabel } from "@/lib/projects/version-address";
import {
  createProject,
  deletePublication,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import {
  issueGuestCookie,
  issueSessionCookie,
  projectScope,
  versionScope,
  type AccessScope,
} from "@/lib/review/access";
import { resetGuestRateLimit } from "@/lib/review/guest-rate-limit";
import { listThreads } from "@/lib/review/repo";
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
  // Small on purpose: the budget itself is what this suite has to be able to reach.
  // Four rather than two, because every write a link reader can loop on spends a slot
  // now — replies and edits and deletes, not only new remarks.
  REVIEW_GUEST_MAX: "4",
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
let version: VersionRow;
let guestCookie: string;
let ownerCookie: string;

/** The cookie pair as a request carries it, without the Set-Cookie attributes. */
function carried(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

/** A fresh guest of the project's address, as a browser that has not been here before. */
function newGuest(): string {
  return carried(issueGuestCookie(scope()).cookie);
}

/** An account's cookie for the project's address. */
function accountCookie(userId: string, session: string): string {
  return carried(issueSessionCookie(scope(), userId, session));
}

/** What every carrier of the project's address is signed for. */
const scope = (): AccessScope => projectScope(project.id);

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await resetGuestRateLimit();
  await seedUser(db, "owner", "owner@example.com");
  await seedSession(db, "owner-session", "owner");
  // Open by link with the role "comment": the one setting a guest may write under. Said
  // rather than taken, since a new project is invited-only.
  project = await createProject("owner", {
    name: "Cake",
    slug: "cake",
    generalAccess: "link",
    linkRole: "comment",
  });
  version = await recordVersion(project.id, null, "", "owner", 1024);
  // On the project address: the version the address and its review surface show.
  await setActivePublication(project.id, version.id);
  guestCookie = newGuest();
  ownerCookie = accountCookie("owner", "owner-session");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

/** The project's own address: where guests review now. */
const host = (): string => `${project.slug}.pages.example`;

/** Call one review endpoint the way the widget on the project's address would. */
async function call(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  opts: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const route = await import("@/app/api/site/[project]/[...path]/route");
  const segments = path.split("?")[0]?.replace(/^\//, "").split("/") ?? [];
  const req = new Request(`https://${host()}${path}`, {
    method,
    headers: {
      host: host(),
      origin: `https://${host()}`,
      cookie: opts.cookie ?? guestCookie,
      ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const res = await route[method](req, {
    params: Promise.resolve({ project: project.slug, path: segments }),
  });
  const text = await res.text();
  return { status: res.status, json: text === "" ? {} : JSON.parse(text) };
}

/** One field of a JSON value the surface answered with, still unknown until asserted. */
function pick(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

/** One item of a JSON array the surface answered with, or undefined. */
function nth(value: unknown, index: number): unknown {
  return Array.isArray(value) ? value[index] : undefined;
}

/** The first message of a thread as the surface answered it. */
function firstMessage(thread: unknown): unknown {
  return nth(pick(thread, "messages"), 0);
}

/** The id of a thread's first message, as a path segment. */
function firstMessageId(thread: unknown): string {
  return String(pick(firstMessage(thread), "id") ?? "");
}

/** Leave one remark, from whichever reader holds this cookie, and hand back the thread. */
async function remark(body: string, cookie?: string): Promise<unknown> {
  const answer = await call("POST", "/_review/threads", {
    cookie,
    body: { page: "/", selector: "html > body > h1", label: "h1 · «Ceramics»", body },
  });
  expect(answer.status).toBe(200);
  const thread = answer.json.thread;
  if (typeof thread !== "object" || thread === null) throw new Error("no thread in the answer");
  return thread;
}

test("a guest is shown the name they will be signing with, and an account is shown none", async () => {
  const answer = await call("GET", "/_review/state?page=%2F");
  expect(answer.status).toBe(200);
  const viewer = answer.json.viewer;
  expect(viewer).toMatchObject({ guest: true, canResolve: false, canComment: true });
  // The nickname is two words, and it is in the state so the widget can tell the
  // guest who they are — nothing else on the page says it.
  const name = pick(viewer, "name");
  expect(typeof name === "string" ? name.split(" ") : []).toHaveLength(2);

  // An account's is not: this surface shares an origin with whatever scripts the
  // published page carries, and a reviewer's email must not be readable by them.
  const owner = await call("GET", "/_review/state?page=%2F", { cookie: ownerCookie });
  expect(owner.json.viewer).toEqual({ name: "", guest: false, canResolve: true, canComment: true, mention: { agents: [] } });
});

test("the same browser comes back under the same name", async () => {
  const first = await call("GET", "/_review/state?page=%2F");
  const again = await call("GET", "/_review/state?page=%2F");
  expect(again.json.viewer).toEqual(first.json.viewer);

  // A different browser is a different person, with a name of its own.
  const elsewhere = await call("GET", "/_review/state?page=%2F", { cookie: newGuest() });
  expect(pick(elsewhere.json.viewer, "name")).not.toBe(pick(first.json.viewer, "name"));
});

test("a guest's remark is marked as one, and the owner reads it that way", async () => {
  const thread = await remark("A phone number here");
  expect(firstMessage(thread)).toMatchObject({ guest: true, mine: true });

  // The same message to the owner: still a guest's, and no longer theirs to touch.
  const seen = await call("GET", "/_review/state?page=%2F", { cookie: ownerCookie });
  expect(firstMessage(nth(seen.json.threads, 0))).toMatchObject({ guest: true, mine: false });
});

test("a guest edits and deletes their own, and nobody else's", async () => {
  const mine = await remark("Sctop");
  const theirs = await remark("Owner's own", ownerCookie);
  const myId = firstMessageId(mine);
  const theirId = firstMessageId(theirs);

  const edited = await call("PATCH", `/_review/messages/${myId}`, { body: { body: "Shorten" } });
  expect(edited.status).toBe(200);
  const refused = await call("PATCH", `/_review/messages/${theirId}`, {
    body: { body: "mine now" },
  });
  expect(refused.status).toBe(403);

  const removed = await call("DELETE", `/_review/messages/${myId}`);
  expect(removed.status).toBe(200);
  expect(removed.json.threadDeleted).toBe(true);
});

test("a guest cannot decide a remark has been dealt with", async () => {
  const thread = await remark("Move the button up", ownerCookie);
  const refused = await call("POST", `/_review/threads/${String(pick(thread, "id"))}/resolve`, {
    body: { resolved: true },
  });
  // The widget draws no switch for them, so the only way here is a role that changed
  // under an open page — which is what the refusal says.
  expect(refused.status).toBe(403);
  expect(refused.json.code).toBe("role_changed");
  expect((await listThreads(version.projectId, version.id))[0]?.resolvedAt).toBeNull();
});

test("a guest writing faster than the budget is asked to wait, and a member is not", async () => {
  // A remark that would be refused anyway must not spend a slot, or two typos would
  // cost a guest their whole budget.
  const empty = await call("POST", "/_review/threads", {
    body: { page: "/", selector: "h1", label: "h1", body: "   " },
  });
  expect(empty.status).toBe(400);

  for (const body of ["one", "two", "three", "four"]) await remark(body);
  const fifth = await call("POST", "/_review/threads", {
    body: { page: "/", selector: "h1", label: "h1", body: "five" },
  });
  expect(fifth.status).toBe(429);
  expect(fifth.json.code).toBe("too_many");

  // A member is exempt: they are on the project, and its own cap is what bounds them.
  const owned = await call("POST", "/_review/threads", {
    cookie: ownerCookie,
    body: { page: "/", selector: "h1", label: "h1", body: "three" },
  });
  expect(owned.status).toBe(200);
});

test("editing and deleting are budgeted too, not only writing", async () => {
  // The loop the budget has to bound is not "post again": one message id is enough to
  // rewrite for ever, and a post-then-delete pair leaves a tombstone the version's own
  // comment cap does not count.
  const mine = await remark("Sctop");
  const id = firstMessageId(mine);
  for (let attempt = 0; attempt < 3; attempt++) {
    const edited = await call("PATCH", `/_review/messages/${id}`, {
      body: { body: `Shorten ${attempt}` },
    });
    expect(edited.status).toBe(200);
  }
  const refused = await call("PATCH", `/_review/messages/${id}`, { body: { body: "again" } });
  expect(refused.status).toBe(429);
});

test("an account that arrived by the link is on the same budget as a guest", async () => {
  // Anyone can have an account in the time it takes to read an email, so the link
  // viewer is exactly who the budget was written for — being signed in is not the
  // assurance it looks like here. A member of the project is the one who is exempt.
  await seedUser(db, "stranger", "stranger@example.com");
  await seedSession(db, "stranger-session", "stranger");
  const stranger = accountCookie("stranger", "stranger-session");

  for (const body of ["one", "two", "three", "four"]) await remark(body, stranger);
  const fifth = await call("POST", "/_review/threads", {
    cookie: stranger,
    body: { page: "/", selector: "h1", label: "h1", body: "five" },
  });
  expect(fifth.status).toBe(429);
});

test("everything a guest left stays readable once the project is made private", async () => {
  await remark("A phone number here");
  await setGeneralAccess(project, { generalAccess: "invited" });

  // The guest is shut out at once, and their widget is told its access went so it reloads
  // into whatever opening the address afresh would show…
  const shut = await call("GET", "/_review/state?page=%2F");
  expect(shut.status).toBe(401);
  expect(shut.json.code).toBe("access_lost");
  // …and their remark is exactly where it was, for the people who work on the project.
  const seen = await call("GET", "/_review/state?page=%2F", { cookie: ownerCookie });
  expect(firstMessage(nth(seen.json.threads, 0))).toMatchObject({ guest: true, body: "A phone number here" });
});

test("a reader past the project's ceiling gets no name, and is told why rather than to wait", async () => {
  // One nickname is all this project may issue, and the browser from beforeEach takes
  // it on its first state call.
  process.env.REVIEW_MAX_GUESTS_PER_PROJECT = "1";
  expect((await call("GET", "/_review/state?page=%2F")).status).toBe(200);

  const late = newGuest();
  const answer = await call("GET", "/_review/state?page=%2F", { cookie: late });
  // The page is still theirs to read. What they do not get is a name — and with no
  // name, no plate: "You are here as ⟨nothing⟩" is worse than saying nothing at all.
  expect(answer.status).toBe(200);
  expect(answer.json.viewer).toEqual({ name: "", guest: true, canResolve: false, canComment: true, mention: null });
  expect(pick(pick(answer.json.strings, "ui"), "asGuest")).toBeUndefined();

  // And a remark is refused with the reason it was: waiting does not help here, so
  // this must not read as the budget's "send it again in a moment".
  const refused = await call("POST", "/_review/threads", {
    cookie: late,
    body: { page: "/", selector: "h1", label: "h1", body: "A button here" },
  });
  expect(refused.status).toBe(409);
  expect(refused.json.code).toBe("guests_full");
});

test("a draft gone while its page is open refuses a write as closed, to its readers only", async () => {
  // A discarded draft, on its own address — which opens for members
  // only, so the reader with a cookie for it is the owner: they are
  // told it takes no more remarks; anyone else gets what an unknown address gets.
  const draft = await recordVersion(project.id, null, "", "owner", 1024);
  const draftScope = versionScope(draft.token);
  const owner = carried(issueSessionCookie(draftScope, "owner", "owner-session"));
  await deletePublication(draft.id);

  const label = versionAddressLabel(draft.token);
  const draftHost = `${label}.pages.example`;
  /** One review call on the gone draft's own address. */
  async function onDraft(method: "GET" | "POST", path: string, cookie: string, body?: unknown): Promise<Response> {
    const route = await import("@/app/api/preview/[address]/[...path]/route");
    const req = new Request(`https://${draftHost}${path}`, {
      method,
      headers: { host: draftHost, origin: `https://${draftHost}`, cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const segments = path.split("?")[0]?.replace(/^\//, "").split("/") ?? [];
    return route[method](req, { params: Promise.resolve({ address: label, path: segments }) });
  }

  const body = { page: "/", selector: "html > body > h1", label: "h1 · «Ceramics»", body: "x" };
  const closed = await onDraft("POST", "/_review/threads", owner, body);
  expect(closed.status).toBe(409);
  expect((await closed.json()).code).toBe("version_closed");
  // A guest cookie of the project's address means nothing here: another scope.
  expect((await onDraft("POST", "/_review/threads", guestCookie, body)).status).toBe(401);
  expect((await onDraft("POST", "/_review/threads", "", body)).status).toBe(401);
  // Reading is not a write: the reload shows the unknown address, as before.
  expect((await onDraft("GET", "/_review/state?page=%2F", owner)).status).toBe(401);
});
