// When a thread's place cannot be worked out: the change of the draft is
// taken as it is, the threads it touched read unplaced, and their place is worked out
// at the next moment that looks — a read of the version or its next change.

import { describe, expect, test } from "bun:test";

import { readFileTool } from "@/lib/mcp/file-tools";
import { createVersionTool } from "@/lib/mcp/version-tools";
import { versionCommentThreads } from "@/lib/review/agent";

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
const REWRITTEN = HOME.replace("Ceramics", "Handmade ceramics");

describe("storage that cannot be read", () => {
  test("does not refuse a file edit of the draft; the pin is worked out on the next read", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);
    await createVersionTool(OWNER, "demo", v1.version);
    const d = await draft();

    fixture.storage().failReads = true;
    await write("index.html", REWRITTEN);
    fixture.storage().failReads = false;

    const file = await readFileTool(OWNER, "demo", d.version, "index.html", 1, 10);
    expect(file.text).toContain("Handmade ceramics");
    expect((await threadNo(d.id, thread.number))?.place).toBeNull();

    // The agent reading the draft's remarks is one of the moments that looks again.
    const [read] = await versionCommentThreads(await demo(), d);
    expect(read).toMatchObject({ placed: true, element: "h1 · «Handmade ceramics»" });
  });

  test("does not stop an empty draft", async () => {
    const v1 = await publishPages({ "index.html": HOME });
    const thread = await remarkOnHeading(v1.id);

    fixture.storage().failReads = true;
    const created = await createVersionTool(OWNER, "demo");
    fixture.storage().failReads = false;

    expect(created.isError).toBe(false);
    expect((await threadNo((await draft()).id, thread.number))?.place).toBeNull();
  });
});
