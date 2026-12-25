import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { connectDomain, markDomainActive } from "@/lib/domains/repo";
import {
  createProject,
  findActiveProjectBySlug,
  setActivePublication,
  softDeleteProject,
} from "@/lib/projects/repo";
import * as s3 from "@/lib/s3";

const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  ANALYTICS_SALT: "test-analytics-salt-0123456789abcdef",
  ANALYTICS_TIMEZONE: "UTC",
  LOG_LEVEL: "error",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

const MOCK_LAST_MODIFIED = new Date("2026-07-01T00:00:00Z");

/** The etag the mock bucket reports for a key (quoted, like real storage). */
function mockEtag(key: string): string {
  return `"etag-${key}"`;
}

/** Mock the served bucket as a fixed key→bytes map; file(key) exposes stat/stream. */
function mockBucket(objects: Record<string, Uint8Array>): void {
  mock.module("@/lib/s3", () => ({
    ...realS3,
    getS3Client: () => ({
      file: (key: string) => ({
        stat: () => {
          const data = objects[key];
          // Mirror Bun's S3 error for a missing key — the code drives the 404 path.
          if (data === undefined) {
            return Promise.reject(
              Object.assign(new Error("The specified key does not exist."), {
                code: "NoSuchKey",
              }),
            );
          }
          return Promise.resolve({
            size: data.length,
            lastModified: MOCK_LAST_MODIFIED,
            etag: mockEtag(key),
            type: "application/octet-stream",
          });
        },
        stream: () => objects[key],
        // Page documents are read whole so the mark can be spliced in.
        arrayBuffer: () => Promise.resolve((objects[key] ?? new Uint8Array()).buffer),
      }),
    }),
  }));
}

beforeEach(async () => {
  savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
  db = await makeTestDb();
  setTestDb(db);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  mock.module("@/lib/s3", () => realS3);
});

// Every project here opens by link without a password: these tests are about the
// domain and the files, and the access decision in front of them has its
// own tests in visibility-serving.test.ts.

/** Create cake-shop, publish a live version, and connect+activate example.com. */
async function liveSiteWithDomain(): Promise<void> {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop", generalAccess: "link" });
  const v = await recordVersion(proj.id, null, "", "u1", 1024);
  await setActivePublication(proj.id, v.id);
  await connectDomain("u1", "cake-shop", "example.com");
  await markDomainActive(proj.id);
}

function req(host: string): Request {
  return new Request("http://app/api/custom/index.html", { headers: { host } });
}

function ctx(path: string[]): { params: Promise<{ path: string[] }> } {
  return { params: Promise.resolve({ path }) };
}

test("serves the live site on an active custom domain (page doc, no-store)", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com"), ctx(["index.html"]));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(res.headers.get("cache-control")).toBe("no-store");
  // The page, with the product's mark after it.
  expect(await res.text()).toStartWith("<h1>hi</h1><birta-mark");
});

test("serves an asset with cache headers (bounded max-age + ETag, no no-store)", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/styles.css": text("body{}") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com"), ctx(["styles.css"]));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/css");
  expect(res.headers.get("cache-control")).toBe("public, max-age=300");
  expect(res.headers.get("etag")).toBe(mockEtag("cake-shop/current/styles.css"));
  expect(res.headers.get("last-modified")).toBe(MOCK_LAST_MODIFIED.toUTCString());
  expect(await res.text()).toBe("body{}");
});

test("revalidates an asset with 304 on a matching If-None-Match", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/styles.css": text("body{}") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const etag = mockEtag("cake-shop/current/styles.css");
  const conditional = new Request("http://app/api/custom/styles.css", {
    headers: { host: "example.com", "if-none-match": etag },
  });
  const res = await GET(conditional, ctx(["styles.css"]));
  expect(res.status).toBe(304);
  expect(res.headers.get("etag")).toBe(etag);
  expect(await res.text()).toBe("");
});

test("streams the asset in full on a stale If-None-Match", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/styles.css": text("body{}") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const conditional = new Request("http://app/api/custom/styles.css", {
    headers: { host: "example.com", "if-none-match": '"some-old-etag"' },
  });
  const res = await GET(conditional, ctx(["styles.css"]));
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("body{}");
});

test("page documents stay no-store even with If-None-Match (visits must be counted)", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const conditional = new Request("http://app/api/custom/index.html", {
    headers: { host: "example.com", "if-none-match": mockEtag("cake-shop/current/index.html") },
  });
  const res = await GET(conditional, ctx(["index.html"]));
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("etag")).toBeNull();
});

test("strips a port from the Host before resolving", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com:443"), ctx(["index.html"]));
  expect(res.status).toBe(200);
});

// Domains have no quota — every connected, active domain of an account
// serves its site, and the TLS gate allows a certificate for each of them.
test("every active domain of an account serves, and each gets a certificate", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const sites: Array<[string, string, string]> = [
    ["cake-shop", "example.com", "2026-01-01T00:00:00.000Z"],
    ["bakery", "second.example", "2026-02-01T00:00:00.000Z"],
  ];
  for (const [slug, domain, connectedAt] of sites) {
    const proj = await createProject("u1", { name: slug, slug, generalAccess: "link" });
    const v = await recordVersion(proj.id, null, "", "u1", 1024);
    await setActivePublication(proj.id, v.id);
    await connectDomain("u1", slug, domain);
    await markDomainActive(proj.id);
    // Connected a month apart: the order is the domains' own, and two rows written in
    // the same millisecond would leave the test to a random id.
    await db
      .update(schema.customDomain)
      .set({ createdAt: new Date(connectedAt) })
      .where(eq(schema.customDomain.domain, domain));
  }
  mockBucket({
    "cake-shop/current/index.html": text("<h1>one</h1>"),
    "bakery/current/index.html": text("<h1>two</h1>"),
  });
  const { GET } = await import("../app/api/custom/[...path]/route");
  const { GET: ask } = await import("../app/api/tls-check/route");
  const askFor = (domain: string): Request =>
    new Request(`http://app/api/tls-check?domain=${domain}`);

  expect((await GET(req("example.com"), ctx(["index.html"]))).status).toBe(200);
  expect((await GET(req("second.example"), ctx(["index.html"]))).status).toBe(200);
  expect((await ask(askFor("example.com"))).status).toBe(200);
  expect((await ask(askFor("second.example"))).status).toBe(200);
});

test("404 for an unknown domain", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("nobody.example"), ctx(["index.html"]));
  expect(res.status).toBe(404);
});

test("404 for a pending (unverified) domain — site must not open yet", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop", generalAccess: "link" });
  const v = await recordVersion(proj.id, null, "", "u1", 1024);
  await setActivePublication(proj.id, v.id);
  await connectDomain("u1", "cake-shop", "example.com"); // pending, not active
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com"), ctx(["index.html"]));
  expect(res.status).toBe(404);
});

test("404 when the project has no active publication", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop", generalAccess: "link" });
  await connectDomain("u1", "cake-shop", "example.com");
  await markDomainActive(proj.id); // active domain, but nothing published
  mockBucket({});
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com"), ctx(["index.html"]));
  expect(res.status).toBe(404);
});

test("404 after the project is soft-deleted", async () => {
  await liveSiteWithDomain();
  const doomed = await findActiveProjectBySlug("cake-shop");
  // Non-null: liveSiteWithDomain() just created it.
  await softDeleteProject(doomed!.id);
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com"), ctx(["index.html"]));
  expect(res.status).toBe(404);
});

test("404 on a path-traversal attempt", async () => {
  await liveSiteWithDomain();
  mockBucket({ "cake-shop/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/custom/[...path]/route");

  const res = await GET(req("example.com"), ctx(["..", "secret"]));
  expect(res.status).toBe(404);
});
