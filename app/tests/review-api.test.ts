// What the widget can and cannot do on a version address: writing a
// remark, replying, closing it, editing and deleting — and the four refusals that
// stand around all of it.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import { versionAddressLabel } from "@/lib/projects/version-address";
import * as schema from "@/lib/db/schema";
import {
  createDraft,
  createProject,
  findActiveProjectBySlug,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import { issueSessionCookie, versionScope } from "@/lib/review/access";
import { listThreads, openThreadCount } from "@/lib/review/repo";

import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { makeEnvHelpers } from "./helpers/env";
import { recordVersion } from "./helpers/versions";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  REVIEW_COMMENT_MAX_LENGTH: "20",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta Ltd",
  COMPANY_CONTACT_EMAIL: "hello@example.com",
  COMPANY_ABUSE_EMAIL: "abuse@example.com",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "3",
  REVIEW_SESSION_TTL_SECONDS: "43200",
  REVIEW_GRANT_TTL_SECONDS: "60",
  REVIEW_HANDOFF_TTL_SECONDS: "15",
  REVIEW_HANDSHAKE_RETRY_SECONDS: "60",
  REVIEW_GUEST_TTL_SECONDS: "31536000",
  REVIEW_GUEST_WINDOW_SECONDS: "60",
  REVIEW_GUEST_MAX: "10",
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
let version: VersionRow;
// The project the current version belongs to, read back by addressed(); a test that
// swaps the version swaps this with it.
let slug: string;
let cookie: string;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "mate", "mate@example.com");
  await seedSession(db, "owner-session", "owner");
  const project = await createProject("owner", { name: "Cake", slug: "cake" });
  version = await recordVersion(project.id, null, "", "owner", 1024);
  // On the project address: only an actual version takes writes.
  await setActivePublication(project.id, version.id);
  slug = project.slug;
  const set = issueSessionCookie(versionScope(version.token), "owner", "owner-session");
  cookie = set.slice(0, set.indexOf(";"));
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

function ctx(path: string[]): { params: Promise<{ address: string; path: string[] }> } {
  return { params: Promise.resolve({ address: label(), path }) };
}

/** The address the version under test is served on: its own token. */
const label = (): string => versionAddressLabel(version.token);

const host = (): string => `${label()}.pages.example`;

/** A request the widget itself would make: same-origin, carrying the version cookie. */
function widgetRequest(method: string, path: string, body?: unknown): Request {
  return new Request(`https://${host()}${path}`, {
    method,
    headers: {
      host: host(),
      origin: `https://${host()}`,
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** The project of the version under test, as it stands now. */
async function addressed(): Promise<Project> {
  const project = await findActiveProjectBySlug(slug);
  if (!project) throw new Error("no project");
  return project;
}

/** Call one review endpoint through the route the browser actually reaches. */
async function call(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const route = await import("@/app/api/preview/[address]/[...path]/route");
  // The route gets its segments from the router, which never sees the query string.
  const segments = path.split("?")[0]?.replace(/^\//, "").split("/") ?? [];
  const req = widgetRequest(method, path, body);
  const res = await route[method](req, ctx(segments));
  const text = await res.text();
  return { status: res.status, json: text === "" ? {} : JSON.parse(text) };
}

/** The project's threads as they read on the version under test. */
async function stored(): ReturnType<typeof listThreads> {
  return listThreads(version.projectId, version.id);
}

/** Open a thread and hand back its id. */
async function openThread(body = "Too long"): Promise<string> {
  const answer = await call("POST", "/_review/threads", {
    page: "/",
    selector: "html > body > h1",
    label: "h1 · «Ceramics»",
    body,
  });
  expect(answer.status).toBe(200);
  const thread = answer.json.thread;
  if (typeof thread !== "object" || thread === null || !("id" in thread)) {
    throw new Error("no thread in the answer");
  }
  return String(thread.id);
}

describe("state", () => {
  test("the widget is handed its words, who it is, and the open count", async () => {
    await openThread();
    const answer = await call("GET", "/_review/state?page=%2F");
    expect(answer.status).toBe(200);
    expect(answer.json.openCount).toBe(1);
    // What the widget draws and nothing else: this surface shares an origin with the
    // site's own scripts, so neither an id nor the account's own name travels — whose
    // a message is comes back per message, decided on the server.
    expect(answer.json.viewer).toEqual({ name: "", guest: false, canResolve: true, canComment: true, mention: { agents: [] } });
    const strings = answer.json.strings;
    expect(typeof strings === "object" && strings !== null && "ui" in strings).toBe(true);
  });

  test("every thread of the project travels, each with the page its pin is on", async () => {
    await openThread();
    await call("POST", "/_review/threads", {
      page: "/pricing/",
      selector: "h2",
      label: "h2 · «Prices»",
      body: "Bigger",
    });

    const here = await call("GET", "/_review/state?page=%2Fpricing%2F");
    const threads = here.json.threads;
    if (!Array.isArray(threads)) throw new Error("no threads");
    // The list of all threads is drawn from this, so the other page's
    // thread comes too; the widget pins only those on the page it is on.
    expect(threads.map((t: Record<string, unknown>) => [t.page, t.placed])).toEqual([
      ["/", true],
      ["/pricing/", true],
    ]);
    expect(here.json.openCount).toBe(2);
    expect(here.json.actual).toBe(true);
  });
});

describe("writing", () => {
  test("a remark becomes a numbered thread on its element", async () => {
    const answer = await call("POST", "/_review/threads", {
      page: "/pricing/",
      selector: "html > body > main > h2",
      label: "h2 · «Prices»",
      body: "Bigger",
    });
    expect(answer.status).toBe(200);
    const [thread] = await stored();
    expect(thread?.number).toBe(1);
    expect(thread?.place?.page).toBe("/pricing/");
    expect(thread?.messages[0]?.body).toBe("Bigger");
  });

  test("a reply joins the thread it was written into", async () => {
    const id = await openThread();
    const answer = await call("POST", `/_review/threads/${id}/messages`, { body: "And smaller" });
    expect(answer.status).toBe(200);
    expect((await stored())[0]?.messages).toHaveLength(2);
  });

  test("an empty remark is refused, and so is one over the limit", async () => {
    const blank = await call("POST", "/_review/threads", {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "   ",
    });
    expect(blank.status).toBe(400);
    expect(blank.json.code).toBe("empty");

    const long = await call("POST", "/_review/threads", {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "x".repeat(21),
    });
    expect(long.status).toBe(400);
    expect(long.json.code).toBe("too_long");
    expect(await stored()).toHaveLength(0);
  });

  test("a NUL is dropped from the remark rather than taking it down", async () => {
    // Postgres text cannot hold one, so letting it through would answer 500 where the
    // owner had written a perfectly good remark around it.
    const answer = await call("POST", "/_review/threads", {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "a\u0000b",
    });
    expect(answer.status).toBe(200);
    expect((await stored())[0]?.messages[0]?.body).toBe("ab");
  });

  test("a full project says so instead of quietly dropping the remark", async () => {
    await openThread("one");
    await openThread("two");
    await openThread("three");
    const full = await call("POST", "/_review/threads", {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "four",
    });
    expect(full.status).toBe(409);
    expect(full.json.code).toBe("version_full");
  });
});

describe("closing", () => {
  test("a body that does not say resolved either way is refused", async () => {
    const id = await openThread();
    // Anything but a boolean would otherwise read as "reopen" and quietly undo a
    // thread the owner had closed.
    for (const body of [{}, { resolved: "true" }, { resolve: true }]) {
      const answer = await call("POST", `/_review/threads/${id}/resolve`, body);
      expect(answer.status).toBe(400);
      expect(answer.json.code).toBe("bad_request");
    }
  });

  test("resolving and reopening move the open count", async () => {
    const id = await openThread();
    const closed = await call("POST", `/_review/threads/${id}/resolve`, { resolved: true });
    expect(closed.json.openCount).toBe(0);
    expect(await openThreadCount(version.projectId)).toBe(0);

    const back = await call("POST", `/_review/threads/${id}/resolve`, { resolved: false });
    expect(back.json.openCount).toBe(1);
  });
});

describe("editing and deleting", () => {
  test("the author rewrites their own message", async () => {
    await openThread();
    const message = (await stored())[0]?.messages[0];
    const answer = await call("PATCH", `/_review/messages/${message?.id}`, { body: "Shorter" });
    expect(answer.status).toBe(200);
    expect((await stored())[0]?.messages[0]?.body).toBe("Shorter");
  });

  test("deleting the first message takes the thread with it", async () => {
    const id = await openThread();
    await call("POST", `/_review/threads/${id}/messages`, { body: "second" });
    const first = (await stored())[0]?.messages[0];
    const answer = await call("DELETE", `/_review/messages/${first?.id}`);
    expect(answer.json.threadDeleted).toBe(true);
    expect(await stored()).toHaveLength(0);
  });

  test("deleting a reply leaves the thread standing", async () => {
    const id = await openThread();
    await call("POST", `/_review/threads/${id}/messages`, { body: "second" });
    const reply = (await stored())[0]?.messages[1];
    const answer = await call("DELETE", `/_review/messages/${reply?.id}`);
    expect(answer.json.threadDeleted).toBe(false);
    expect((await stored())[0]?.messages).toHaveLength(1);
  });

  test("someone else's message cannot be edited or deleted", async () => {
    await openThread();
    const message = (await stored())[0]?.messages[0];
    // Called at the api layer with another member whose role may edit content: even
    // the strongest role short of authorship must not rewrite someone else's words.
    const { handleReviewRequest } = await import("@/lib/review/api");
    const edit = await handleReviewRequest(
      widgetRequest("PATCH", `/_review/messages/${message?.id}`, { body: "mine now" }),
      ["messages", String(message?.id)],
      version,
      { kind: "member", userId: "mate", role: "edit" },
      await addressed(),
    );
    expect(edit?.status).toBe(403);
    const remove = await handleReviewRequest(
      widgetRequest("DELETE", `/_review/messages/${message?.id}`),
      ["messages", String(message?.id)],
      version,
      { kind: "member", userId: "mate", role: "edit" },
      await addressed(),
    );
    expect(remove?.status).toBe(403);
    expect((await stored())[0]?.messages[0]?.body).toBe("Too long");
  });
});

describe("a draft", () => {
  test("is commented on exactly like a published version", async () => {
    const project = await createProject("owner", { name: "Draft", slug: "draft-site" });
    const draft = await createDraft(project.id, null, "", "owner");
    const previous = version;
    const previousSlug = slug;
    const previousCookie = cookie;
    version = draft;
    slug = project.slug;
    const set = issueSessionCookie(versionScope(draft.token), "owner", "owner-session");
    cookie = set.slice(0, set.indexOf(";"));

    const opened = await call("POST", "/_review/threads", {
      page: "/",
      selector: "h1",
      label: "h1 · «Draft»",
      body: "Say it before live",
    });
    const state = await call("GET", "/_review/state");
    version = previous;
    slug = previousSlug;
    cookie = previousCookie;

    expect(opened.status).toBe(200);
    expect(state.json.openCount).toBe(1);
    expect((await listThreads(draft.projectId, draft.id))[0]?.messages[0]?.body).toBe("Say it before live");
  });
});

describe("refusals", () => {
  test("a thread of another project does not answer", async () => {
    const id = await openThread();
    const project = await createProject("owner", { name: "Other", slug: "other" });
    const second = await recordVersion(project.id, null, "", "owner", 1024);
    await setActivePublication(project.id, second.id);
    const set = issueSessionCookie(versionScope(second.token), "owner", "owner-session");
    const savedCookie = cookie;
    cookie = set.slice(0, set.indexOf(";"));
    const original = version;
    const originalSlug = slug;
    version = second;
    slug = project.slug;
    const answer = await call("POST", `/_review/threads/${id}/messages`, { body: "sneak" });
    version = original;
    slug = originalSlug;
    cookie = savedCookie;
    expect(answer.status).toBe(404);
    expect(answer.json.code).toBe("unknown_thread");
  });

  test("an oversized body never reaches the parser, and still reads as too long", async () => {
    const answer = await call("POST", "/_review/threads", {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "x".repeat(20000),
    });
    expect(answer.status).toBe(400);
    // The ceiling that stopped it is a size one, but what the owner did is write too
    // much — saying "something went wrong" would hide the one thing they can act on.
    expect(answer.json.code).toBe("too_long");
  });

  test("a write from another origin says so, not that someone else wrote it", async () => {
    const route = await import("@/app/api/preview/[address]/[...path]/route");
    const req = new Request(`https://${host()}/_review/threads`, {
      method: "POST",
      headers: {
        host: host(),
        origin: "https://evil.example",
        cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({ page: "/", selector: "h1", label: "h1", body: "hi" }),
    });
    const res = await route.POST(req, ctx(["_review", "threads"]));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("bad_origin");
  });
});

describe("language", () => {
  test("nothing to go on reads as English", async () => {
    const answer = await call("GET", "/_review/state?page=%2F");
    expect(answer.json.strings).toMatchObject({ locale: "en" });
  });
});
