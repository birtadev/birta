// The fixture the thread tests run on: a pglite database, both buckets in memory, a
// "demo" project, and the online MCP tools to build versions with — the same paths an
// agent takes, so threads travel between versions exactly as they do in production.

import { afterEach, beforeEach } from "bun:test";
import { eq } from "drizzle-orm";

import { getDb, setTestDb } from "@/lib/db";
import { publication } from "@/lib/db/schema";
import {
  createProject,
  findActiveProjectBySlug,
  findDraft,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import { writeFileTool } from "@/lib/mcp/file-tools";
import { createVersionTool, publishVersionTool } from "@/lib/mcp/version-tools";
import { listThreads, type ReviewThread } from "@/lib/review/repo";
import { createThread, type WriteScope } from "@/lib/review/writes";

import { makeEnvHelpers } from "./env";
import { memS3, newStore, restoreS3, type MemStore } from "./mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./test-db";

export const OWNER = "u1";

export const HOME =
  "<html><body><h1>Ceramics</h1><p>Handmade in the studio, fired twice a week.</p>" +
  "<a href='/book/'>Book</a></body></html>";

const ENV: Record<string, string> = {
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  SITE_BASE_DOMAIN: "birta.orb.local",
  BETTER_AUTH_URL: "https://app.birta.orb.local",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  LOG_LEVEL: "error",
  APP_ENV: "development",
  REVIEW_COMMENT_MAX_LENGTH: "200",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta Ltd",
  COMPANY_CONTACT_EMAIL: "hello@example.com",
  COMPANY_ABUSE_EMAIL: "abuse@example.com",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "1000",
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

/** What a test may reach on the fixture beyond the helpers below. */
export interface ThreadsFixture {
  db: () => TestDb;
  // The in-memory storage of the current test, to make it fail.
  storage: () => MemStore;
}

/** Register the fixture's beforeEach/afterEach for one test file. */
export function threadsFixture(): ThreadsFixture {
  let saved: Map<string, string | undefined>;
  let db: TestDb;
  let storage: MemStore;
  beforeEach(async () => {
    saved = applyEnv(ENV);
    db = await makeTestDb();
    setTestDb(db);
    await seedUser(db, OWNER, "owner@example.com");
    await createProject(OWNER, { name: "demo", slug: "demo" });
    storage = newStore();
    memS3(storage);
  });
  afterEach(async () => {
    setTestDb(undefined);
    await closeTestDb(db);
    restoreEnv(saved);
    restoreS3();
  });
  return { db: () => db, storage: () => storage };
}

/** The demo project as it stands now. */
export async function demo(): Promise<Project> {
  const project = await findActiveProjectBySlug("demo");
  if (!project) throw new Error("no demo project");
  return project;
}

/** The demo project's draft, which the test expects to exist. */
export async function draft(): Promise<VersionRow> {
  const row = await findDraft((await demo()).id);
  if (!row) throw new Error("no draft");
  return row;
}

/** Write one file into the draft through the agent's own tool. */
export async function write(path: string, content: string): Promise<void> {
  const answer = await writeFileTool(OWNER, "demo", (await draft()).version, path, content);
  if (answer.isError) throw new Error(answer.text);
}

/** Start a draft (a copy of `from`, or empty) and publish it with these pages. */
export async function publishPages(pages: Record<string, string>, from?: number): Promise<VersionRow> {
  const created = await createVersionTool(OWNER, "demo", from);
  if (created.isError) throw new Error(created.text);
  for (const [path, html] of Object.entries(pages)) await write(path, html);
  const row = await draft();
  const published = await publishVersionTool(OWNER, "demo", row.version);
  if (published.isError) throw new Error(published.text);
  return row;
}

/** The write scope of one version, looked up by its id. */
export async function scopeOf(versionId: string): Promise<WriteScope> {
  const [row] = await getDb().select().from(publication).where(eq(publication.id, versionId));
  if (!row || row.version === null) throw new Error("no such version");
  return { projectId: row.projectId, publicationId: row.id, version: row.version };
}

/** A remark on the h1 of HOME, the way the widget files it. */
export async function remarkOnHeading(versionId: string, body = "Too small"): Promise<ReviewThread> {
  return createThread(
    await scopeOf(versionId),
    { authorId: OWNER, guestId: null },
    { page: "/", selector: "html > body > h1", label: "h1 · «Ceramics»", body },
  );
}

/** Every thread of the demo project, each with its place on this version. */
export async function threadsOn(versionId: string): Promise<ReviewThread[]> {
  return listThreads((await demo()).id, versionId);
}

/** The one thread with this number, as it reads on a version, or undefined. */
export async function threadNo(versionId: string, number: number): Promise<ReviewThread | undefined> {
  return (await threadsOn(versionId)).find((thread) => thread.number === number);
}
