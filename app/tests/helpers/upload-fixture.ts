// The fixture the upload-address tests run on: a pglite database with one
// owner and a project holding an open draft, storage in memory per bucket, and the
// two calls an agent makes — asking for an address and sending to it.

import { afterEach, beforeEach } from "bun:test";

import { setTestDb } from "@/lib/db";
import { uploadAddressTool } from "@/lib/mcp/upload-tools";
import { createProject, findDraft, type Project } from "@/lib/projects/repo";
import { uploadDraftPackage } from "@/lib/publish/upload";

import { makeEnvHelpers } from "./env";
import { memS3, newStore, restoreS3, type MemStore } from "./mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./test-db";

export const OWNER = "u1";
export const SLUG = "cake-shop";
export const CLIENT_ID = "client-1";
const enc = new TextEncoder();

const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  UPLOAD_MAX_PER_HOUR: "60",
  UPLOAD_MAX_PER_DAY: "300",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

/** What a test reaches for; filled in before each test. */
export interface UploadFixture {
  db: TestDb;
  store: MemStore;
  project: Project;
  version: number;
}

/** Install the fixture's before/after hooks; the getter hands back the current test's state. */
export function installUploadFixture(): () => UploadFixture {
  let current: UploadFixture | null = null;
  let savedEnv: Map<string, string | undefined>;
  beforeEach(async () => {
    savedEnv = applyEnv(VALID_ENV);
    const db = await makeTestDb();
    setTestDb(db);
    const store = newStore();
    memS3(store);
    await seedUser(db, OWNER, "u1@example.com");
    const project = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
    const outcome = await uploadDraftPackage(
      project,
      { "index.html": enc.encode("<p>hi</p>\n"), "images/old.png": enc.encode("old") },
      "",
      null,
      OWNER,
    );
    if (outcome.kind !== "stored") throw new Error(`draft not opened: ${outcome.kind}`);
    current = { db, store, project, version: outcome.version };
  });
  afterEach(async () => {
    setTestDb(undefined);
    if (current) await closeTestDb(current.db);
    current = null;
    restoreEnv(savedEnv);
    restoreS3();
  });
  return () => {
    if (current === null) throw new Error("the upload fixture is only live inside a test");
    return current;
  };
}

/** Ask for an address the way the online connection does; the URL and its token. */
export async function issue(version: number): Promise<{ url: string; token: string; text: string }> {
  const answer = await uploadAddressTool(OWNER, CLIENT_ID, SLUG, version);
  if (answer.isError) throw new Error(`address refused: ${answer.text}`);
  const url = /https:\/\/\S+\/api\/uploads\/[A-Za-z0-9_-]+/.exec(answer.text)?.[0];
  if (url === undefined) throw new Error(`no address in: ${answer.text}`);
  return { url, token: url.slice(url.lastIndexOf("/") + 1), text: answer.text };
}

/** POST a body to an upload address through the route. */
export async function send(token: string, body: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
  const { POST } = await import("../../app/api/uploads/[token]/route");
  const req = new Request(`https://instance.example/api/uploads/${token}`, { method: "POST", body, headers });
  return POST(req, { params: Promise.resolve({ token }) });
}

/** A form with one part per file, each named by its draft path. */
export function form(files: Record<string, string | Uint8Array>): FormData {
  const data = new FormData();
  for (const [path, content] of Object.entries(files)) {
    const bytes = typeof content === "string" ? enc.encode(content) : content;
    data.append("file", new Blob([new Uint8Array(bytes)]), path);
  }
  return data;
}

/** A source file of the draft as stored, or undefined when absent. */
export async function draftFile(fixture: UploadFixture, path: string): Promise<string | undefined> {
  const draft = await findDraft(fixture.project.id);
  if (draft === null) throw new Error("no draft");
  const bytes = fixture.store.buckets.get("sources")?.get(`${SLUG}/versions/${draft.token}/${path}`);
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
}

/** The answer's JSON, narrowed to a plain record for field assertions. */
export async function answerOf(res: Response): Promise<Record<string, unknown>> {
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null) throw new Error("answer is not an object");
  return { ...body };
}
