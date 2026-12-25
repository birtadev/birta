// What an agent gets from a version's remarks, and what it is refused.
// The assertions here are about what the reading carries and about the boundary —
// whose versions answer.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { versionCommentsText } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import { listVersionCommentsTool } from "@/lib/mcp/review-tools";
import {
  createProject,
  findActiveProjectBySlug,
  type VersionRow,
} from "@/lib/projects/repo";
import { versionCommentThreads } from "@/lib/review/agent";
import {
  addMessage,
  createThread,
  editMessage,
  setThreadResolved,
  type WriteScope,
} from "@/lib/review/writes";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { makeEnvHelpers } from "./helpers/env";
import { account } from "./helpers/review";
import { recordVersion } from "./helpers/versions";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let version: VersionRow;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "stranger", "stranger@example.com");
  const project = await createProject("owner", { name: "Cake", slug: "cake" });
  version = await recordVersion(project.id, null, "", "owner", 1024);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

/** Where a write on the version under test lands. */
function scope(): WriteScope {
  return { projectId: version.projectId, publicationId: version.id, version: version.version };
}

/** The version's threads as the agent is given them. */
async function agentThreads(): ReturnType<typeof versionCommentThreads> {
  const project = await findActiveProjectBySlug("cake");
  if (!project) throw new Error("no project");
  return versionCommentThreads(project, version);
}

/** One open thread with two messages, and one that has been closed. */
async function seedRemarks(): Promise<void> {
  const first = await createThread(scope(), account("owner"), {
    page: "/",
    selector: "html > body > h1",
    label: "h1 · «Ceramics»",
    body: "Headline runs to three lines",
  });
  await addMessage(scope(), first.id, account("owner"), "And the subtitle is the same size");
  const second = await createThread(scope(), account("owner"), {
    page: "/pricing/",
    selector: "html > body > main > a",
    label: "a · «Book»",
    body: "Move the button up",
  });
  await setThreadResolved(version.projectId, second.id, "owner", true);
}

describe("what the agent reads", () => {
  test("every thread comes with its place, its state and its messages", async () => {
    await seedRemarks();
    const threads = await agentThreads();
    expect(threads).toHaveLength(2);
    expect(threads[0]).toMatchObject({
      number: 1,
      page: "/",
      element: "h1 · «Ceramics»",
      resolved: false,
    });
    expect(threads[0]?.messages).toHaveLength(2);
    expect(threads[0]?.messages[0]?.author).toBe("owner");
    expect(threads[1]?.resolved).toBe(true);
  });

  test("the rendered answer names the numbers, the pages and how to answer", async () => {
    await seedRemarks();
    const text = versionCommentsText("version 1", await agentThreads());
    expect(text).toContain("#1 — open — page / — h1 · «Ceramics»");
    expect(text).toContain("#2 — resolved — page /pricing/");
    expect(text).toContain("Headline runs to three lines");
    expect(text).toContain("2 thread(s), 1 still open");
    // Each message carries the version it was left on.
    expect(text).toContain("owner · v1 · ");
    expect(text).toContain("call reply_to_thread with its number");
  });

  test("a remark's element change reaches the agent whole, and a remark without one has none", async () => {
    await seedRemarks();
    await createThread(scope(), account("owner"), {
      page: "/",
      selector: "html > body > h1",
      label: "h1 · «Ceramics»",
      body: "",
      change: { text: "Handmade", style: [{ name: "font-size", value: "48px" }] },
    });
    const threads = await agentThreads();
    expect(threads[0]?.messages[0]?.change).toBeUndefined();
    expect(threads[2]?.messages[0]).toMatchObject({
      body: "",
      change: { text: "Handmade", style: [{ name: "font-size", value: "48px" }] },
    });
    const text = versionCommentsText("version 1", threads);
    expect(text).toContain("      style: font-size = 48px");
  });

  test("a remark whose words were edited away still gives the agent its change", async () => {
    const thread = await createThread(scope(), account("owner"), {
      page: "/",
      selector: "html > body > h1",
      label: "h1 · «Ceramics»",
      body: "Shorter",
      change: { text: "Handmade" },
    });
    const first = thread.messages[0];
    if (first === undefined) throw new Error("unreachable");
    await editMessage(version.projectId, first.id, "");
    const threads = await agentThreads();
    expect(threads[0]?.messages[0]).toMatchObject({ body: "", edited: true, change: { text: "Handmade" } });
    const text = versionCommentsText("version 1", threads);
    expect(text).toContain("(edited)");
    expect(text).toContain("        | Handmade");
    expect(text).not.toContain("Shorter");
  });

  test("a version nobody marked up says so, and nothing more", async () => {
    expect(versionCommentsText("version 1", [])).toBe("No comments on version 1.");
  });
});

describe("the chat surface", () => {
  test("a version is read by its number, and a draft reads like any other", async () => {
    await seedRemarks();
    const answer = await listVersionCommentsTool("owner", "cake", version.version);
    expect(answer.isError).toBe(false);
    expect(answer.text).toContain("Comments on version 1");
    expect(answer.text).toContain("#2 — resolved");
  });

  test("an unknown number is refused with what to do next", async () => {
    const answer = await listVersionCommentsTool("owner", "cake", 99);
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("list_versions");
  });

  test("someone else's project is not readable", async () => {
    const answer = await listVersionCommentsTool("stranger", "cake", version.version);
    expect(answer.isError).toBe(true);
  });
});
