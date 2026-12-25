// The "made with Birta" mark on a live site. It rides on the page as it is
// served, not in the stored files, so the owner switches it off (any owner
// may) with nothing republished.
//
// Served through the real core (lib/site/serve) against an in-memory bucket, because
// the questions worth asking are all about the response: which requests carry the
// mark, which are left byte for byte alone, and what happens to a page too big to
// hold in memory.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { MAX_INJECTED_BYTES } from "@/lib/html-inject";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";
import { currentPrefix } from "@/lib/s3";
import { serveProjectFile, type ServableProject, type ServeOptions } from "@/lib/site/serve";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const OWNER = "owner";
const SLUG = "cake-shop";
const PAGE = "<!doctype html><html><body><h1>Cakes</h1></body></html>";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://app.birta.test",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta OÜ",
  COMPANY_CONTACT_EMAIL: "hi@birta.test",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let store: MemStore;
let project: ServableProject;

/** Put a file where the live site is served from. */
function put(path: string, body: string | Uint8Array): void {
  const bucket = store.buckets.get("sites") ?? new Map<string, Uint8Array>();
  store.buckets.set("sites", bucket);
  bucket.set(
    `${currentPrefix(SLUG)}${path}`,
    typeof body === "string" ? new TextEncoder().encode(body) : body,
  );
}

// A visitor on a project open by link without a password: the mark is
// the same whoever is let in, so the access decision in front stays out of this file.
const OPEN: ServeOptions = { widget: false, open: true, indexable: true, confirmPage: async () => true };

/** A visitor's request for one file of the live site. */
async function get(path: string, method = "GET"): Promise<Response> {
  return serveProjectFile(
    new Request(`https://${SLUG}.pages.example/${path}`, { method }),
    project,
    path.split("/"),
    OPEN,
  );
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  await seedUser(db, OWNER, "owner@example.com");
  const created = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
  const version = await recordVersion(created.id, null, "", OWNER, 1024);
  await setActivePublication(created.id, version.id);
  project = { ...created, activePublicationId: version.id };
  put("index.html", PAGE);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreS3();
  restoreEnv(saved);
});

test("a page carries the mark by default, just before the body closes", async () => {
  const body = await (await get("index.html")).text();
  expect(body).toContain("Made with Birta");
  expect(body).toContain('href="https://birta.dev"');
  // Behind a closed declarative shadow root, its host pinned inline: no site rule reaches it.
  expect(body).toMatch(/<birta-mark style="all:initial!important[^"]*"><template shadowrootmode="closed">/);
  // Spliced in, not appended after the document: the site's own markup is intact.
  expect(body.indexOf("Made with Birta")).toBeLessThan(body.indexOf("</body>"));
  expect(body).toContain("<h1>Cakes</h1>");
});

// It is branding, not a footnote: our mark on a filled pill, and a click goes to our
// own site.
test("the branding carries the mark, the brand fill and the way to our site", async () => {
  const body = await (await get("index.html")).text();
  const tag = body.slice(body.indexOf("<a href"), body.indexOf("</a>"));
  expect(tag).toContain('href="https://birta.dev"');
  expect(tag).toContain('target="_blank"');
  // Our own mark, drawn inline from the shared geometry — no image to fetch.
  expect(tag).toContain("<svg");
  expect(tag).toContain("viewBox=\"0 0 48 48\"");
  // Filled and light-on-dark, so it reads on a white page and on a black one.
  expect(tag).toMatch(/background:#[0-9a-f]{6}/);
  expect(tag).toContain("color:#ffffff");
});

test("the mark is a plain link — no script, no stylesheet, nothing fetched", async () => {
  const body = await (await get("index.html")).text();
  const injected = body.slice(body.indexOf("<a href"));
  expect(injected).not.toContain("<script");
  expect(injected).not.toContain("<style");
  expect(injected).not.toContain("<link");
  expect(injected).toContain('rel="noopener noreferrer"');
});

test("an owner who switched the mark off is served the page untouched", async () => {
  project = { ...project, hideBadge: true };
  expect(await (await get("index.html")).text()).toBe(PAGE);
});

test("an owner who keeps the mark on still shows it", async () => {
  expect(await (await get("index.html")).text()).toContain("Made with Birta");
});

test("an asset is never touched — bytes in, bytes out", async () => {
  put("app.js", "console.log('hi')");
  const res = await get("app.js");
  expect(await res.text()).toBe("console.log('hi')");
  // Assets keep their caching identity; only page documents are read whole.
  expect(res.headers.get("ETag")).not.toBeNull();
});

test("a page with no closing body tag still gets the mark, at its end", async () => {
  put("bare.html", "<h1>Bare</h1>");
  const body = await (await get("bare.html")).text();
  expect(body.startsWith("<h1>Bare</h1>")).toBe(true);
  expect(body).toContain("Made with Birta");
});

// A document past the cap is not a page anybody reads, and holding it in memory per
// request is the expensive half of the request.
test("a page too big to hold in memory is streamed without the mark", async () => {
  const huge = `<html><body>${"x".repeat(MAX_INJECTED_BYTES)}</body></html>`;
  put("huge.html", huge);
  expect(await (await get("huge.html")).text()).toBe(huge);
});

test("a HEAD request does no work for a body that is discarded", async () => {
  const res = await get("index.html", "HEAD");
  expect(res.headers.get("Cache-Control")).toBe("no-store");
});

// Our mark not appearing is a fault of ours to notice in the log; a visitor's page
// going down for it would be the owner paying for our problem.
test("a page still serves when the mark cannot be built", async () => {
  // An empty name is refused by the settings, so the mark has nothing to say.
  process.env.COMPANY_PRODUCT_NAME = "";
  expect(await (await get("index.html")).text()).toBe(PAGE);
});
