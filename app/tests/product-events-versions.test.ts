import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";

import { mockSession, restoreAuth } from "./helpers/auth-mock";
import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3 } from "./helpers/mem-s3";
import { startEventRecorder, type EventRecorder } from "./helpers/event-recorder";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// A version's life is asked for from the panel and from an agent's tools; the point of
// this file is that both report one name and differ only in their surface.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

const OWNER = "u1";
const SLUG = "cake-shop";
const enc = new TextEncoder();

let savedEnv: Map<string, string | undefined>;
let db: TestDb;
let recorder: EventRecorder;
let projectId: string;

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
  memS3(newStore());
  await seedUser(db, OWNER, "u1@example.com");
  const project = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
  projectId = project.id;
  mockSession(OWNER);
  recorder = startEventRecorder();
});

afterEach(async () => {
  recorder.stop();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
  restoreS3();
  restoreAuth();
});

/** Publish the draft from the panel. */
async function publish(version: number): Promise<Response> {
  const { POST } = await import("../app/api/projects/[slug]/versions/[id]/publish/route");
  return await POST(
    new Request(`http://app/api/projects/${SLUG}/versions/${version}/publish`, { method: "POST" }),
    { params: Promise.resolve({ slug: SLUG, id: String(version) }) },
  );
}

/** Open a draft with a start page the way an agent does; reports the draft, nothing else. */
async function draft(version: number): Promise<void> {
  const { createVersionTool } = await import("@/lib/mcp/version-tools");
  const { writeFileTool } = await import("@/lib/mcp/file-tools");
  expect((await createVersionTool(OWNER, SLUG)).isError).toBe(false);
  expect((await writeFileTool(OWNER, SLUG, version, "index.html", "<h1>hi</h1>")).isError).toBe(false);
}

/** Lay a version's snapshot into a bucket — a rollback and a download need the bytes. */
async function seedSnapshot(token: string, bucket: "sites" | "sources"): Promise<void> {
  const { getS3Client } = await import("@/lib/s3");
  const { getS3Config } = await import("@/lib/config");
  const cfg = getS3Config();
  const client = getS3Client(cfg, bucket === "sites" ? cfg.S3_BUCKET : cfg.S3_SOURCES_BUCKET);
  await client.write(`${SLUG}/versions/${token}/index.html`, enc.encode("<h1>hi</h1>"), {
    type: "text/html",
  });
}

test("a draft reports a draft, and publishing it from the panel reports the publish", async () => {
  // The two halves are separate acts, so they are separate events — a
  // draft is never a publish, however the site got there.
  await draft(1);
  expect(recorder.names()).toEqual(["draft_created"]);

  recorder.events.length = 0;
  expect((await publish(1)).status).toBe(200);
  expect(recorder.names()).toEqual(["version_published"]);
  expect(recorder.only("version_published").properties).toMatchObject({
    source: "draft",
    first_publish: true,
    surface: "panel",
  });

  recorder.events.length = 0;
  await draft(2);
  expect((await publish(2)).status).toBe(200);
  // The second round: a draft again, then a publish that is no longer the first.
  expect(recorder.names()).toEqual(["draft_created", "version_published"]);
  expect(recorder.only("version_published").properties.first_publish).toBe(false);
});

test("a draft publish reports the same name with its own source", async () => {
  const { createVersionTool, publishVersionTool } = await import("@/lib/mcp/version-tools");

  const created = await createVersionTool(OWNER, SLUG);
  expect(created.isError).toBe(false);
  expect(recorder.names()).toEqual(["draft_created"]);

  const { writeFileTool } = await import("@/lib/mcp/file-tools");
  await writeFileTool(OWNER, SLUG, 1, "index.html", "<h1>draft</h1>");
  const published = await publishVersionTool(OWNER, SLUG, 1);
  expect(published.isError).toBe(false);

  expect(recorder.names()).toEqual(["draft_created", "version_published"]);
  expect(recorder.only("version_published").properties).toMatchObject({
    source: "draft",
    first_publish: true,
    surface: "agent",
  });
});

test("a discarded draft reports a discard, a deleted published version does not", async () => {
  const { createVersionTool, deleteVersionTool } = await import("@/lib/mcp/version-tools");
  // A published version that is not the live one, so deleting it is allowed.
  const spare = await recordVersion(projectId, null, "", OWNER, 1024);
  const live = await recordVersion(projectId, null, "", OWNER, 1024);
  await setActivePublication(projectId, live.id);

  await createVersionTool(OWNER, SLUG);
  recorder.events.length = 0;
  expect((await deleteVersionTool(OWNER, SLUG, 3)).isError).toBe(false);
  expect(recorder.names()).toEqual(["draft_discarded"]);

  recorder.events.length = 0;
  expect((await deleteVersionTool(OWNER, SLUG, spare.version)).isError).toBe(false);
  // Removing a version from the history is not work abandoned before publication.
  expect(recorder.names()).toEqual([]);
});

test("a rollback reports one name from the panel and from an agent", async () => {
  const first = await recordVersion(projectId, null, "", OWNER, 1024);
  const second = await recordVersion(projectId, null, "", OWNER, 1024);
  await setActivePublication(projectId, second.id);
  await seedSnapshot(first.token, "sites");
  await seedSnapshot(second.token, "sites");
  const { POST } = await import("../app/api/projects/[slug]/versions/[id]/rollback/route");

  const res = await POST(
    new Request(`http://app/api/projects/${SLUG}/versions/${first.token}/rollback`, { method: "POST" }),
    { params: Promise.resolve({ slug: SLUG, id: first.token }) },
  );
  expect(res.status).toBe(200);
  const { rollbackTool } = await import("@/lib/mcp/tools");
  expect((await rollbackTool(OWNER, SLUG, second.version)).isError).toBe(false);

  expect(recorder.names()).toEqual(["version_rolled_back", "version_rolled_back"]);
  expect(recorder.events.map((e) => e.properties.surface)).toEqual(["panel", "agent"]);
});

test("a rollback that changes nothing is not a rollback", async () => {
  const live = await recordVersion(projectId, null, "", OWNER, 1024);
  await setActivePublication(projectId, live.id);
  const { POST } = await import("../app/api/projects/[slug]/versions/[id]/rollback/route");

  const res = await POST(
    new Request(`http://app/api/projects/${SLUG}/versions/${live.token}/rollback`, {
      method: "POST",
    }),
    { params: Promise.resolve({ slug: SLUG, id: live.token }) },
  );

  expect(res.status).toBe(400);
  expect(recorder.names()).toEqual([]);
});

test("downloading a version's sources reports its surface", async () => {
  const version = await recordVersion(projectId, null, "", OWNER, 1024);
  await setActivePublication(projectId, version.id);
  // The archive is built from stored sources, so the snapshot has to exist.
  await seedSnapshot(version.token, "sources");
  const { GET } = await import("../app/api/projects/[slug]/versions/[id]/download/route");

  const res = await GET(
    new Request(`http://app/api/projects/${SLUG}/versions/${version.token}/download`),
    { params: Promise.resolve({ slug: SLUG, id: version.token }) },
  );
  expect(res.status).toBe(200);

  expect(recorder.names()).toEqual(["version_source_downloaded"]);
  expect(recorder.only("version_source_downloaded").properties.surface).toBe("panel");
});
