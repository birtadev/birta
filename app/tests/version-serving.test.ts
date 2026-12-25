// Serving one stored version on its own address: the host
// guard, the files, the widget spliced into a page, and every way an address answers
// nothing.
// The history the panel and the agent read lives in versions.test.ts.

import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  setActivePublication,
  softDeleteProject,
  type VersionRow,
} from "@/lib/projects/repo";
import { encodeVersionTail, versionAddressLabel } from "@/lib/projects/version-address";
import { issueSessionCookie, versionScope } from "@/lib/review/access";
import * as s3 from "@/lib/s3";

// Snapshot the real exports at file-eval time: mock.module is global to the
// whole run, and spreading the live namespace in afterEach would re-register
// whatever mock happens to be active instead of restoring the real module.
const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Routes run against an in-memory pglite DB (real repo); session/local auth and
// storage are mocked. SITE_BASE_DOMAIN feeds the preview/site address builders.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
  // A version address is behind the owner's sign-in now, so serving one
  // needs the cookie the panel gate hands out — and the words its widget carries.
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  BETTER_AUTH_URL: "https://instance.example",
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
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

beforeEach(async () => {
  savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "u1", "u1@example.com");
  await seedSession(db, "u1-session", "u1");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  mock.module("@/lib/auth", () => ({}));
  mock.module("@/lib/s3", () => realS3);
});

/** Record `count` versions on a project, returning them oldest first. */
async function publishVersions(projectId: string, count: number): Promise<VersionRow[]> {
  const rows: VersionRow[] = [];
  for (let i = 0; i < count; i++) {
    const row = await recordVersion(projectId, null, "", "u1", 1024);
    await setActivePublication(projectId, row.id);
    rows.push(row);
  }
  return rows;
}

// --- GET /api/preview/[address]/[...path] -----------------------------------------

describe("GET /api/preview/[address]/[...path]", () => {
  /**
   * Mock the sites bucket as a fixed key→body map. `sizes` overrides what the HEAD
   * reports for a key, so a test can exercise the "too big to hold in memory" branch
   * without actually holding megabytes.
   */
  function mockFiles(files: Record<string, string>, sizes: Record<string, number> = {}): void {
    mock.module("@/lib/s3", () => ({
      ...realS3,
      getS3Client: () => ({
        file: (key: string) => ({
          // stat(), not exists() + size: the real client does not fetch `size`, so a
          // stub that offers one would let a broken read pass here and fail in prod.
          stat: () =>
            key in files
              ? Promise.resolve({
                  size: sizes[key] ?? (files[key] ?? "").length,
                  etag: `"${key}"`,
                  lastModified: new Date("2026-08-18T00:00:00Z"),
                })
              : Promise.reject(Object.assign(new Error("not found"), { code: "NoSuchKey" })),
          stream: () => new Response(files[key]).body,
          arrayBuffer: () => Promise.resolve(new TextEncoder().encode(files[key] ?? "").buffer),
        }),
      }),
    }));
  }

  /**
   * A request as the edge proxies it: the preview host is preserved in Host. Signed
   * in by default, since that is now the only way a version address answers at all;
   * the access rules themselves are covered in review-access.test.ts.
   */
  function previewRequest(
    v: { version: number; token: string },
    file: string,
    opts: { host?: string; owner?: string | null; ifNoneMatch?: string; address?: string } = {},
  ): Request {
    const { host, owner = "u1", ifNoneMatch, address = addressOf(v) } = opts;
    const headers: Record<string, string> = { host: host ?? `${address}.pages.example` };
    if (ifNoneMatch !== undefined) headers["if-none-match"] = ifNoneMatch;
    if (owner !== null) {
      // Scoped to the version: a cookie of the project's address opens no version.
      const set = issueSessionCookie(versionScope(v.token), owner, `${owner}-session`);
      headers.cookie = set.slice(0, set.indexOf(";"));
    }
    return new Request(`http://app/api/preview/${address}/${file}`, { headers });
  }

  test("an ordinary page really does come back carrying the widget", async () => {
    // The regression this guards: reading the size off the file object instead of a
    // HEAD yields NaN, every comparison against it is false, and the whole review
    // surface silently disappears from every page while the tests stay green.
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<html><body>hi</body></html>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(previewRequest(v, "index.html"), ctxPath(addressOf(v), ["index.html"]));
    expect(await res.text()).toMatch(/<script src="\/_review\/widget.js" data-birta-page="[\w-]{43}" defer><\/script>/);
  });

  test("streams a stored version's file with content type and noindex", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<h1>old</h1>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(previewRequest(v, "index.html"), ctxPath(addressOf(v), ["index.html"]));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // The page is the version's own, with the review widget appended.
    const body = await res.text();
    expect(body.startsWith("<h1>old</h1>")).toBe(true);
    expect(body).toContain('src="/_review/widget.js"');
  });

  test("a page is confirmed against the panel session, however the request describes itself", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<html><body>hi</body></html>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    // Sec-Fetch-Mode is the caller's own word. Deciding from it whether to confirm the
    // session would let anything that simply omitted it read the version's pages on
    // the cookie's signature alone, for the cookie's whole life.
    const schema = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.session).where(eq(schema.session.id, "u1-session"));

    const res = await GET(previewRequest(v, "index.html"), ctxPath(addressOf(v), ["index.html"]));
    expect(res.status).toBe(404);
  });

  test("a version address answers nothing without the owner's sign-in", async () => {
    // Open by link on purpose: the role by link opens the project's address, never a
    // version's.
    const p = await createProject("u1", { name: "shop", slug: "shop", generalAccess: "link" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<h1>old</h1>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(
      previewRequest(v, "index.html", { owner: null }),
      ctxPath(addressOf(v), ["index.html"]),
    );
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("<h1>old</h1>");
  });

  test("a page too large to hold in memory is streamed as it is", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    // Publishing allows a file far larger than any page a person reads; injecting one
    // would mean holding it whole, per request, for nothing. The decision is made on
    // what the HEAD reports, so the test says the size rather than allocating it.
    mockFiles(
      { [`shop/versions/${v.token}/index.html`]: "<html><body>hi</body></html>" },
      { [`shop/versions/${v.token}/index.html`]: 3 * 1024 * 1024 },
    );
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(previewRequest(v, "index.html"), ctxPath(addressOf(v), ["index.html"]));
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("/_review/widget.js");
  });

  test("HEAD on a page answers with its headers and none of the work", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<html><body>hi</body></html>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    // Next answers HEAD through the GET export and discards the body, so buffering the
    // page and splicing the widget into it would be work for nothing.
    const req = previewRequest(v, "index.html");
    const res = await GET(new Request(req, { method: "HEAD" }), ctxPath(addressOf(v), ["index.html"]));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe("");
  });

  test("an asset is streamed as it is, without the widget", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/app.css`]: "body{}" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(previewRequest(v, "app.css"), ctxPath(addressOf(v), ["app.css"]));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(await res.text()).toBe("body{}");

    // Held in the owner's own browser, but still checkable: a draft keeps its address
    // while the agent rewrites its files, so a stylesheet nobody can revalidate would
    // be reviewed stale.
    const etag = res.headers.get("etag");
    expect(etag).not.toBeNull();
    const again = await GET(
      previewRequest(v, "app.css", { ifNoneMatch: etag ?? "" }),
      ctxPath(addressOf(v), ["app.css"]),
    );
    expect(again.status).toBe(304);
  });

  test("refuses to serve a preview on a non-preview host (app origin = admin XSS)", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<script>evil()</script>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(
      previewRequest(v, "index.html", { host: "localhost:3000" }),
      ctxPath(addressOf(v), ["index.html"]),
    );
    expect(res.status).toBe(404);
  });

  test("answers 404 for an unknown address, a deleted project, and a missing file", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "x" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const nobody = { version: 7, token: randomUUID() };
    const unknown = await GET(
      previewRequest(nobody, "index.html"),
      ctxPath(addressOf(nobody), ["index.html"]),
    );
    expect(unknown.status).toBe(404);

    const missing = await GET(previewRequest(v, "nope.css"), ctxPath(addressOf(v), ["nope.css"]));
    expect(missing.status).toBe(404);

    await softDeleteProject(p.id);
    const deleted = await GET(previewRequest(v, "index.html"), ctxPath(addressOf(v), ["index.html"]));
    expect(deleted.status).toBe(404);
    expect(deleted.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  test("an address of the old readable shape answers as nothing does", async () => {
    // A `<project>-v<number>--<tail>` link handed out before the change
    // answers "nothing here", with no redirect and nothing that tells it from an
    // address that never named a version — even though its tail still encodes one.
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<h1>secret</h1>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const nobody = addressOf({ version: 7, token: randomUUID() });
    const baseline = await GET(
      previewRequest(v, "index.html", { address: nobody }),
      ctxPath(nobody, ["index.html"]),
    );
    expect(baseline.status).toBe(404);

    const legacy = `shop-v${v.version}--${encodeVersionTail(v.token)}`;
    const res = await GET(
      previewRequest(v, "index.html", { address: legacy }),
      ctxPath(legacy, ["index.html"]),
    );
    expect(res.status).toBe(baseline.status);
    expect(await res.text()).toBe(await baseline.clone().text());
  });

  test("the version opens on its own identifier, whatever its letter case", async () => {
    // The address is the version's identifier alone. A hostname is
    // case-insensitive, so a link typed in capitals names the same version.
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({ [`shop/versions/${v.token}/index.html`]: "<h1>here</h1>" });
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const upper = v.token.toUpperCase();
    const res = await GET(
      previewRequest(v, "index.html", { address: upper }),
      ctxPath(upper, ["index.html"]),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>here</h1>");
  });

  test("refuses dot segments instead of letting them reach storage", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockFiles({});
    const { GET } = await import("../app/api/preview/[address]/[...path]/route");

    const res = await GET(
      previewRequest(v, "../current/index.html"),
      ctxPath(addressOf(v), ["..", "current", "index.html"]),
    );
    expect(res.status).toBe(404);

    // An encoded slash decodes inside a single segment ("..%2Fcurrent%2F...").
    const embedded = await GET(
      previewRequest(v, "..%2Fcurrent%2Findex.html"),
      ctxPath(addressOf(v), ["../current/index.html"]),
    );
    expect(embedded.status).toBe(404);
  });

  /** The label a version of these tests is served on: its token alone. */
  function addressOf(v: { version: number; token: string }): string {
    return versionAddressLabel(v.token);
  }

  function ctxPath(
    address: string,
    path: string[],
  ): { params: Promise<{ address: string; path: string[] }> } {
    return { params: Promise.resolve({ address, path }) };
  }
});
