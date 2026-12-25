// Markdown documents served as pages: on the project address and a
// custom domain (both through lib/site/serve), and on a version address with the
// review widget. Real cores against an in-memory bucket.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { visitDaily } from "@/lib/db/schema";
import { createProject, setActivePublication, type VersionRow } from "@/lib/projects/repo";
import { versionAddressLabel } from "@/lib/projects/version-address";
import { issueSessionCookie, versionScope } from "@/lib/review/access";
import { currentPrefix, versionPrefix } from "@/lib/s3";
import { serveProjectFile, type ServableProject, type ServeOptions } from "@/lib/site/serve";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const OWNER = "owner";
const SLUG = "notes";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://app.birta.test",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta OÜ",
  COMPANY_CONTACT_EMAIL: "hi@birta.test",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
  LOG_LEVEL: "error",
  REVIEW_COMMENT_MAX_LENGTH: "2000",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "1000",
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
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let store: MemStore;
let project: ServableProject;
let version: VersionRow;

/** Put a file into both the live copy and the version's own copy. */
function put(path: string, body: string): void {
  const bucket = store.buckets.get("sites") ?? new Map<string, Uint8Array>();
  store.buckets.set("sites", bucket);
  const bytes = new TextEncoder().encode(body);
  bucket.set(`${currentPrefix(SLUG)}${path}`, bytes);
  bucket.set(`${versionPrefix(SLUG, version.token)}${path}`, bytes);
}

// How a project open by link without a password serves a visitor: the
// access decision in front is not what these tests are about.
const OPEN: ServeOptions = { widget: false, open: true, indexable: true, confirmPage: async () => true };

/** A visitor's request for one file of the live site, as the edge rewrites it. */
async function live(path: string, method = "GET"): Promise<Response> {
  return serveProjectFile(
    new Request(`https://${SLUG}.pages.example/${path}`, {
      method,
      headers: { "user-agent": "Mozilla/5.0 test" },
    }),
    project,
    path.split("/"),
    OPEN,
  );
}

/** The owner opening one file on the version's own address. */
async function onVersion(path: string): Promise<Response> {
  const address = versionAddressLabel(version.token);
  const set = issueSessionCookie(versionScope(version.token), OWNER, `${OWNER}-session`);
  const req = new Request(`http://app/api/preview/${address}/${path}`, {
    headers: { host: `${address}.pages.example`, cookie: set.slice(0, set.indexOf(";")) },
  });
  const { GET } = await import("../app/api/preview/[address]/[...path]/route");
  return GET(req, { params: Promise.resolve({ address, path: path.split("/") }) });
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  await seedUser(db, OWNER, "owner@example.com");
  await seedSession(db, `${OWNER}-session`, OWNER);
  const created = await createProject(OWNER, { name: "Notes", slug: SLUG });
  version = await recordVersion(created.id, null, "", OWNER, 1024);
  await setActivePublication(created.id, version.id);
  project = { ...created, activePublicationId: version.id };
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreS3();
  restoreEnv(saved);
});

describe("live site", () => {
  test("a markdown document opens as a page, counted as a visit and carrying the mark", async () => {
    put("index.md", "# Home\n\nSee [plan](plan.md).\n");
    const res = await live("index.md");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.text();
    expect(body).toContain('<h1 data-birta-block="" id="home">Home</h1>');
    expect(body).toContain('<a href="plan.md">plan</a>');
    expect(body).toContain("Made with Birta");
    // The count is fire-and-forget; give it a turn to land.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await db.select().from(visitDaily)).length).toBe(1);
  });

  test("a folder address opens index.md when there is no index.html", async () => {
    put("index.md", "# Home\n");
    put("docs/index.md", "# Docs\n");
    expect(await (await live("index.html")).text()).toContain("<title>Home</title>");
    expect(await (await live("docs/index.html")).text()).toContain("<title>Docs</title>");
  });

  test("a folder asked for without its slash redirects to the folder, keeping the query", async () => {
    put("app/settings/index.html", "<html><body>Settings</body></html>");
    put("docs/index.md", "# Docs\n");
    const res = await serveProjectFile(
      new Request(`https://${SLUG}.pages.example/app/settings?tab=2`),
      project,
      ["app", "settings"],
      OPEN,
    );
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("settings/?tab=2");
    expect((await live("docs")).headers.get("location")).toBe("docs/");
    expect((await live("app/nothing")).status).toBe(404);
  });

  test("with both in a folder, index.html is the page and index.md opens at its own address", async () => {
    put("index.html", "<html><body><h1>HTML home</h1></body></html>");
    put("index.md", "# MD home\n");
    expect(await (await live("index.html")).text()).toContain("HTML home");
    expect(await (await live("index.md")).text()).toContain("<title>MD home</title>");
  });

  test("the extension's case does not matter", async () => {
    put("NOTES.MD", "# Upper\n");
    expect(await (await live("NOTES.MD")).text()).toContain("<title>Upper</title>");
  });

  test("the source is never handed out: every address of a document is its page", async () => {
    put("index.md", "---\nsecret: yes\n---\n# Home\n");
    const body = await (await live("index.md")).text();
    expect(body).not.toContain("secret: yes");
  });

  test("a missing document answers like any missing path", async () => {
    put("index.md", "# Home\n");
    expect((await live("gone.md")).status).toBe(404);
  });

  test("an owner with the mark off is served the document page without it", async () => {
    project = { ...project, hideBadge: true };
    put("index.md", "# Home\n");
    expect(await (await live("index.md")).text()).not.toContain("Made with Birta");
  });

  test("HEAD answers the page's headers without a body", async () => {
    put("index.md", "# Home\n");
    const res = await live("index.md", "HEAD");
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe("");
  });

  test("existing HTML pages and assets are served as before", async () => {
    put("index.html", "<html><body>plain</body></html>");
    put("style.css", "body{}");
    expect(await (await live("index.html")).text()).toContain("plain");
    expect((await live("style.css")).headers.get("content-type")).toBe("text/css; charset=utf-8");
  });
});

describe("version address", () => {
  test("a document page carries the review widget", async () => {
    put("notes/plan.md", "# Plan\n\n- step\n");
    const res = await onVersion("notes/plan.md");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = await res.text();
    expect(body).toContain("<article data-birta-doc>");
    expect(body).toMatch(/<script src="\/_review\/widget.js" data-birta-page="[\w-]{43}" defer><\/script>/);
  });

  test("the version's folder address opens index.md", async () => {
    put("index.md", "# Start\n");
    expect(await (await onVersion("index.html")).text()).toContain("<title>Start</title>");
  });

  test("the version's folder asked for without its slash redirects to the folder", async () => {
    put("app/settings/index.html", "<html><body>Settings</body></html>");
    const res = await onVersion("app/settings");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("settings/");
  });

  test("a folder's start document tells the widget it is the folder's page, at either address", async () => {
    put("index.md", "# Start\n");
    put("docs/index.md", "# Docs\n");
    expect(await (await onVersion("index.html")).text()).toContain('<article data-birta-doc data-birta-page="/">');
    expect(await (await onVersion("index.md")).text()).toContain('<article data-birta-doc data-birta-page="/">');
    expect(await (await onVersion("docs/index.md")).text()).toContain('data-birta-page="/docs/"');
  });

  test("next to an index.html, index.md is a page of its own and names no other", async () => {
    put("index.html", "<html><body>home</body></html>");
    put("index.md", "# Doc\n");
    put("notes.md", "# Notes\n");
    expect(await (await onVersion("index.md")).text()).toContain("<article data-birta-doc>");
    expect(await (await onVersion("notes.md")).text()).toContain("<article data-birta-doc>");
  });

  test("a missing document answers as nothing here", async () => {
    put("index.md", "# Start\n");
    expect((await onVersion("nope.md")).status).toBe(404);
  });
});
