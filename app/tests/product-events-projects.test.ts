import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3 } from "./helpers/mem-s3";
import { startEventRecorder, type EventRecorder } from "./helpers/event-recorder";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Project operations are asked for from the panel's routes and from an agent's tools,
// so this file is mostly about one thing: the same action reports one name and
// differs only in its surface label.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

const OWNER = "u1";

let savedEnv: Map<string, string | undefined>;
let db: TestDb;
let recorder: EventRecorder;

/** Stub the panel session. */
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

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, OWNER, "u1@example.com");
  // Deleting a project clears its storage prefixes; nothing here is about the bytes.
  memS3(newStore());
  recorder = startEventRecorder();
});

afterEach(async () => {
  recorder.stop();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
  restoreS3();
  mock.module("@/lib/auth", () => ({}));
});

/** A create request, as the panel sends it. */
function createRequest(name: string): Request {
  return new Request("http://app/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

test("creating a project from the panel and through an agent reports one name", async () => {
  const { POST } = await import("../app/api/projects/route");
  const { createProjectTool } = await import("@/lib/mcp/create-project-tool");

  mockSession(OWNER);
  expect((await POST(createRequest("From the panel"))).status).toBe(201);
  // The project count is read off the database, so the report lands just after the
  // answer the owner already has.
  await recorder.drain(1);
  expect((await createProjectTool(OWNER, { name: "From an agent" })).isError).toBe(false);
  await recorder.drain(2);

  expect(recorder.names()).toEqual(["project_created", "project_created"]);
  const [panel, agent] = recorder.events;
  expect(panel?.properties.surface).toBe("panel");
  expect(agent?.properties.surface).toBe("agent");
  // Same account either way: one owner's path is one chain, browser or agent.
  expect(panel?.distinct_id).toBe(agent?.distinct_id);
});

test("a creation says how many projects the owner holds afterwards", async () => {
  const { POST } = await import("../app/api/projects/route");
  mockSession(OWNER);

  await POST(createRequest("First"));
  await POST(createRequest("Second"));

  await recorder.drain(2);
  expect(recorder.events.map((e) => e.properties.project_count)).toEqual([1, 2]);
});

test("a refused creation is not a creation", async () => {
  const { POST } = await import("../app/api/projects/route");
  mockSession(OWNER);
  await POST(createRequest("Taken"));
  // Wait the first creation's own report out before clearing, or it lands inside the
  // window this test is about.
  await recorder.drain(1);
  recorder.events.length = 0;

  // The address is frozen by the first project, so this one cannot be created.
  expect((await POST(createRequest("Taken"))).status).toBe(409);
  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});

test("an unidentified caller creates nothing and reports nothing", async () => {
  const { POST } = await import("../app/api/projects/route");
  mockSession(null);

  expect((await POST(createRequest("Nobody"))).status).toBe(401);
  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});

test("renaming reports the same name from the panel and from an agent", async () => {
  await createProject(OWNER, { name: "Cake shop", slug: "cake-shop" });
  const { PATCH } = await import("../app/api/projects/[slug]/route");
  const ctx = { params: Promise.resolve({ slug: "cake-shop" }) };

  const { renameProjectTool } = await import("@/lib/mcp/tools");
  const rename = (name: string): Request =>
    new Request("http://app/api/projects/cake-shop", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });

  mockSession(OWNER);
  expect((await PATCH(rename("Renamed in the panel"), ctx)).status).toBe(200);
  expect((await renameProjectTool(OWNER, "cake-shop", "Renamed by an agent")).isError).toBe(false);

  expect(recorder.names()).toEqual(["project_renamed", "project_renamed"]);
  expect(recorder.events.map((e) => e.properties.surface)).toEqual(["panel", "agent"]);
});

test("an agent tool reports the same names as the routes it mirrors", async () => {
  const { renameProjectTool } = await import("@/lib/mcp/tools");
  const { createProjectTool } = await import("@/lib/mcp/create-project-tool");

  expect((await createProjectTool(OWNER, { name: "Through a chat" })).isError).toBe(false);
  expect((await renameProjectTool(OWNER, "through-a-chat", "Renamed")).isError).toBe(false);

  await recorder.drain(2);
  expect(recorder.names().toSorted()).toEqual(["project_created", "project_renamed"]);
  for (const event of recorder.events) expect(event.properties.surface).toBe("agent");
});

test("deleting a project says whether a site was ever live on it", async () => {
  const published = await createProject(OWNER, { name: "Live", slug: "live" });
  const version = await recordVersion(published.id, null, "", OWNER, 1024);
  await setActivePublication(published.id, version.id);
  await createProject(OWNER, { name: "Never", slug: "never" });
  mockSession(OWNER);
  const { DELETE } = await import("../app/api/projects/[slug]/route");

  const remove = async (slug: string): Promise<number> =>
    (
      await DELETE(new Request(`http://app/api/projects/${slug}`, { method: "DELETE" }), {
        params: Promise.resolve({ slug }),
      })
    ).status;

  expect(await remove("live")).toBe(200);
  expect(await remove("never")).toBe(200);

  expect(recorder.names()).toEqual(["project_deleted", "project_deleted"]);
  expect(recorder.events.map((e) => e.properties.was_published)).toEqual([true, false]);
  // Deleting is a panel capability; an agent has no route to it.
  for (const event of recorder.events) expect(event.properties.surface).toBe("panel");
});
