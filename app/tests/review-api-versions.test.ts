// The widget's surface across versions:
// what the state says about a version, which versions take writes, what can be done
// to an agent's message, and threads without a place.

import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import * as schema from "@/lib/db/schema";
import { createVersionTool } from "@/lib/mcp/version-tools";
import { findVersionByNumber, type VersionRow } from "@/lib/projects/repo";
import { replyToThread } from "@/lib/review/agent-write";
import { handleReviewRequest } from "@/lib/review/api";
import type { ReviewViewer } from "@/lib/review/viewer";

import {
  HOME,
  OWNER,
  demo,
  draft,
  publishPages,
  remarkOnHeading,
  threadNo,
  threadsFixture,
  write,
} from "./helpers/threads-fixture";

const fixture = threadsFixture();

const MEMBER: ReviewViewer = { kind: "member", userId: OWNER, role: "owner" };
const HOST = "demo-v1.pages.example";

/** Call the widget's surface for one version as a same-origin page would. */
async function call(
  version: VersionRow,
  method: string,
  path: string,
  body?: unknown,
  viewer: ReviewViewer = MEMBER,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const req = new Request(`https://${HOST}/_review${path}`, {
    method,
    headers: { host: HOST, origin: `https://${HOST}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const segments = path.split("?")[0]?.replace(/^\//, "").split("/") ?? [];
  const res = await handleReviewRequest(req, segments, version, viewer, await demo());
  if (!res) throw new Error(`nothing answered ${method} ${path}`);
  const text = await res.text();
  return { status: res.status, json: text === "" ? {} : JSON.parse(text) };
}

/** The version with this number as it is stored now. */
async function versionNo(number: number): Promise<VersionRow> {
  const row = await findVersionByNumber((await demo()).id, number);
  if (!row) throw new Error(`no version ${number}`);
  return row;
}

describe("a past version", () => {
  test("says so in its state, and refuses every write with version_closed", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    // A second page: a draft equal to the live version is not published.
    await publishPages({ "index.html": HOME, "about.html": HOME }, v1.version);
    const past = await versionNo(1);

    const state = await call(past, "GET", "/state?page=%2F");
    expect(state.json.actual).toBe(false);
    // Nothing of the threads, and no name issued: the page only sends the reader on
    // to the newer version on the project's address.
    expect(state.json.threads).toBeUndefined();
    expect(state.json.viewer).toBeUndefined();
    expect(state.json.projectLink).toBe("https://demo.birta.orb.local/");

    const writes = [
      await call(past, "POST", "/threads", { page: "/", selector: "h1", label: "h1", body: "x" }),
      await call(past, "POST", `/threads/${thread.id}/messages`, { body: "x" }),
      await call(past, "POST", `/threads/${thread.id}/resolve`, { resolved: true }),
      await call(past, "PATCH", `/messages/${thread.messages[0]?.id}`, { body: "x" }),
      await call(past, "DELETE", `/messages/${thread.messages[0]?.id}`),
    ];
    for (const answer of writes) {
      expect(answer.status).toBe(409);
      expect(answer.json.code).toBe("version_closed");
    }
    expect((await threadNo(past.id, thread.number))?.messages).toHaveLength(1);
    // The same thread still reads on the live version, where it takes writes.
    expect((await call(await versionNo(2), "GET", "/state?page=%2F")).json.threads).toHaveLength(1);
  });

  test("the live version and the draft are both actual", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    expect((await call(await versionNo(1), "GET", "/state?page=%2F")).json.actual).toBe(true);
    expect((await call(await draft(), "GET", "/state?page=%2F")).json.actual).toBe(true);
  });
});

describe("an agent's message", () => {
  /** A live v1 with a remark and the agent's answer in it. */
  async function answered(): Promise<{ v1: VersionRow; messageId: string; threadId: string }> {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await replyToThread(await demo(), {
      userId: OWNER,
      agentName: null,
      thread: thread.number,
      message: "Done",
      state: null,
    });
    const message = (await threadNo(v1.id, thread.number))?.messages[1];
    if (!message) throw new Error("no agent message");
    return { v1, messageId: message.id, threadId: thread.id };
  }

  test("reaches the widget marked as the agent's, with its version", async () => {
    const { v1 } = await answered();
    const state = await call(v1, "GET", "/state?page=%2F");
    const threads = state.json.threads;
    if (!Array.isArray(threads)) throw new Error("no threads");
    expect(threads[0]?.messages[1]).toMatchObject({ agent: true, agentName: null, version: 1, mine: true });
  });

  test("is never edited, not even by its person", async () => {
    const { v1, messageId } = await answered();
    const edit = await call(v1, "PATCH", `/messages/${messageId}`, { body: "Changed" });
    expect(edit.status).toBe(403);
  });

  test("is deleted by its person, and by nobody else", async () => {
    const { v1, messageId } = await answered();
    const other = await call(v1, "DELETE", `/messages/${messageId}`, undefined, { kind: "member", userId: "mate", role: "edit" });
    expect(other.status).toBe(403);
    const own = await call(v1, "DELETE", `/messages/${messageId}`);
    expect(own.status).toBe(200);
  });
});

describe("threads without a place", () => {
  test("come in the state from every page, marked unplaced with the page they seek", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    await write("index.html", "<html><body><p>Handmade in the studio, fired twice a week.</p></body></html>");

    const state = await call(await draft(), "GET", "/state?page=%2Fabout%2F");
    expect(state.json.threads).toMatchObject([
      { number: thread.number, page: null, placed: false, soughtPage: "/" },
    ]);
    // Counted with the rest: an unplaced thread is still open.
    expect(state.json.openCount).toBe(1);
  });

  test("a thread with no place known yet is worked out on the version's first read", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const kept = await remarkOnHeading(v1.id);
    const lost = await remarkOnHeading(v1.id, "About the banner");
    // As a failed placement leaves them: no row on the version at all.
    await fixture.db().delete(schema.reviewPlacement).where(eq(schema.reviewPlacement.publicationId, v1.id));
    await fixture
      .db()
      .update(schema.reviewThread)
      .set({ soughtSelector: "html > body > section > h2", soughtLabel: "h2 · «Banner»" })
      .where(eq(schema.reviewThread.id, lost.id));

    const state = await call(await versionNo(1), "GET", "/state?page=%2F");
    expect(state.json.threads).toMatchObject([
      { number: kept.number, placed: true, page: "/" },
      { number: lost.number, placed: false, page: null },
    ]);
  });

  test("a remark left on the live version is placed on the draft as well", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    const made = await call(await versionNo(1), "POST", "/threads", {
      page: "/",
      selector: "html > body > h1",
      label: "h1 · «Ceramics»",
      body: "Bigger",
    });
    expect(made.status).toBe(200);
    const rows = await fixture
      .db()
      .select()
      .from(schema.reviewPlacement)
      .where(eq(schema.reviewPlacement.publicationId, (await draft()).id));
    expect(rows).toMatchObject([{ placed: true, page: "/", selector: "html > body > h1" }]);
  });
});

describe("live update", () => {
  test("a draft's stamp moves when a file of the draft changes, and only then", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    const first = (await call(await draft(), "GET", "/live")).json.stamp;
    expect(typeof first).toBe("string");
    // Past the in-process hold, so the second answer is a fresh listing.
    await Bun.sleep(600);
    expect((await call(await draft(), "GET", "/live")).json.stamp).toBe(first);
    await write("index.html", HOME.replace("</body>", "<p>new</p></body>"));
    await Bun.sleep(600);
    const moved = (await call(await draft(), "GET", "/live")).json.stamp;
    expect(moved).not.toBe(first);
  });

  test("tabs asking at the same moment share one listing", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    const row = await draft();
    await Bun.sleep(600);
    fixture.storage().listCalls = 0;
    fixture.storage().listDelayMs = 50;
    const answers = await Promise.all([1, 2, 3, 4].map(() => call(row, "GET", "/live")));
    expect(new Set(answers.map((a) => a.json.stamp)).size).toBe(1);
    expect(fixture.storage().listCalls).toBe(1);
  });

  test("a failed listing is not handed to the next asker", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    const row = await draft();
    await Bun.sleep(600);
    fixture.storage().failReads = true;
    // Storage that is down fails the request, as every read of it does.
    await expect(call(row, "GET", "/live")).rejects.toThrow("storage is down");
    fixture.storage().failReads = false;
    expect(typeof (await call(row, "GET", "/live")).json.stamp).toBe("string");
  });

  test("an edit that keeps the size moves the stamp on a store without entity tags", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    fixture.storage().noETag = true;
    await Bun.sleep(600);
    const first = (await call(await draft(), "GET", "/live")).json.stamp;
    await Bun.sleep(600);
    // Same length, other bytes.
    await write("index.html", HOME.replace("Ceramics", "Ceramicz"));
    await Bun.sleep(600);
    expect((await call(await draft(), "GET", "/live")).json.stamp).not.toBe(first);
  });

  test("the publication on the project address is stamped by its id, a past one not at all", async () => {
    // The project address follows its publication: a new one moves the
    // stamp, and the open page reloads into it.
    await publishPages({ "index.html": HOME });
    const v1 = await versionNo(1);
    expect((await call(v1, "GET", "/live")).json.stamp).toBe(`v:${v1.id}`);
    expect((await call(v1, "GET", "/state?page=%2F")).json.draft).toBe(false);
    await publishPages({ "index.html": HOME.replace("Ceramics", "Pottery") });
    expect((await call(v1, "GET", "/live")).json.stamp).toBeNull();
  });

  test("the threads' stamp moves with an agent's answer and a closed thread, for reviewers only", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    const row = await versionNo(1);
    await Bun.sleep(600);
    const first = (await call(row, "GET", "/live")).json.threads;
    expect(typeof first).toBe("string");
    // The state carries the stamp of the threads it sends, so the page starts in step.
    expect((await call(row, "GET", "/state?page=%2F")).json.threadsStamp).toBe(first);
    await Bun.sleep(600);
    expect((await call(row, "GET", "/live")).json.threads).toBe(first);

    await replyToThread(await demo(), { userId: OWNER, agentName: "Birta", thread: thread.number, message: "Done", state: null });
    await Bun.sleep(600);
    const answered = (await call(row, "GET", "/live")).json.threads;
    expect(answered).not.toBe(first);

    expect((await call(row, "POST", `/threads/${thread.id}/resolve`, { resolved: true })).status).toBe(200);
    await Bun.sleep(600);
    expect((await call(row, "GET", "/live")).json.threads).not.toBe(answered);

    // A reader who only views sees no threads, and no stamp of them.
    const viewOnly: ReviewViewer = { kind: "member", userId: "mate", role: "view" };
    expect((await call(row, "GET", "/live", undefined, viewOnly)).json.threads).toBeNull();
  });

  test("the state names the draft and a reader key that is opaque and per reader", async () => {
    await publishPages({ "index.html": HOME });
    await createVersionTool(OWNER, "demo", 1);
    const row = await draft();
    const mine = await call(row, "GET", "/state?page=%2F");
    const mate = await call(row, "GET", "/state?page=%2F", undefined, { kind: "member", userId: "mate", role: "edit" });
    expect(mine.json.draft).toBe(true);
    expect(typeof mine.json.liveKey).toBe("string");
    expect(mine.json.liveKey).not.toBe(mate.json.liveKey);
    expect(String(mine.json.liveKey)).not.toContain(OWNER);
    // The same reader gets the same key every time, so the choice comes back.
    expect((await call(row, "GET", "/state?page=%2F")).json.liveKey).toBe(mine.json.liveKey);
  });
});
