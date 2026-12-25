// Publishing is its own act on an existing draft, asked for by whoever
// decided the work is done — here the owner in the panel — and it is the only
// moment the project address serves something else. What is asserted
// here is the pair of properties the whole flow rests on: a refusal leaves the draft
// exactly as it was, and a publish is the first and only thing that moves the site.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProject, findDraft, type Project } from "@/lib/projects/repo";
import { uploadDraftPackage } from "@/lib/publish/upload";
import { openThreadCount } from "@/lib/review/repo";
import { createThread } from "@/lib/review/writes";

import { mockSession, restoreAuth } from "./helpers/auth-mock";
import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { account } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const OWNER = "u1";
const SLUG = "cake-shop";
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
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

let savedEnv: Map<string, string | undefined>;
let db: TestDb;
let store: MemStore;
let project: Project;

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  await seedUser(db, OWNER, "u1@example.com");
  project = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
  mockSession(OWNER);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
  restoreS3();
  restoreAuth();
});

/** The project row as it stands now — the active pointer moves under the tests. */
async function reload(): Promise<Project> {
  const [row] = await db.select().from(schema.project).where(eq(schema.project.id, project.id));
  if (!row) throw new Error("project vanished");
  return row;
}

/** Fill the draft from a package: the fixture for a draft that holds a whole site. */
async function upload(
  files: Record<string, Uint8Array>,
  siteRoot = "",
  description: string | null = null,
): Promise<number> {
  const outcome = await uploadDraftPackage(await reload(), files, siteRoot, description, OWNER);
  if (outcome.kind !== "stored") throw new Error(`upload failed: ${outcome.kind}`);
  return outcome.version;
}

/** Publish a version by number or token, from the panel. */
async function publish(ref: string | number): Promise<Response> {
  const { POST } = await import("../app/api/projects/[slug]/versions/[id]/publish/route");
  return await POST(
    new Request(`http://app/api/projects/${SLUG}/versions/${ref}/publish`, {
      method: "POST",
    }),
    { params: Promise.resolve({ slug: SLUG, id: String(ref) }) },
  );
}

/** Delete a version by number or token, from the panel. */
async function remove(ref: string | number): Promise<Response> {
  const { DELETE } = await import("../app/api/projects/[slug]/versions/[id]/route");
  return await DELETE(
    new Request(`http://app/api/projects/${SLUG}/versions/${ref}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ slug: SLUG, id: String(ref) }) },
  );
}

const SITE = { "index.html": enc.encode("<h1>hi</h1>") };

test("a draft is published by its number and by its token, to the same end", async () => {
  await upload(SITE);
  const first = await publish(1);
  expect(first.status).toBe(200);
  const published = (await first.json()) as { url: string; reviewUrl: string };
  expect(published.url).toBe("https://cake-shop.pages.example");
  // Where remarks are left: the project's own address — there is no separate remarks
  // link any more.
  expect(published.reviewUrl).toBe("https://cake-shop.pages.example/");
  expect((await reload()).activePublicationId).not.toBeNull();

  // The panel holds tokens, not numbers, and reaches the same route with one.
  await upload({ "index.html": enc.encode("<h1>second</h1>") });
  const draft = await findDraft(project.id);
  if (!draft) throw new Error("no draft");
  const second = await publish(draft.token);
  expect(second.status).toBe(200);
  expect((await reload()).activePublicationId).toBe(draft.id);
  expect(
    new TextDecoder().decode(store.buckets.get("sites")?.get("cake-shop/current/index.html")),
  ).toBe("<h1>second</h1>");
});

/** Make one bucket refuse every key's first reads and writes, like a SlowDown burst. */
function throttle(bucket: string, times: number): () => void {
  const objects = store.buckets.get(bucket);
  if (!objects) throw new Error(`no ${bucket} bucket`);
  const realGet = objects.get.bind(objects);
  const realSet = objects.set.bind(objects);
  const seen = new Map<string, number>();
  const refuse = (key: string): void => {
    const count = seen.get(key) ?? 0;
    if (count >= times) return;
    seen.set(key, count + 1);
    throw new Error("Please reduce your request rate.");
  };
  objects.get = (key: string) => {
    refuse(`get:${key}`);
    return realGet(key);
  };
  objects.set = (key: string, value: Uint8Array) => {
    refuse(`set:${key}`);
    return realSet(key, value);
  };
  // A listing walks the whole bucket: its first walks are refused too.
  const realIterator = objects[Symbol.iterator].bind(objects);
  objects[Symbol.iterator] = () => {
    refuse("list");
    return realIterator();
  };
  return () => {
    objects.get = realGet;
    objects.set = realSet;
    objects[Symbol.iterator] = realIterator;
  };
}

test("a draft of many files is published through a throttled storage", async () => {
  const files: Record<string, Uint8Array> = { ...SITE };
  for (let i = 0; i < 40; i++) files[`c/${i}.css`] = enc.encode(`a{}/*${i}*/`);
  await upload(files);
  const undoSources = throttle("sources", 2);
  const undoSites = throttle("sites", 2);
  const res = await publish(1);
  undoSources();
  undoSites();
  expect(res.status).toBe(200);
  expect(
    new TextDecoder().decode(store.buckets.get("sites")?.get("cake-shop/current/c/39.css")),
  ).toBe("a{}/*39*/");
}, 20_000);

test("a read that keeps failing is a storage error, not a raw storage message", async () => {
  await upload(SITE);
  const undo = throttle("sources", 100);
  const res = await publish(1);
  undo();
  expect(res.status).toBe(500);
  const body = (await res.json()) as { error: string };
  expect(body.error).toContain("Storage error");
  expect((await reload()).activePublicationId).toBeNull();
}, 20_000);

test("a refused publish leaves the draft exactly as it was, remarks included", async () => {
  await upload(SITE);
  const version = await publish(1);
  expect(version.status).toBe(200);

  // A second round the chat then breaks: the start page is edited out of the same
  // draft, which is the only way a draft that was uploaded whole can fail to publish.
  await upload({ "index.html": enc.encode("<h1>next</h1>"), "about.html": enc.encode("<h1>about</h1>") });
  const draft = await findDraft(project.id);
  if (!draft) throw new Error("no draft");
  const { deleteFileTool } = await import("@/lib/mcp/file-tools");
  expect((await deleteFileTool(OWNER, SLUG, 2, "index.html")).isError).toBe(false);
  await createThread({ projectId: project.id, publicationId: draft.id, version: draft.version }, account(OWNER), {
    page: "/",
    selector: "h1",
    label: "h1 · «About»",
    body: "Shorter, please",
  });
  const liveBefore = (await reload()).activePublicationId;

  const refused = await publish(2);
  expect(refused.status).toBe(400);
  const { error } = (await refused.json()) as { error: string };
  // Everything in the way, in one answer, closed by what is still true.
  expect(error).toContain("index.html");
  expect(error).toContain("Draft version 2 is unchanged, its address included.");
  // The panel shows this body to the owner, so it says what happened and
  // gives no instruction meant for the agent.
  expect(error).not.toContain("yourself");

  const after = await findDraft(project.id);
  expect(after?.id).toBe(draft.id);
  expect(after?.token).toBe(draft.token);
  expect(after?.version).toBe(2);
  expect(await openThreadCount(project.id)).toBe(1);
  expect((await reload()).activePublicationId).toBe(liveBefore);
});

test("publishing something that is not a draft is refused rather than repeated", async () => {
  await upload(SITE);
  expect((await publish(1)).status).toBe(200);

  const again = await publish(1);
  expect(again.status).toBe(409);
  expect(((await again.json()) as { error: string }).error).toContain("already published");
  expect((await publish(99)).status).toBe(404);
});

test("a built site can be published round after round from the machine that builds it", async () => {
  // A rule keeps a built site from being edited anywhere but where its sources
  // live; publishing must not turn that into "a built project can be published once".
  await upload({ "dist/index.html": enc.encode("<h1>built</h1>"), "src/a.ts": enc.encode("x") }, "dist");
  expect((await publish(1)).status).toBe(200);

  await upload({ "dist/index.html": enc.encode("<h1>rebuilt</h1>"), "src/a.ts": enc.encode("y") }, "dist");
  expect((await publish(2)).status).toBe(200);
  expect(
    new TextDecoder().decode(store.buckets.get("sites")?.get("cake-shop/current/index.html")),
  ).toBe("<h1>rebuilt</h1>");
});

test("discarding the draft loses its edits, not the project's remarks, and leaves the site alone", async () => {
  await upload(SITE);
  expect((await publish(1)).status).toBe(200);
  const live = (await reload()).activePublicationId;

  await upload({ "index.html": enc.encode("<h1>work in progress</h1>") });
  const draft = await findDraft(project.id);
  if (!draft) throw new Error("no draft");
  await createThread({ projectId: project.id, publicationId: draft.id, version: draft.version }, account(OWNER), {
    page: "/",
    selector: "h1",
    label: "h1 · «WIP»",
    body: "not this",
  });

  const res = await remove(draft.token);
  expect(res.status).toBe(200);
  expect((await res.json()) as { wasDraft: boolean }).toMatchObject({ wasDraft: true });

  expect(await findDraft(project.id)).toBeNull();
  // The address stops resolving because the row is gone; the remarks are the
  // project's and stay.
  const rows = await db
    .select()
    .from(schema.publication)
    .where(eq(schema.publication.projectId, project.id));
  expect(rows.map((r) => r.id)).toEqual([live ?? ""]);
  expect(await openThreadCount(project.id)).toBe(1);
  expect((await reload()).activePublicationId).toBe(live);
  expect(
    new TextDecoder().decode(store.buckets.get("sites")?.get("cake-shop/current/index.html")),
  ).toBe("<h1>hi</h1>");

  // The number the discarded draft held is never handed out again.
  await upload(SITE);
  expect((await findDraft(project.id))?.version).toBe(3);
});

test("the live version cannot be deleted while it is live", async () => {
  await upload(SITE);
  expect((await publish(1)).status).toBe(200);
  const res = await remove(1);
  expect(res.status).toBe(409);
  expect(((await res.json()) as { error: string }).error).toContain("live version");
});
