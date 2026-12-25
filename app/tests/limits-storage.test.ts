// One project version may weigh VERSION_BYTES (50 MB), the same for every
// account. Two things are asserted: a version that does not fit is refused with an
// answer about the limit (not about a broken package), and
// what a published version weighs is recorded — that number is what the panel's bar
// reads.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { VERSION_BYTES } from "@/lib/limits";
import { uploadDraftPackage } from "@/lib/publish/upload";
import { createProject, versionById, type Project } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { publishPackage } from "./helpers/versions";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const OWNER = "owner";
const MB = 1024 * 1024;

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://app.birta.test",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let store: MemStore;
let project: Project;

// Well under the per-file ceiling the env sets: this test is about the space for the
// whole version, and a single file over that ceiling would be refused for its own
// reason instead.
const CHUNK = 4 * MB;

/**
 * A publishable site that STORES `bytes`, spread over stylesheets. Stylesheets rather
 * than arbitrary blobs on purpose: what the limit measures is what is kept, and a
 * file type the site cannot serve is dropped before it is ever stored.
 */
function packageOf(bytes: number): Record<string, Uint8Array> {
  const page = new TextEncoder().encode("<html><body>x</body></html>");
  const files: Record<string, Uint8Array> = { "index.html": page };
  let left = Math.max(0, bytes - page.byteLength);
  for (let i = 0; left > 0; i++) {
    const size = Math.min(CHUNK, left);
    files[`part-${i}.css`] = new Uint8Array(size);
    left -= size;
  }
  return files;
}

/** The publication rows of the project, oldest first. */
async function publications(): Promise<Array<typeof schema.publication.$inferSelect>> {
  return db
    .select()
    .from(schema.publication)
    .where(eq(schema.publication.projectId, project.id))
    .orderBy(schema.publication.seq);
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  await seedUser(db, OWNER, "owner@example.com");
  project = await createProject(OWNER, { name: "Cake shop", slug: "cake-shop" });
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreS3();
  restoreEnv(saved);
});

test("a version that fits the limit publishes, and its weight is recorded", async () => {
  const outcome = await publishPackage(project, packageOf(2 * MB), "", OWNER);
  expect(outcome.kind).toBe("published");
  const [row] = await publications();
  expect(row?.status).toBe("success");
  // The bar in the panel reads this number rather than counting storage back.
  expect(row?.bytes).toBeGreaterThanOrEqual(2 * MB);
});

test("a version over the limit is refused, and says so as a limit matter", async () => {
  expect(VERSION_BYTES).toBe(50 * MB);
  // Refused at the upload, before a draft is opened: the space is checked on what
  // would be stored, not only when the draft is published.
  const outcome = await uploadDraftPackage(project, packageOf(60 * MB), "", null, OWNER);
  if (outcome.kind !== "over-space") throw new Error(`unexpected outcome: ${outcome.kind}`);
  expect(outcome.message).toContain("60 MB");
  expect(outcome.message).toContain("50 MB");
  expect(outcome.message).not.toMatch(/plan|pricing/i);
  // Nothing about the site is wrong, so the answer never reads as a broken package.
  expect(outcome.message).not.toContain("violation");
});

// What a site costs is what is KEPT: a file the validator drops is never stored, so a
// package carrying one must not be refused for its weight — the client's own
// pre-check would say the same package is fine.
test("files the site cannot serve are not charged to the version's space", async () => {
  const page = new TextEncoder().encode("<html><body>x</body></html>");
  const outcome = await publishPackage(
    project,
    { "index.html": page, "promo.mp4": new Uint8Array(60 * MB) },
    "",
    OWNER,
  );
  expect(outcome.kind).toBe("published");
  const [row] = await publications();
  // Only the page was stored, so that is what the version weighs.
  expect(row?.bytes).toBe(page.byteLength);
});

// The two numbers in a refusal have to differ, or the owner is told the version is
// exactly the size they are allowed and refused anyway.
test("a version just over the allowance says a bigger number than the allowance", async () => {
  const outcome = await uploadDraftPackage(project, packageOf(VERSION_BYTES + 1024), "", null, OWNER);
  if (outcome.kind !== "over-space") throw new Error(`unexpected outcome: ${outcome.kind}`);
  expect(outcome.message).toContain("51 MB");
  expect(outcome.message).toContain("50 MB");
});

test("the refused attempt is recorded and the live version is left alone", async () => {
  await publishPackage(project, packageOf(1 * MB), "", OWNER);
  const liveBefore = (await publications()).at(-1);
  await uploadDraftPackage(project, packageOf(60 * MB), "", null, OWNER);

  const rows = await publications();
  expect(rows.map((row) => row.status)).toEqual(["success", "rejected"]);
  // The rejected attempt is not a version: it has no number to spend.
  expect(rows.at(-1)?.version).toBeNull();
  expect(liveBefore?.id).toBe(rows[0]?.id);
});

// The one ceiling is the same for every account, and 30 MB is under it.
test("a version under the common limit publishes for any account", async () => {
  const outcome = await publishPackage(project, packageOf(30 * MB), "", OWNER);
  expect(outcome.kind).toBe("published");
});

test("a published version's weight is readable back for the bar", async () => {
  const outcome = await publishPackage(project, packageOf(3 * MB), "", OWNER);
  if (outcome.kind !== "published") throw new Error("expected a publish");
  const [row] = await publications();
  const read = row ? await versionById(row.id) : null;
  expect(read?.bytes).toBe(row?.bytes ?? null);
});
