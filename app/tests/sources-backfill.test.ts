// The one-shot move of earlier versions into the sources bucket:
// versions published as one set are copied there, versions that already had
// sources are labelled as built, and the marker row makes a second run a no-op.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { backfillSourcesBucket } from "@/lib/db/backfill";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { listVersionPaths } from "@/lib/projects/files";
import {
  createProject,
  createDraft,
} from "@/lib/projects/repo";
import * as s3 from "@/lib/s3";

const realS3 = { ...s3 };

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const enc = new TextEncoder();

const VALID_ENV: Record<string, string> = {
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

describe("sources-bucket backfill", () => {
  let savedEnv: Map<string, string | undefined>;
  let db: TestDb;
  let store: MemStore;
  let projectId: string;

  beforeEach(async () => {
    savedEnv = applyEnv(VALID_ENV);
    db = await makeTestDb();
    setTestDb(db);
    await seedUser(db, "u1", "u1@example.com");
    const project = await createProject("u1", { name: "demo", slug: "demo" });
    projectId = project.id;
    store = newStore();
    memS3(store);
  });

  afterEach(async () => {
    setTestDb(undefined);
    await closeTestDb(db);
    restoreEnv(savedEnv);
    restoreS3();
  });

  function put(bucket: string, key: string, body: string): void {
    const objects = store.buckets.get(bucket) ?? new Map<string, Uint8Array>();
    objects.set(key, enc.encode(body));
    store.buckets.set(bucket, objects);
  }

  function keysOf(bucket: string): string[] {
    return [...(store.buckets.get(bucket)?.keys() ?? [])].sort();
  }

  async function siteRootOf(version: number): Promise<string> {
    const [row] = await db
      .select()
      .from(schema.publication)
      .where(eq(schema.publication.version, version));
    return row.siteRoot;
  }

  test("copies a one-set version's files and labels a version that already had sources", async () => {
    // v1: published from chat by an old version — its files live in the sites bucket only.
    const v1 = await recordVersion(projectId, null, "", "u1", 1024);
    put("sites", `demo/versions/${v1.token}/index.html`, "<h1>chat</h1>");
    put("sites", `demo/versions/${v1.token}/assets/app.css`, "body{}");
    // v2: published from a coding agent under the old dist/ convention — the sites
    // bucket holds the built site, the sources bucket the project files.
    const v2 = await recordVersion(projectId, null, "", "u1", 1024);
    put("sites", `demo/versions/${v2.token}/index.html`, "<h1>built</h1>");
    put("sources", `demo/versions/${v2.token}/package.json`, "{}");
    // v3: a draft nobody wrote into — no files anywhere.
    const v3 = await createDraft(projectId, null, "", "u1");

    const report = await backfillSourcesBucket(db);
    expect(report).toEqual({ moved: 1, markedBuilt: 1, skipped: 1 });

    // v1's files now read from the sources bucket, at their package paths.
    expect(keysOf("sources")).toContain(`demo/versions/${v1.token}/index.html`);
    expect(
      await listVersionPaths({ projectSlug: "demo", token: v1.token, siteRoot: "" }),
    ).toEqual(["assets/app.css", "index.html"]);
    expect(await siteRootOf(v1.version)).toBe("");

    // v2 is recorded as built, and its sources were left exactly as they were.
    expect(await siteRootOf(v2.version)).toBe("dist");
    expect(keysOf("sources").filter((k) => k.includes(v2.token))).toEqual([
      `demo/versions/${v2.token}/package.json`,
    ]);
    expect(await siteRootOf(v3.version)).toBe("");

    // The served copies are untouched: the address keeps serving what it served.
    expect(keysOf("sites")).toEqual(
      [
        `demo/versions/${v1.token}/assets/app.css`,
        `demo/versions/${v1.token}/index.html`,
        `demo/versions/${v2.token}/index.html`,
      ].sort(),
    );
  });

  test("an earlier chat draft keeps its files and stays editable", async () => {
    // Under the old split a chat draft could own both: dist/* in the sites bucket
    // and a stray non-dist file in the sources one. It must not read as built.
    const draft = await createDraft(projectId, null, "", "u1");
    put("sites", `demo/versions/${draft.token}/index.html`, "<h1>draft</h1>");
    put("sources", `demo/versions/${draft.token}/README.md`, "# notes");

    expect(await backfillSourcesBucket(db)).toEqual({ moved: 1, markedBuilt: 0, skipped: 0 });

    expect(await siteRootOf(draft.version)).toBe("");
    expect(
      await listVersionPaths({ projectSlug: "demo", token: draft.token, siteRoot: "" }),
    ).toEqual(["index.html", "README.md"]);
  });

  test("a second run does nothing, even after new files appear", async () => {
    const v1 = await recordVersion(projectId, null, "", "u1", 1024);
    put("sites", `demo/versions/${v1.token}/index.html`, "x");
    expect(await backfillSourcesBucket(db)).toEqual({ moved: 1, markedBuilt: 0, skipped: 0 });

    // A version published after the move needs nothing done to it.
    const v2 = await recordVersion(projectId, null, "", "u1", 1024);
    put("sites", `demo/versions/${v2.token}/index.html`, "y");
    expect(await backfillSourcesBucket(db)).toBeNull();
    expect(keysOf("sources")).toEqual([`demo/versions/${v1.token}/index.html`]);
  });

  test("a storage failure leaves no marker, so the next start retries", async () => {
    const v1 = await recordVersion(projectId, null, "", "u1", 1024);
    put("sites", `demo/versions/${v1.token}/index.html`, "x");
    // Storage refuses to list: the pass throws before any marker is written.
    mock.module("@/lib/s3", () => ({
      ...realS3,
      getS3Client: () => ({ list: () => Promise.reject(new Error("list failed")) }),
    }));

    await expect(backfillSourcesBucket(db)).rejects.toThrow("list failed");
    const markers = await db.select().from(schema.storageBackfill);
    expect(markers).toEqual([]);

    // With storage back, the retry does the work.
    memS3(store);
    expect(await backfillSourcesBucket(db)).toEqual({ moved: 1, markedBuilt: 0, skipped: 0 });
  });
});
