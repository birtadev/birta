// Threads on markdown document pages: the server works out which
// document and which block a new thread sits on from the stored source, and the agent
// reads the path while the block is there and the block's text as it was written.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { versionCommentsText } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import { createProject, setActivePublication, type Project, type VersionRow } from "@/lib/projects/repo";
import { versionAddressLabel } from "@/lib/projects/version-address";
import { issueSessionCookie, versionScope } from "@/lib/review/access";
import { reviewThread } from "@/lib/db/review-schema";
import { versionCommentThreads } from "@/lib/review/agent";
import { deleteThread } from "@/lib/review/writes";
import { versionPrefix } from "@/lib/s3";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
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
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

const SLUG = "docs";
const PLAN = ["# Plan", "", "1. First step", "", "   Details of the first step", "", "- tight"].join("\n");
const ITEM_PARAGRAPH = "[data-birta-doc] > ol:nth-of-type(1) > li:nth-of-type(1) > p:nth-of-type(2)";

/** A bucket whose every read fails, the way an unreachable store answers. */
class UnreachableBucket extends Map<string, Uint8Array> {
  /** Fail the read. */
  override get(_key: string): Uint8Array | undefined {
    throw new Error("storage unreachable");
  }
}

let db: TestDb;
let saved: Map<string, string | undefined>;
let store: MemStore;
let project: Project;
let version: VersionRow;
let cookie: string;

/** Lay a served file of the version under test. */
function put(path: string, body: string): void {
  const bucket = store.buckets.get("sites") ?? new Map<string, Uint8Array>();
  store.buckets.set("sites", bucket);
  bucket.set(`${versionPrefix(SLUG, version.token)}${path}`, new TextEncoder().encode(body));
}

/** Open a thread through the route the widget reaches. */
async function openThread(page: string, selector: string): Promise<void> {
  const address = versionAddressLabel(version.token);
  const host = `${address}.pages.example`;
  const req = new Request(`https://${host}/_review/threads`, {
    method: "POST",
    headers: { host, origin: `https://${host}`, cookie, "content-type": "application/json" },
    body: JSON.stringify({ page, selector, label: "p · «x»", body: "Say more" }),
  });
  const { POST } = await import("@/app/api/preview/[address]/[...path]/route");
  const res = await POST(req, {
    params: Promise.resolve({ address, path: ["_review", "threads"] }),
  });
  expect(res.status).toBe(200);
}

/** Start from a fresh version, optionally inside a build folder. */
async function freshVersion(siteRoot: string): Promise<void> {
  project = await createProject("owner", { name: `P ${siteRoot}`, slug: SLUG });
  version = await recordVersion(project.id, null, siteRoot, "owner", 1024);
  // Live, so the version still takes remarks.
  await setActivePublication(project.id, version.id);
  const set = issueSessionCookie(versionScope(version.token), "owner", "owner-session");
  cookie = set.slice(0, set.indexOf(";"));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  await seedUser(db, "owner", "owner@example.com");
  await seedSession(db, "owner-session", "owner");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreS3();
  restoreEnv(saved);
});

describe("a thread on a document block", () => {
  test("gives the agent the document path and the block as written", async () => {
    await freshVersion("");
    put("notes/plan.md", PLAN);
    await openThread("/notes/plan.md", ITEM_PARAGRAPH);
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document).toEqual({ path: "notes/plan.md", block: "Details of the first step" });

    const text = versionCommentsText("version 1", thread === undefined ? [] : [thread]);
    expect(text).toContain("  document: notes/plan.md");
    expect(text).toContain("    | Details of the first step");
  });

  test("on the start page reached by the folder address, the document is index.md", async () => {
    await freshVersion("");
    put("index.md", "# Home\n\nWelcome aboard\n");
    await openThread("/", "[data-birta-doc] > p:nth-of-type(1)");
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document).toEqual({ path: "index.md", block: "Welcome aboard" });
  });

  test("a storage failure while locating the block still opens the thread, without a document", async () => {
    await freshVersion("");
    put("notes/plan.md", PLAN);
    const sites = store.buckets.get("sites") ?? new Map<string, Uint8Array>();
    store.buckets.set("sites", new UnreachableBucket());
    try {
      await openThread("/notes/plan.md", ITEM_PARAGRAPH);
    } finally {
      store.buckets.set("sites", sites);
    }
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document).toBeUndefined();
  });

  test("the path is the one the file tools take, build folder included", async () => {
    await freshVersion("dist");
    put("guide.md", "Intro text\n");
    await openThread("/guide.md", "[data-birta-doc] > p:nth-of-type(1)");
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document?.path).toBe("dist/guide.md");
  });

  test("an edited block keeps the path; its text stays as it was when the thread was opened", async () => {
    await freshVersion("");
    put("notes/plan.md", PLAN);
    await openThread("/notes/plan.md", ITEM_PARAGRAPH);
    put("notes/plan.md", PLAN.replace("Details of the first step", "Clearer details"));
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document).toEqual({ path: "notes/plan.md", block: "Details of the first step" });
  });

  test("a deleted block leaves the thread with no path on this version", async () => {
    await freshVersion("");
    put("notes/plan.md", PLAN);
    await openThread("/notes/plan.md", ITEM_PARAGRAPH);
    put("notes/plan.md", PLAN.replace("\n\n   Details of the first step", ""));
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document).toEqual({ path: null, block: "Details of the first step" });
    const text = versionCommentsText("version 1", thread === undefined ? [] : [thread]);
    expect(text).toContain("no longer on this version");
  });

  test("a deleted thread keeps no copy of the block it quoted", async () => {
    await freshVersion("");
    put("notes/plan.md", PLAN);
    await openThread("/notes/plan.md", ITEM_PARAGRAPH);
    const [row] = await db.select().from(reviewThread);
    if (row === undefined) throw new Error("thread not stored");
    expect(row.docBlock).toBe("Details of the first step");
    // A thread is deleted whole: nothing of it, the quoted block
    // included, stays behind.
    await deleteThread(project.id, row.id);
    expect(await db.select().from(reviewThread)).toEqual([]);
  });

  test("a thread on an ordinary HTML page carries no document", async () => {
    await freshVersion("");
    put("index.html", "<html><body><h1>Hi</h1></body></html>");
    await openThread("/", "html > body > h1");
    const [thread] = await versionCommentThreads(project, version);
    expect(thread?.document).toBeUndefined();
  });

  test("an address that resolves to no block is still a thread, without a document", async () => {
    await freshVersion("");
    put("notes/plan.md", PLAN);
    await openThread("/notes/plan.md", "[data-birta-doc] > p:nth-of-type(7)");
    const threads = await versionCommentThreads(project, version);
    expect(threads.length).toBe(1);
    expect(threads[0]?.document).toBeUndefined();
  });
});
