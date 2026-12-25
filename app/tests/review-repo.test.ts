// Storage rules for review threads against a real (pglite) database:
// what a thread number promises, what deleting a message does, and what happens to
// remarks when a version or the project goes away.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import {
  createProject,
  deletePublication,
  softDeleteProject,
  type VersionRow,
} from "@/lib/projects/repo";
import { findPublicationByToken } from "@/lib/projects/version-lookup";
import { findMessage, findThread, firstMessageId, listThreads, messageCount, openThreadCount } from "@/lib/review/repo";
import {
  addMessage,
  createThread,
  deleteMessage,
  deleteThread,
  deleteThreadsForProject,
  editMessage,
  setThreadResolved,
  type WriteScope,
} from "@/lib/review/writes";

import { makeEnvHelpers } from "./helpers/env";
import { account } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const ENV = { SITE_BASE_DOMAIN: "pages.example" };
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let projectId: string;
let version: VersionRow;
let other: VersionRow;
let foreign: VersionRow;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  const project = await createProject("owner", { name: "Cake", slug: "cake" });
  projectId = project.id;
  version = await recordVersion(project.id, "first", "", "owner", 1024);
  other = await recordVersion(project.id, "second", "", "owner", 1024);
  const elsewhere = await createProject("owner", { name: "Pie", slug: "pie" });
  foreign = await recordVersion(elsewhere.id, "third", "", "owner", 1024);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

/** Where a write on this version lands. */
function scope(on: VersionRow): WriteScope {
  return { projectId: on.projectId, publicationId: on.id, version: on.version };
}

/** The project's threads as they read on the first version. */
async function threads(): ReturnType<typeof listThreads> {
  return listThreads(projectId, version.id);
}

/** The common case: one remark on one element. */
async function remark(on: VersionRow, body = "Shorten the headline"): ReturnType<typeof createThread> {
  return createThread(scope(on), account("owner"), {
    page: "/",
    selector: "html > body > h1",
    label: "h1 · «Ceramics»",
    body,
  });
}

describe("thread numbering", () => {
  test("numbers run through the whole project and start at one", async () => {
    const first = await remark(version);
    const second = await remark(version);
    expect(first.number).toBe(1);
    expect(second.number).toBe(2);
    // One count per project: the thread is the project's, whichever
    // version it was left on.
    expect((await remark(other)).number).toBe(3);
  });

  test("a deleted thread never gives its number back", async () => {
    const first = await remark(version);
    const second = await remark(version);
    await deleteThread(projectId, second.id);
    const third = await remark(version);
    expect(third.number).toBe(3);
    const live = await threads();
    expect(live.map((t) => t.number)).toEqual([first.number, third.number]);
  });
});

describe("messages", () => {
  test("a thread reads in the order it was written, signed by its author", async () => {
    const thread = await remark(version, "Too long");
    await addMessage(scope(version), thread.id, account("owner"), "And the subtitle");
    const [stored] = await threads();
    expect(stored?.messages.map((m) => m.body)).toEqual(["Too long", "And the subtitle"]);
    expect(stored?.messages[0]?.author).toBe("owner");
  });

  test("an account without a name signs with its email", async () => {
    await db.insert((await import("@/lib/db/schema")).user).values({
      id: "nameless",
      name: "",
      email: "nameless@example.com",
    });
    const thread = await remark(version);
    await addMessage(scope(version), thread.id, account("nameless"), "and the footer");
    const [stored] = await threads();
    expect(stored?.messages[1]?.author).toBe("nameless@example.com");
  });

  test("editing stamps the message without moving it", async () => {
    const thread = await remark(version);
    const first = thread.messages[0];
    if (!first) throw new Error("a new thread always carries its first message");
    const editedAt = await editMessage(projectId, first.id, "Shorter, please");
    const [stored] = await threads();
    expect(stored?.messages[0]?.body).toBe("Shorter, please");
    // The stamp handed back is the one the row got, not the caller's own clock.
    expect(editedAt).not.toBeNull();
    expect(stored?.messages[0]?.editedAt?.toISOString()).toBe(editedAt?.toISOString());
  });

  test("deleting a reply leaves the thread; deleting the first ends it", async () => {
    const thread = await remark(version);
    const reply = await addMessage(scope(version), thread.id, account("owner"), "Also the button");
    if (!reply) throw new Error("the thread is live, so the reply must land");
    expect(await firstMessageId(thread.id)).toBe(thread.messages[0]!.id);

    await deleteMessage(projectId, reply.id);
    expect((await threads())[0]?.messages).toHaveLength(1);

    await deleteThread(projectId, thread.id);
    expect(await threads()).toHaveLength(0);
    expect(await findThread(projectId, thread.id)).toBeNull();
  });
});

describe("scoping", () => {
  test("a message is not editable or deletable through another project", async () => {
    const thread = await remark(version);
    const first = thread.messages[0];
    if (!first) throw new Error("a new thread always carries its first message");

    expect(await editMessage(foreign.projectId, first.id, "from the wrong project")).toBeNull();
    await deleteMessage(foreign.projectId, first.id);

    const [stored] = await threads();
    expect(stored?.messages).toHaveLength(1);
    expect(stored?.messages[0]?.body).toBe(first.body);
  });

  test("a reply to a thread that has just gone lands nowhere", async () => {
    const thread = await remark(version);
    await deleteThread(projectId, thread.id);
    // Inserted anyway it would be a row no reader returns and no delete reaches.
    expect(await addMessage(scope(version), thread.id, account("owner"), "too late")).toBeNull();
    expect(await messageCount(projectId)).toBe(0);
  });

  test("closing a thread that is gone reports the miss instead of claiming success", async () => {
    const thread = await remark(version);
    await deleteThread(projectId, thread.id);
    expect(await setThreadResolved(projectId, thread.id, "owner", true)).toBe("missing");
  });

  test("a thread of another project does not resolve", async () => {
    const thread = await remark(version);
    expect(await findThread(foreign.projectId, thread.id)).toBeNull();
    expect(await findMessage(foreign.projectId, thread.messages[0]!.id)).toBeNull();
  });

  test("a remark left on one version reads on the others, placed only where it was left", async () => {
    const thread = await remark(version);
    const [there] = await listThreads(projectId, other.id);
    expect(there?.id).toBe(thread.id);
    // No place worked out on the other version yet: it reads unplaced.
    expect(there?.place).toBeNull();
    expect(there?.sought.page).toBe("/");
    expect(await listThreads(foreign.projectId, foreign.id)).toHaveLength(0);
  });
});

describe("counts", () => {
  test("resolving takes a thread out of the open count and reopening puts it back", async () => {
    const thread = await remark(version);
    await remark(version);
    expect(await openThreadCount(projectId)).toBe(2);

    await setThreadResolved(projectId, thread.id, "owner", true);
    expect(await openThreadCount(projectId)).toBe(1);

    await setThreadResolved(projectId, thread.id, "owner", false);
    expect(await openThreadCount(projectId)).toBe(2);
  });

  test("closing a thread that was just deleted changes nothing", async () => {
    const thread = await remark(version);
    await deleteThread(projectId, thread.id);
    // The caller looked it up a moment ago; in between it went. Stamping the tombstone
    // resolved would leave a row the placement rule says cannot exist.
    await setThreadResolved(projectId, thread.id, "owner", true);
    expect(await openThreadCount(projectId)).toBe(0);
    expect(await threads()).toHaveLength(0);
  });

  test("the cap counts the project's messages, not threads, on every version", async () => {
    const thread = await remark(version);
    await remark(other);
    await addMessage(scope(version), thread.id, account("owner"), "one more");
    expect(await messageCount(projectId)).toBe(3);
    await deleteThread(projectId, thread.id);
    expect(await messageCount(projectId)).toBe(1);
  });
});

describe("lifetime", () => {
  test("deleting a version keeps the project's remarks, the ones left on it too", async () => {
    const thread = await remark(version);
    await deletePublication(version.id);
    const [kept] = await listThreads(projectId, other.id);
    expect(kept?.id).toBe(thread.id);
    expect(kept?.messages[0]?.version).toBe(version.version);
  });

  test("deleting the project's threads leaves no message behind", async () => {
    await remark(version);
    await remark(other);
    await deleteThreadsForProject(projectId);
    expect(await threads()).toHaveLength(0);
    expect(await messageCount(projectId)).toBe(0);
  });

  test("deleting the author's account takes the threads with it, not just their words", async () => {
    await remark(version);
    const schema = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    // The author is the project's owner, so the whole chain goes: without that a
    // thread would survive its messages and no one could ever clear the pin.
    await db.delete(schema.user).where(eq(schema.user.id, "owner"));
    expect(await threads()).toHaveLength(0);
    expect(await openThreadCount(projectId)).toBe(0);
  });

  test("a deleted project stops answering at its version address", async () => {
    await remark(version);
    const hit = await findPublicationByToken(version.token);
    // Non-null: the version was created in this test's setup.
    await softDeleteProject(hit!.project.id);
    expect(await findPublicationByToken(version.token)).toBeNull();
  });
});
