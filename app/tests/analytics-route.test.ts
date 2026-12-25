import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { dayKey, shiftDay } from "@/lib/analytics/visitor";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";
import * as s3 from "@/lib/s3";

// Snapshot at eval time so the afterEach restore re-registers the real module,
// not the active mock (same pattern as projects-route.test.ts).
const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

/** Stub the admin session (resolveOwnerId) for the read API. */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(userId ? { user: { id: userId, email: "u@x.com" } } : null),
      },
    }),
  }));
}

/** Stub S3 so the serve route streams a stub body without real storage. */
function mockS3File(exists: boolean): void {
  mock.module("@/lib/s3", () => ({
    ...realS3,
    getS3Client: () => ({
      file: () => ({
        stat: () =>
          exists
            ? Promise.resolve({
                size: 2,
                lastModified: new Date("2026-07-01T00:00:00Z"),
                etag: '"stub"',
                type: "text/html",
              })
            : // Mirror Bun's S3 error for a missing key — the code drives the 404 path.
              Promise.reject(
                Object.assign(new Error("The specified key does not exist."), {
                  code: "NoSuchKey",
                }),
              ),
        stream: () => "ok",
        // Page documents are read whole so the mark can be spliced in.
        arrayBuffer: () => Promise.resolve(new TextEncoder().encode("ok").buffer),
      }),
    }),
  }));
}

/**
 * A project with an active publication — what "published" means to the serve route —
 * open by link, so an anonymous visitor reaches the page that is counted.
 */
async function publishProject(userId: string, name: string): Promise<string> {
  const proj = await createProject(userId, { name: name, slug: name, generalAccess: "link" });
  const version = await recordVersion(proj.id, null, "", userId, 1024);
  await setActivePublication(proj.id, version.id);
  return proj.id;
}

async function visitCount(projectId: string): Promise<number> {
  const rows = await db
    .select()
    .from(schema.visitDaily)
    .where(eq(schema.visitDaily.projectId, projectId));
  return rows.length;
}

/** The record is fire-and-forget; wait for it to land (or stop at the cap). */
async function waitForVisits(projectId: string, expected: number): Promise<number> {
  for (let i = 0; i < 50; i++) {
    if ((await visitCount(projectId)) >= expected) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  return visitCount(projectId);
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
  mock.module("@/lib/auth", () => ({}));
  mock.module("@/lib/s3", () => realS3);
});

// --- serve + count: GET /api/site/[project]/[...path] ------------------------

function siteRequest(host: string, ip: string, userAgent: string): Request {
  return new Request(`http://${host}/api/site/demo/index.html`, {
    headers: { host, "x-forwarded-for": ip, "user-agent": userAgent },
  });
}

function siteCtx(project: string, path: string[]): { params: Promise<{ project: string; path: string[] }> } {
  return { params: Promise.resolve({ project, path }) };
}

const BROWSER = "Mozilla/5.0 (Macintosh) Safari/605.1.15";

test("serve counts one visit per visitor per day and dedupes a repeat", async () => {
  mockS3File(true);
  await seedUser(db, "u1", "u1@example.com");
  const projId = await publishProject("u1", "demo");
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const res = await GET(siteRequest("demo.pages.example", "1.2.3.4", BROWSER), siteCtx("demo", ["index.html"]));
  expect(res.status).toBe(200);
  // The page, with the product's mark after it.
  expect(await res.text()).toStartWith("ok<birta-mark");
  // no-store so a returning visit always reaches the route to be counted.
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await waitForVisits(projId, 1)).toBe(1);

  // Same visitor, same day → no new row (the composite PK dedupes).
  await GET(siteRequest("demo.pages.example", "1.2.3.4", BROWSER), siteCtx("demo", ["index.html"]));
  await new Promise((r) => setTimeout(r, 30));
  expect(await visitCount(projId)).toBe(1);

  // A different visitor → a second unique.
  await GET(siteRequest("demo.pages.example", "9.9.9.9", BROWSER), siteCtx("demo", ["index.html"]));
  expect(await waitForVisits(projId, 2)).toBe(2);
});

test("serve does not count an obvious bot", async () => {
  mockS3File(true);
  await seedUser(db, "u1", "u1@example.com");
  const projId = await publishProject("u1", "demo");
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const res = await GET(
    siteRequest("demo.pages.example", "1.2.3.4", "Mozilla/5.0 (compatible; Googlebot/2.1)"),
    siteCtx("demo", ["index.html"]),
  );
  expect(res.status).toBe(200);
  await new Promise((r) => setTimeout(r, 30));
  expect(await visitCount(projId)).toBe(0);
});

test("serve rejects a mismatched host and counts nothing (no rendering on the app origin)", async () => {
  mockS3File(true);
  await seedUser(db, "u1", "u1@example.com");
  const projId = await publishProject("u1", "demo");
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const res = await GET(siteRequest("app.pages.example", "1.2.3.4", BROWSER), siteCtx("demo", ["index.html"]));
  expect(res.status).toBe(404);
  await new Promise((r) => setTimeout(r, 30));
  expect(await visitCount(projId)).toBe(0);
});

test("serve returns 404 for an unpublished project and counts nothing", async () => {
  mockS3File(true);
  await seedUser(db, "u1", "u1@example.com");
  // Created but never published; open by link so it is the missing site that answers.
  const proj = await createProject("u1", { name: "demo", slug: "demo", generalAccess: "link" });
  const { GET } = await import("../app/api/site/[project]/[...path]/route");

  const res = await GET(siteRequest("demo.pages.example", "1.2.3.4", BROWSER), siteCtx("demo", ["index.html"]));
  expect(res.status).toBe(404);
  await new Promise((r) => setTimeout(r, 30));
  expect(await visitCount(proj.id)).toBe(0);
});

// --- read API: GET /api/projects/[slug]/analytics ----------------------------

function analyticsCtx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

function analyticsRequest(name: string, period?: string): Request {
  const q = period ? `?period=${period}` : "";
  return new Request(`http://app/api/projects/${name}/analytics${q}`);
}

interface AnalyticsBody {
  period: string;
  points: Array<{ date: string; visitors: number }>;
  total: number;
  hasPublication: boolean;
}

async function seedVisits(projectId: string, rows: Array<[string, string]>): Promise<void> {
  await db.insert(schema.visitDaily).values(rows.map(([day, visitorHash]) => ({ projectId, day, visitorHash })));
}

test("analytics aggregates per-day uniques within the period and fills gaps with zero", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const projId = await publishProject("u1", "mine");

  const today = dayKey(new Date(), "UTC");
  const yesterday = shiftDay(today, -1);
  await seedVisits(projId, [
    [today, "h1"],
    [today, "h2"],
    [yesterday, "h1"],
    [shiftDay(today, -200), "h3"], // outside the 3-month window
  ]);

  const { GET } = await import("../app/api/projects/[slug]/analytics/route");
  const res = await GET(analyticsRequest("mine", "7d"), analyticsCtx("mine"));
  expect(res.status).toBe(200);
  const body = (await res.json()) as AnalyticsBody;

  expect(body.period).toBe("7d");
  expect(body.points).toHaveLength(7);
  expect(body.hasPublication).toBe(true);
  expect(body.total).toBe(3); // 2 today + 1 yesterday; the -200d row is out of range
  expect(body.points.at(-1)).toEqual({ date: today, visitors: 2 });
  expect(body.points.find((p) => p.date === yesterday)?.visitors).toBe(1);
});

test("analytics defaults to the 3-month period", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await publishProject("u1", "mine");

  const { GET } = await import("../app/api/projects/[slug]/analytics/route");
  const body = (await (await GET(analyticsRequest("mine"), analyticsCtx("mine"))).json()) as AnalyticsBody;
  expect(body.period).toBe("3m");
  expect(body.points).toHaveLength(90);
});

test("analytics reports an empty state for a published project with no visits", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await publishProject("u1", "mine");

  const { GET } = await import("../app/api/projects/[slug]/analytics/route");
  const body = (await (await GET(analyticsRequest("mine"), analyticsCtx("mine"))).json()) as AnalyticsBody;
  expect(body.total).toBe(0);
  expect(body.hasPublication).toBe(true);
});

test("analytics is owner-scoped — another owner's project is 404", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await publishProject("u2", "theirs");

  const { GET } = await import("../app/api/projects/[slug]/analytics/route");
  const res = await GET(analyticsRequest("theirs"), analyticsCtx("theirs"));
  expect(res.status).toBe(404);
});

test("analytics answers a project NAME with the address to use instead", async () => {
  // Statistics is one of the operations that take an address.
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const projId = await publishProject("u1", "mine");
  await db
    .update(schema.project)
    .set({ name: "Pâtisserie Maria" })
    .where(eq(schema.project.id, projId));

  const { GET } = await import("../app/api/projects/[slug]/analytics/route");
  const res = await GET(
    analyticsRequest("Pâtisserie Maria"),
    analyticsCtx("Pâtisserie Maria"),
  );
  expect(res.status).toBe(404);
  const { error } = (await res.json()) as { error: string };
  expect(error).toContain("is a project name, not its address");
  expect(error).toContain('"mine"');
});

test("analytics requires a signed-in caller", async () => {
  mockSession(null);
  const { GET } = await import("../app/api/projects/[slug]/analytics/route");
  const res = await GET(analyticsRequest("mine"), analyticsCtx("mine"));
  expect(res.status).toBe(401);
});
