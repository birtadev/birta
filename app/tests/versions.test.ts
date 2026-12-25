import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  findVersionInHistory,
  HISTORY_WINDOW,
  listVersions,
  setActivePublication,
  softDeleteProject,
  type VersionRow,
} from "@/lib/projects/repo";
import { findPublicationByToken } from "@/lib/projects/version-lookup";
import * as s3 from "@/lib/s3";

// Snapshot the real exports at file-eval time: mock.module is global to the
// whole run, and spreading the live namespace in afterEach would re-register
// whatever mock happens to be active instead of restoring the real module.
const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Routes run against an in-memory pglite DB (real repo); the panel session and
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

/** Stub the panel session to one signed-in account. */
function mockSession(userId: string): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: { getSession: () => Promise.resolve({ user: { id: userId, email: "u@x.com" } }) },
    }),
  }));
}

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

// --- repo --------------------------------------------------------------------

describe("versions repo", () => {
  test("recordVersion numbers versions sequentially per project, with unique tokens", async () => {
    const a = await createProject("u1", { name: "shop-a", slug: "shop-a" });
    const b = await createProject("u1", { name: "shop-b", slug: "shop-b" });

    const a1 = await recordVersion(a.id, "first", "", "u1", 1024);
    const a2 = await recordVersion(a.id, null, "", "u1", 1024);
    const b1 = await recordVersion(b.id, null, "", "u1", 1024);

    expect([a1.version, a2.version, b1.version]).toEqual([1, 2, 1]);
    expect(a1.description).toBe("first");
    expect(new Set([a1.token, a2.token, b1.token]).size).toBe(3);
  });

  test("listVersions returns newest first and caps at the history window", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const rows = await publishVersions(p.id, HISTORY_WINDOW + 2);
    const newestId = rows[rows.length - 1].id;

    const visible = await listVersions(p.id, newestId);
    expect(visible).toHaveLength(HISTORY_WINDOW);
    expect(visible.map((v) => v.version)).toEqual(
      rows
        .map((r) => r.version)
        .reverse()
        .slice(0, HISTORY_WINDOW),
    );
  });

  test("listVersions keeps an active version that fell out of the window", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const rows = await publishVersions(p.id, HISTORY_WINDOW + 2);
    // The owner rolled back to the very first version, then kept publishing.
    const first = rows[0];
    await setActivePublication(p.id, first.id);

    const visible = await listVersions(p.id, first.id);
    expect(visible).toHaveLength(HISTORY_WINDOW + 1);
    expect(visible[visible.length - 1].id).toBe(first.id);
  });

  test("findVersionInHistory resolves a windowed token and rejects an evicted one", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const rows = await publishVersions(p.id, HISTORY_WINDOW + 2);
    const newestId = rows[rows.length - 1].id;

    const inWindow = rows[rows.length - 2];
    expect((await findVersionInHistory(p.id, newestId, inWindow.token))?.id).toBe(inWindow.id);
    // The oldest two fell out of the window — no longer rollback targets.
    expect(await findVersionInHistory(p.id, newestId, rows[0].token)).toBeNull();
    expect(await findVersionInHistory(p.id, newestId, "no-such-token")).toBeNull();
  });

  test("findPublicationByToken resolves live projects only", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);

    const hit = await findPublicationByToken(v.token);
    expect(hit?.project.id).toBe(p.id);
    expect(hit?.version.id).toBe(v.id);

    await softDeleteProject(p.id);
    expect(await findPublicationByToken(v.token)).toBeNull();
  });
});

function ctx<T extends Record<string, string>>(params: T): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

// --- POST /api/projects/[slug]/versions/[id]/rollback ---------------------------

describe("POST /api/projects/[slug]/versions/[id]/rollback", () => {
  /** Mock storage sync, recording the (from, to) prefixes of each call. */
  function mockSync(): { synced: Array<{ from: string; to: string }> } {
    const synced: Array<{ from: string; to: string }> = [];
    mock.module("@/lib/s3", () => ({
      ...realS3,
      getS3Client: () => ({}),
      syncPrefix: (_client: unknown, from: string, to: string) => {
        synced.push({ from, to });
        return Promise.resolve();
      },
    }));
    return { synced };
  }

  test("rolls back to a stored version: storage synced, pointer moved, history intact", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v1, v2] = await publishVersions(p.id, 2);
    const { synced } = mockSync();
    mockSession("u1");
    const { POST } = await import("../app/api/projects/[slug]/versions/[id]/rollback/route");

    const res = await POST(
      new Request(`http://app/api/projects/shop/versions/${v1.token}/rollback`, { method: "POST" }),
      ctx({ slug: "shop", id: v1.token }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; version: number; url: string };
    expect(body).toEqual({ status: "rolled-back", version: 1, url: "https://shop.pages.example" });
    expect(synced).toEqual([{ from: `shop/versions/${v1.token}/`, to: "shop/current/" }]);

    // History unchanged, the pointer moved back; rolling forward stays possible.
    const visible = await listVersions(p.id, v1.id);
    expect(visible.map((v) => v.id)).toEqual([v2.id, v1.id]);
  });

  test("refuses the active version", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [, v2] = await publishVersions(p.id, 2);
    const { synced } = mockSync();
    mockSession("u1");
    const { POST } = await import("../app/api/projects/[slug]/versions/[id]/rollback/route");

    const res = await POST(
      new Request(`http://app/api/projects/shop/versions/${v2.token}/rollback`, { method: "POST" }),
      ctx({ slug: "shop", id: v2.token }),
    );
    expect(res.status).toBe(400);
    expect(synced).toEqual([]);
  });

  test("refuses an unknown or out-of-window version with a clear message", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const rows = await publishVersions(p.id, HISTORY_WINDOW + 2);
    const { synced } = mockSync();
    mockSession("u1");
    const { POST } = await import("../app/api/projects/[slug]/versions/[id]/rollback/route");

    for (const id of [rows[0].token, "no-such-token"]) {
      const res = await POST(
        new Request(`http://app/api/projects/shop/versions/${id}/rollback`, { method: "POST" }),
        ctx({ slug: "shop", id }),
      );
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: string }).error).toContain("history");
    }
    expect(synced).toEqual([]);
  });

  test("refuses a foreign project", async () => {
    await seedUser(db, "u2", "u2@example.com");
    const p = await createProject("u2", { name: "their-shop", slug: "their-shop" });
    const [v1] = await publishVersions(p.id, 1);
    mockSync();
    mockSession("u1");
    const { POST } = await import("../app/api/projects/[slug]/versions/[id]/rollback/route");

    const res = await POST(
      new Request(`http://app/api/projects/their-shop/versions/${v1.token}/rollback`, { method: "POST" }),
      ctx({ slug: "their-shop", id: v1.token }),
    );
    expect(res.status).toBe(404);
  });
});
