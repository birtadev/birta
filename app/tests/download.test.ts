import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { unzipSync } from "fflate";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  findActiveProjectBySlug,
  HISTORY_WINDOW,
  listVersions,
  setActivePublication,
  type VersionRow,
} from "@/lib/projects/repo";
import * as s3 from "@/lib/s3";

// Snapshot the real exports at file-eval time: mock.module is global to the
// whole run, and spreading the live namespace in afterEach would re-register
// whatever mock happens to be active instead of restoring the real module.
const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { mockSession, restoreAuth } from "./helpers/auth-mock";
import { recordVersion } from "./helpers/versions";

// Routes run against an in-memory pglite DB (real repo); the panel session and
// storage are mocked.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

/**
 * Mock both buckets as fixed key→bytes maps so the real listKeys/runBounded
 * run against them; a bucket set to "broken" fails on list, like a storage outage.
 */
function mockBuckets(buckets: Record<string, Record<string, Uint8Array> | "broken">): void {
  const clientFor = (bucket: string): unknown => {
    const objects = buckets[bucket] ?? {};
    return {
      list: ({ prefix, startAfter }: { prefix: string; startAfter?: string }) => {
        if (objects === "broken") return Promise.reject(new Error("list failed"));
        const keys = Object.keys(objects)
          .filter((k) => k.startsWith(prefix) && (startAfter === undefined || k > startAfter))
          .sort();
        return Promise.resolve({ contents: keys.map((key) => ({ key })) });
      },
      file: (key: string) => ({
        arrayBuffer: () => {
          if (objects === "broken") return Promise.reject(new Error("read failed"));
          const data = objects[key];
          if (data === undefined) return Promise.reject(new Error(`no such key: ${key}`));
          // A fresh copy per read, as a real client would return.
          return Promise.resolve(data.slice().buffer);
        },
      }),
    };
  };
  mock.module("@/lib/s3", () => ({
    ...realS3,
    getS3Client: (_env: unknown, bucket: string) => clientFor(bucket),
  }));
}

beforeEach(async () => {
  savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "u1", "u1@example.com");
  mockSession("u1");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  restoreAuth();
  mock.module("@/lib/s3", () => realS3);
});

/**
 * Record `count` versions on a project, returning them oldest first. `siteRoot`
 * is what the publisher declared: "" for a package that is the site,
 * "dist" for one with a separate build.
 */
async function publishVersions(
  projectId: string,
  count: number,
  siteRoot = "",
): Promise<VersionRow[]> {
  const rows: VersionRow[] = [];
  for (let i = 0; i < count; i++) {
    const row = await recordVersion(projectId, null, siteRoot, "u1", 1024);
    await setActivePublication(projectId, row.id);
    rows.push(row);
  }
  return rows;
}

function ctx(params: { slug: string; id: string }): { params: Promise<{ slug: string; id: string }> } {
  return { params: Promise.resolve(params) };
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Seed both buckets with a version snapshot: sources as uploaded, build with dist/ stripped. */
function snapshot(
  project: string,
  token: string,
  sources: Record<string, string>,
  build: Record<string, string>,
): Record<string, Record<string, Uint8Array>> {
  const prefix = `${project}/versions/${token}/`;
  return {
    sources: Object.fromEntries(
      Object.entries(sources).map(([path, body]) => [`${prefix}${path}`, text(body)]),
    ),
    sites: Object.fromEntries(
      Object.entries(build).map(([path, body]) => [`${prefix}${path}`, text(body)]),
    ),
  };
}

describe("GET /api/projects/[slug]/versions/[id]/download", () => {
  test("requires an identified caller", async () => {
    mockSession(null);
    mockBuckets({});
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");
    const res = await GET(
      new Request("http://app/api/projects/shop/versions/t/download"),
      ctx({ slug: "shop", id: "t" }),
    );
    expect(res.status).toBe(401);
  });

  test("answers unknown and foreign projects identically", async () => {
    await seedUser(db, "u2", "u2@example.com");
    const p = await createProject("u2", { name: "their-shop", slug: "their-shop" });
    const [v] = await publishVersions(p.id, 1);
    mockBuckets({});
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    const unknown = await GET(
      new Request(`http://app/api/projects/ghost/versions/${v.token}/download`),
      ctx({ slug: "ghost", id: v.token }),
    );
    const foreign = await GET(
      new Request(`http://app/api/projects/their-shop/versions/${v.token}/download`),
      ctx({ slug: "their-shop", id: v.token }),
    );
    expect(unknown.status).toBe(404);
    expect(foreign.status).toBe(404);
    const a = ((await unknown.json()) as { error: string }).error.replace("ghost", "X");
    const b = ((await foreign.json()) as { error: string }).error.replace("their-shop", "X");
    expect(b).toBe(a);
  });

  test("refuses an unknown or out-of-window version with a clear message", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const rows = await publishVersions(p.id, HISTORY_WINDOW + 2);
    mockBuckets({});
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    for (const id of [rows[0].token, "no-such-token"]) {
      const res = await GET(
        new Request(`http://app/api/projects/shop/versions/${id}/download`),
        ctx({ slug: "shop", id }),
      );
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: string }).error).toContain("history");
    }
  });

  test("returns a zip of the version's sources, named after project and version", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    // A version published with a separate build: the archive is its sources, not
    // the built site the address serves.
    const [v1, v2] = await publishVersions(p.id, 2, "dist");
    // Only v1's snapshot is seeded, so a hit on v2's prefix would fail the read.
    mockBuckets(
      snapshot(
        "shop",
        v1.token,
        { "src/index.ts": "console.log(1)", "package.json": "{}" },
        { "index.html": "<h1>v1</h1>", "assets/app.js": "js" },
      ),
    );
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    const res = await GET(
      new Request(`http://app/api/projects/shop/versions/${v1.token}/download`),
      ctx({ slug: "shop", id: v1.token }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="shop-v${v1.version}.zip"`,
    );

    // The archive holds the sources at their package paths; the served build is
    // not part of it.
    const entries = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const decode = (path: string): string => new TextDecoder().decode(entries[path]);
    expect(Object.keys(entries).sort()).toEqual(["package.json", "src/index.ts"]);
    expect(decode("src/index.ts")).toBe("console.log(1)");

    // Read-only: the history and the active version are unchanged.
    const project = await findActiveProjectBySlug("shop");
    expect(project?.activePublicationId).toBe(v2.id);
    const visible = await listVersions(p.id, v2.id);
    expect(visible.map((r) => r.id)).toEqual([v2.id, v1.id]);
  });

  test("downloads the active version too", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1, "dist");
    mockBuckets(snapshot("shop", v.token, { "site.md": "notes" }, { "index.html": "<h1>live</h1>" }));
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    const res = await GET(
      new Request(`http://app/api/projects/shop/versions/${v.token}/download`),
      ctx({ slug: "shop", id: v.token }),
    );
    expect(res.status).toBe(200);
    const entries = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual(["site.md"]);
  });

  test("a version published as one set downloads the very set the address serves", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    // One set: the same files sit in both buckets, and the archive reads the
    // sources copy.
    const files = { "index.html": "<h1>live</h1>", "assets/app.css": "body{}" };
    mockBuckets(snapshot("shop", v.token, files, files));
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    const res = await GET(
      new Request(`http://app/api/projects/shop/versions/${v.token}/download`),
      ctx({ slug: "shop", id: v.token }),
    );
    expect(res.status).toBe(200);
    const entries = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual(["assets/app.css", "index.html"]);
  });

  test("answers 500 on a storage failure without leaking details", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockBuckets({ sources: "broken", sites: "broken" });
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    const res = await GET(
      new Request(`http://app/api/projects/shop/versions/${v.token}/download`),
      ctx({ slug: "shop", id: v.token }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      "Storage error — please try again.",
    );
  });

  test("treats an empty snapshot as a storage failure", async () => {
    const p = await createProject("u1", { name: "shop", slug: "shop" });
    const [v] = await publishVersions(p.id, 1);
    mockBuckets({ sources: {}, sites: {} });
    const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

    const res = await GET(
      new Request(`http://app/api/projects/shop/versions/${v.token}/download`),
      ctx({ slug: "shop", id: v.token }),
    );
    expect(res.status).toBe(500);
  });
});
