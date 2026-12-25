// Threads of the project: one thread set for every version,
// untouched by publishing, rolling back and dropping versions, and a place on each
// version that the draft's own edits carry along.

import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import * as schema from "@/lib/db/schema";

import { deleteFileTool } from "@/lib/mcp/file-tools";
import { rollbackTool } from "@/lib/mcp/tools";
import { createVersionTool, deleteVersionTool } from "@/lib/mcp/version-tools";
import { uploadDraftPackage } from "@/lib/publish/upload";
import { placeOnDraftChange, placedVersion } from "@/lib/review/relocate";
import { openThreadCount } from "@/lib/review/repo";
import {
  addMessage,
  createThread,
  deleteMessage,
  deleteThread,
  editMessage,
  setThreadResolved,
} from "@/lib/review/writes";

import {
  HOME,
  OWNER,
  demo,
  draft,
  publishPages,
  remarkOnHeading,
  scopeOf,
  threadNo,
  threadsOn,
  threadsFixture,
  write,
} from "./helpers/threads-fixture";

const fixture = threadsFixture();

const ME = { authorId: OWNER, guestId: null };
const NO_HEADING = "<html><body><p>Handmade in the studio, fired twice a week.</p></body></html>";

describe("one thread set", () => {
  test("a copied draft shows the very threads of its source, pinned where they were", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const open = await remarkOnHeading(v1.id, "Too small");
    const closed = await remarkOnHeading(v1.id, "Wrong colour");
    await setThreadResolved((await demo()).id, closed.id, OWNER, true);

    expect((await createVersionTool(OWNER, "demo", v1.version)).isError).toBe(false);
    const onDraft = await threadsOn((await draft()).id);

    expect(onDraft.map((t) => [t.id, t.resolvedAt !== null])).toEqual([
      [open.id, false],
      [closed.id, true],
    ]);
    expect(onDraft[0]?.place).toEqual({ page: "/", selector: "html > body > h1", label: "h1 · «Ceramics»" });
    expect(onDraft[0]?.messages[0]).toMatchObject({ body: "Too small", version: v1.version });
  });

  test("a reply, an edit and a change of state on the draft read the same on the live version", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    const d = await draft();

    const reply = await addMessage(await scopeOf(d.id), thread.id, ME, "Fixed on the draft");
    if (!reply) throw new Error("no reply");
    await editMessage((await demo()).id, reply.id, "Fixed on the draft, have a look");
    // Closed on the draft, it is closed on the version on the address too.
    await setThreadResolved((await demo()).id, thread.id, OWNER, true);

    const live = await threadNo(v1.id, thread.number);
    expect(live?.messages.map((m) => [m.body, m.version])).toEqual([
      ["Too small", v1.version],
      ["Fixed on the draft, have a look", d.version],
    ]);
    expect(live?.resolvedAt).not.toBeNull();
    expect(await openThreadCount((await demo()).id)).toBe(0);
  });

  test("a thread or a message deleted on one version is gone from all of them", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const gone = await remarkOnHeading(v1.id, "Drop this thread");
    const kept = await remarkOnHeading(v1.id, "Keep this thread");
    const reply = await addMessage(await scopeOf(v1.id), kept.id, ME, "A reply to drop");
    if (!reply) throw new Error("no reply");
    await createVersionTool(OWNER, "demo", v1.version);
    const d = await draft();

    await deleteThread((await demo()).id, gone.id);
    await deleteMessage((await demo()).id, reply.id);

    for (const id of [v1.id, d.id]) {
      expect(await threadNo(id, gone.number)).toBeUndefined();
      expect((await threadNo(id, kept.number))?.messages.map((m) => m.body)).toEqual(["Keep this thread"]);
    }
  });

  test("numbers run through the project and a deleted one is never given again", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const first = await remarkOnHeading(v1.id);
    await deleteThread((await demo()).id, first.id);
    await createVersionTool(OWNER, "demo", v1.version);
    const onDraft = await remarkOnHeading((await draft()).id, "On the draft");
    expect(onDraft.number).toBe(first.number + 1);
  });
});

describe("versions come and go, threads stay", () => {
  test("publishing and rolling back keep every thread as it is", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    // A second page: a draft equal to the live version is not published.
    const v2 = await publishPages({ "index.html": HOME, "about.html": HOME }, v1.version);
    expect((await threadNo(v2.id, thread.number))?.id).toBe(thread.id);

    expect((await rollbackTool(OWNER, "demo", v1.version)).isError).toBe(false);
    const back = await threadNo(v1.id, thread.number);
    expect(back?.id).toBe(thread.id);
    expect(back?.messages).toHaveLength(1);
  });

  test("a discarded draft and a deleted past version take their files, not the threads", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    // A second page: a draft equal to the live version is not published.
    const v2 = await publishPages({ "index.html": HOME, "about.html": HOME }, v1.version);
    await createVersionTool(OWNER, "demo", v2.version);
    const d = await draft();
    const left = await remarkOnHeading(d.id, "Left on the draft");

    expect((await deleteVersionTool(OWNER, "demo", d.version)).isError).toBe(false);
    expect((await deleteVersionTool(OWNER, "demo", v1.version)).isError).toBe(false);

    const kept = await threadNo(v2.id, left.number);
    expect(kept?.messages[0]).toMatchObject({ body: "Left on the draft", version: d.version });
  });
});

describe("a place on each version", () => {
  test("an empty draft has no place for a thread until its element comes back", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo");
    expect((await threadNo((await draft()).id, thread.number))?.place).toBeNull();
    await write("index.html", HOME);
    expect((await threadNo((await draft()).id, thread.number))?.place?.page).toBe("/");
  });

  test("a project with nothing published starts its draft with no threads", async () => {
    await createVersionTool(OWNER, "demo");
    expect(await threadsOn((await draft()).id)).toEqual([]);
  });

  test("a heading rewritten as the remark asked keeps its pin", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    await write("index.html", HOME.replace("Ceramics", "Handmade ceramics"));
    expect((await threadNo((await draft()).id, thread.number))?.place).toMatchObject({
      page: "/",
      label: "h1 · «Handmade ceramics»",
    });
  });

  test("an element moved to another page takes its pin there, and the thread seeks it there", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    await write("about/index.html", "<html><body><main><h1>Ceramics</h1></main></body></html>");
    await write("index.html", NO_HEADING);
    const moved = await threadNo((await draft()).id, thread.number);
    expect(moved?.place?.page).toBe("/about/");
    // A place found on an actual version is what the thread looks for from now on.
    expect(moved?.sought.page).toBe("/about/");
  });

  test("an element taken out leaves the thread unplaced, and it returns with the element", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    await write("index.html", NO_HEADING);
    const lost = await threadNo((await draft()).id, thread.number);
    expect(lost?.place).toBeNull();
    // What it is listed under while unplaced: where it was last seen.
    expect(lost?.sought.page).toBe("/");
    // The live version keeps its pin: its files did not change.
    expect((await threadNo(v1.id, thread.number))?.place?.page).toBe("/");

    await write("index.html", HOME);
    expect((await threadNo((await draft()).id, thread.number))?.place?.page).toBe("/");
  });

  test("an element taken out does not hand its pin to a neighbour of its kind", async () => {
    const page = "<html><body><h2>Prices</h2><p>Per piece.</p><h2>Contact</h2></body></html>";
    const v1 = await publishPages({ "index.html": page });
    const thread = await createThread(await scopeOf(v1.id), ME, {
      page: "/",
      selector: "html > body > h2:nth-of-type(1)",
      label: "h2 · «Prices»",
      body: "Show the prices per set",
    });
    await createVersionTool(OWNER, "demo", v1.version);
    await write("index.html", page.replace("<h2>Prices</h2>", ""));
    expect((await threadNo((await draft()).id, thread.number))?.place).toBeNull();
    // Neither on the next edit, while it is looked for again.
    await write("index.html", page.replace("<h2>Prices</h2>", "").replace("Per piece.", "Per piece or set."));
    const still = await threadNo((await draft()).id, thread.number);
    expect(still?.place).toBeNull();
    expect(still?.sought.label).toBe("h2 · «Prices»");
  });

  test("a deleted page unplaces the threads on it", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    await write("other.html", "<html><body><p>Keep the draft publishable</p></body></html>");
    const d = await draft();
    expect((await deleteFileTool(OWNER, "demo", d.version, "index.html")).isError).toBe(false);
    expect((await threadNo(d.id, thread.number))?.place).toBeNull();
  });

  test("a place on a published version is settled once and stays", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await publishPages({ "index.html": NO_HEADING }, v1.version);
    // The element went on v2; v1 still has it where it was left.
    expect((await threadNo(v1.id, thread.number))?.place?.page).toBe("/");
  });
});

describe("what a thread looks for", () => {
  test("a copied draft's pins become what its threads seek", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    // As a version that was actual meanwhile would leave it: seeking something else.
    await fixture
      .db()
      .update(schema.reviewThread)
      .set({ soughtPage: "/gone/", soughtSelector: "html > body > h2", soughtLabel: "h2 · «Gone»" })
      .where(eq(schema.reviewThread.id, thread.id));
    await createVersionTool(OWNER, "demo", v1.version);
    expect((await threadNo((await draft()).id, thread.number))?.sought).toEqual({
      page: "/",
      selector: "html > body > h1",
      label: "h1 · «Ceramics»",
    });
  });

  test("a version rolled back to leads again with its own pins", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    const v2 = await publishPages({ "index.html": HOME.replace("Ceramics", "Stoneware") }, v1.version);
    expect((await threadNo(v2.id, thread.number))?.sought.label).toBe("h1 · «Stoneware»");
    expect((await rollbackTool(OWNER, "demo", v1.version)).isError).toBe(false);
    expect((await threadNo(v1.id, thread.number))?.sought.label).toBe("h1 · «Ceramics»");
  });
});

describe("a folder upload", () => {
  const enc = new TextEncoder();

  /** Fill the draft with a folder holding one start page. */
  async function upload(html: string): Promise<void> {
    const outcome = await uploadDraftPackage(await demo(), { "site/index.html": enc.encode(html) }, "site", null, OWNER);
    expect(outcome.kind).toBe("stored");
  }

  test("a draft that appears from an upload carries the live pins by what changed", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await upload(HOME.replace("Ceramics", "Stoneware"));
    expect((await threadNo((await draft()).id, thread.number))?.place?.label).toBe("h1 · «Stoneware»");
  });

  test("a new draft whose base pages could not be read looks for every pin on itself", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo");
    await write("other.html", NO_HEADING);
    const d = await draft();
    // A draft that has just appeared, with none of its own places yet.
    await fixture.db().delete(schema.reviewPlacement).where(eq(schema.reviewPlacement.publicationId, d.id));
    await placeOnDraftChange(placedVersion(await demo(), d), v1.id, null, new Map());
    // The page with the pin is not on the draft: the thread is unplaced there, not
    // left standing on the live version's place.
    expect((await threadNo(d.id, thread.number))?.place).toBeNull();
  });

  test("an upload without the element unplaces it, and the next one brings the pin back", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await upload(NO_HEADING);
    expect((await threadNo((await draft()).id, thread.number))?.place).toBeNull();
    await upload(HOME);
    expect((await threadNo((await draft()).id, thread.number))?.place?.page).toBe("/");
  });
});
