// The platform icon a hosted site inherits when it ships none of its own
// (lib/site/platform-icon): where it stands in, where a missing file stays a
// missing file, and how the two serving surfaces differ.
//
// One migrated pglite for the whole file, with a distinct project per test: the
// suite creates hundreds of them and each carries its own WebAssembly heap, so a
// file that opens one per test spends memory the run has other uses for.

import { readFileSync } from "node:fs";

import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";
import { issueSessionCookie, versionScope } from "@/lib/review/access";
import { PLATFORM_ICONS } from "@/lib/site/platform-icon-files";
import * as s3 from "@/lib/s3";

const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { makeEnvHelpers } from "./helpers/env";
import { versionAddressLabel } from "@/lib/projects/version-address";

import { recordVersion } from "./helpers/versions";

const ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  ANALYTICS_SALT: "test-analytics-salt-0123456789abcdef",
  ANALYTICS_TIMEZONE: "UTC",
  LOG_LEVEL: "error",
  // A version address opens only for its owner, so the icon case on
  // that surface needs the settings its gate reads.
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
  REVIEW_GUEST_MAX: "10",
  REVIEW_MAX_GUESTS_PER_PROJECT: "1000",
  PROJECT_PASSWORD_MAX_FAILURES: "10",
  PROJECT_PASSWORD_PAUSE_SECONDS: "900",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let savedEnv: Map<string, string | undefined>;

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Mock the served bucket as a fixed key→bytes map (stat/stream/exists). */
function mockBucket(objects: Record<string, Uint8Array>): void {
  mock.module("@/lib/s3", () => ({
    ...realS3,
    getS3Client: () => ({
      file: (key: string) => ({
        exists: () => Promise.resolve(key in objects),
        stat: () => {
          const data = objects[key];
          if (data === undefined) {
            return Promise.reject(
              Object.assign(new Error("The specified key does not exist."), { code: "NoSuchKey" }),
            );
          }
          return Promise.resolve({
            size: data.length,
            lastModified: new Date("2026-07-01T00:00:00Z"),
            etag: `"etag-${key}"`,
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

beforeAll(async () => {
  savedEnv = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "u1", "u1@example.com");
  await seedSession(db, "u1-session", "u1");
});

afterAll(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
  mock.module("@/lib/s3", () => realS3);
});

/**
 * A live site under its own slug, so tests never share one project. Open by link: the
 * icon is what is asked about here, not who is let in.
 */
async function liveSite(slug: string): Promise<void> {
  const proj = await createProject("u1", { name: slug, slug, generalAccess: "link" });
  const v = await recordVersion(proj.id, null, "", "u1", 1024);
  await setActivePublication(proj.id, v.id);
}

function siteReq(slug: string, file: string): Request {
  const host = `${slug}.pages.example`;
  return new Request(`http://app/api/site/${slug}/${file}`, { headers: { host } });
}

function siteCtx(slug: string, path: string[]): {
  params: Promise<{ project: string; path: string[] }>;
} {
  return { params: Promise.resolve({ project: slug, path }) };
}

test("a site that ships no favicon serves the platform's", async () => {
  await liveSite("noicon");
  mockBucket({ "noicon/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const res = await GET(siteReq("noicon", "favicon.ico"), siteCtx("noicon", ["favicon.ico"]));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/x-icon");
  expect(res.headers.get("cache-control")).toBe("public, max-age=300");
  const served = new Uint8Array(await res.arrayBuffer());
  expect(served).toEqual(new Uint8Array(readFileSync("app/favicon.ico")));
});

test("the site's own favicon wins over the platform's", async () => {
  await liveSite("ownicon");
  mockBucket({ "ownicon/current/favicon.ico": text("their-own-icon") });
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const res = await GET(siteReq("ownicon", "favicon.ico"), siteCtx("ownicon", ["favicon.ico"]));
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("their-own-icon");
  // From storage, so it carries the storage caching identity the fallback has not.
  expect(res.headers.get("etag")).toBe('"etag-ownicon/current/favicon.ico"');
});

test("every covered icon address answers with its own content type", async () => {
  await liveSite("alladdr");
  mockBucket({});
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const expected: Record<string, string> = {
    "favicon.ico": "image/x-icon",
    "favicon.svg": "image/svg+xml",
    "favicon.png": "image/png",
    "apple-touch-icon.png": "image/png",
    "apple-touch-icon-precomposed.png": "image/png",
  };
  for (const [file, type] of Object.entries(expected)) {
    const res = await GET(siteReq("alladdr", file), siteCtx("alladdr", [file]));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(type);
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
  }
});

test("every icon file the fallback names is readable from the app root", () => {
  // A new entry pointing at a file that is missing (or that next.config forgets
  // to trace into the standalone bundle) degrades to a plain 404 in production,
  // where nothing else would notice.
  for (const { file } of Object.values(PLATFORM_ICONS)) {
    expect(readFileSync(file.join("/")).byteLength).toBeGreaterThan(0);
  }
});

test("a missing file that is not an icon, and a nested icon path, stay 404", async () => {
  await liveSite("stays404");
  mockBucket({ "stays404/current/index.html": text("<h1>hi</h1>") });
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const asset = await GET(siteReq("stays404", "styles.css"), siteCtx("stays404", ["styles.css"]));
  expect(asset.status).toBe(404);
  // Only the root-level address is substituted: a site's own assets directory is
  // not a place a browser looks for an icon.
  const nested = await GET(
    siteReq("stays404", "assets/favicon.ico"),
    siteCtx("stays404", ["assets", "favicon.ico"]),
  );
  expect(nested.status).toBe(404);
});

test("an unpublished project's placeholder page carries the platform icon", async () => {
  // Open by link, so a visitor reaches the placeholder at all.
  await createProject("u1", { name: "unpublished", slug: "unpublished", generalAccess: "link" });
  mockBucket({});
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const icon = await GET(
    siteReq("unpublished", "favicon.ico"),
    siteCtx("unpublished", ["favicon.ico"]),
  );
  expect(icon.status).toBe(200);
  expect(icon.headers.get("content-type")).toBe("image/x-icon");
  // The page itself is still "no site here".
  const page = await GET(
    siteReq("unpublished", "index.html"),
    siteCtx("unpublished", ["index.html"]),
  );
  expect(page.status).toBe(404);
});

test("a version address serves the icon to its owner and nothing to anyone else", async () => {
  // Open by link on purpose: the role by link never reaches a version's address, so the
  // stranger below is turned away all the same.
  const proj = await createProject("u1", { name: "reviewed", slug: "reviewed", generalAccess: "link" });
  const version = await recordVersion(proj.id, null, "", "u1", 1024);
  mockBucket({});
  const { GET } = await import("../app/api/preview/[address]/[...path]/route");

  const address = versionAddressLabel(version.token);
  const host = `${address}.pages.example`;
  const ctx = { params: Promise.resolve({ address, path: ["favicon.ico"] }) };
  const ask = (cookie?: string): Promise<Response> =>
    GET(
      new Request(`https://${host}/favicon.ico`, {
        headers: { host, ...(cookie === undefined ? {} : { cookie }) },
      }),
      ctx,
    );

  // The owner as the gate sees them: signed in, carrying the version cookie minted
  // from their panel session.
  const set = issueSessionCookie(versionScope(version.token), "u1", "u1-session");
  const owner = await ask(set.slice(0, set.indexOf(";")));
  expect(owner.status).toBe(200);
  expect(owner.headers.get("content-type")).toBe("image/x-icon");
  expect(owner.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  // Everything on a version address answers per viewer, so the icon must not
  // inherit the live site's shared caching.
  expect(owner.headers.get("cache-control")).toBe("private, no-store");
  expect(owner.headers.get("vary")).toBe("Cookie");

  // And the fallback must not turn the address into a probe: with no cookie the
  // answer stays the shared "nothing here", which says nothing about the token.
  const stranger = await ask();
  expect(stranger.status).toBe(404);
});
