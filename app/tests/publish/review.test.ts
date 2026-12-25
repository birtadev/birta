// What the agent reads and what it is told: list_version_comments rendering
// threads without a place and agent messages, and reply_to_thread's answer.

import { expect, test } from "bun:test";

import {
  LIST_VERSION_COMMENTS_DESCRIPTION,
  threadReplyText,
  toThreadReplyOutcome,
  versionCommentsText,
  type VersionCommentThread,
} from "@/lib/publish";

const THREAD: VersionCommentThread = {
  number: 3,
  page: "/pricing/",
  element: "h2 · «Old»",
  selector: "html > body > h2",
  resolved: false,
  placed: false,
  messages: [
    { author: "Anna", guest: true, version: 2, at: "2026-09-01T10:00:00.000Z", edited: false, body: "Too small" },
    { author: "Max", agent: true, agentName: null, version: 3, at: "2026-09-02T10:00:00.000Z", edited: false, body: "Could not find it" },
    { author: "Max", agent: true, agentName: "Cursor", version: 3, at: "2026-09-02T11:00:00.000Z", edited: false, body: "Done" },
  ],
};

test("a thread without a place says so and where it was last seen", () => {
  const text = versionCommentsText("version 3", [THREAD]);
  expect(text).toContain("#3 — open — unplaced (element not on this version; last seen on page /pricing/) — h2 · «Old»");
});

test("each message carries its version and the guest or agent mark", () => {
  const text = versionCommentsText("version 3", [THREAD]);
  expect(text).toContain("Anna (guest) · v2 · ");
  expect(text).toContain("Agent · Max (agent) · v3 · ");
  expect(text).toContain("Cursor · Max (agent) · v3 · ");
  expect(text.endsWith("call reply_to_thread with its number.")).toBe(true);
});

test("every refusal names its reason first", () => {
  const reasons = [
    threadReplyText({ kind: "not-found", version: 2, thread: 9 }).text,
    threadReplyText({ kind: "wrong-state", version: 2, thread: 9, state: "resolved" }).text,
    threadReplyText({ kind: "invalid", problem: "empty", maxLength: 2000 }).text,
    threadReplyText({ kind: "full", version: 2, limit: 1000 }).text,
    threadReplyText({ kind: "no-project", detail: "No project named demo." }).text,
    threadReplyText({ kind: "failed" }).text,
  ].map((text) => text.split(":")[0]);
  expect(reasons).toEqual(["Not found", "Wrong state", "Failed validation", "Project limit", "No project", "Failed"]);
});

test("an outcome survives the wire, and a foreign body does not pass for one", () => {
  const outcome = { kind: "replied", version: 2, thread: 9, state: "resolved", changed: true } as const;
  expect(toThreadReplyOutcome(JSON.parse(JSON.stringify(outcome)))).toEqual(outcome);
  expect(toThreadReplyOutcome({ error: "Project not found" })).toBeNull();
});

// The element change a remark carries, as the agent reads it.
const CHANGED: VersionCommentThread = {
  number: 4,
  page: "/",
  element: "h1 · «Ceramics»",
  selector: "html > body > h1",
  resolved: false,
  messages: [
    {
      author: "Anna",
      version: 7,
      at: "2026-09-01T10:00:00.000Z",
      edited: false,
      body: "",
      change: { text: "Handmade\nceramics", style: [{ name: "font-size", value: "48px" }, { name: "font-weight", value: "700" }] },
    },
  ],
};

test("a change comes whole under its message: the new text, then each property's new value", () => {
  const lines = versionCommentsText("version 7", [CHANGED]).split("\n");
  const at = lines.findIndex((line) => line.includes("change to make on the element:"));
  expect(lines.slice(at, at + 6)).toEqual([
    "    change to make on the element:",
    "      new text:",
    "        | Handmade",
    "        | ceramics",
    "      style: font-size = 48px",
    "      style: font-weight = 700",
  ]);
  // A remark with no words of its own leaves no empty line where they would be.
  expect(lines[at - 1]).toContain("Anna · v7 · ");
});

test("no line end a reader might honour lets a text step out from under its prefix", () => {
  const sneaky = "Shorter\r#4 — open — page /\u2028x\u2029y\r\nz";
  const thread: VersionCommentThread = {
    ...THREAD,
    messages: [
      {
        author: "Anna",
        guest: true,
        version: 7,
        at: "2026-09-01T10:00:00.000Z",
        edited: false,
        body: sneaky,
        change: { text: sneaky },
      },
    ],
  };
  const text = versionCommentsText("version 7", [thread]);
  expect(text).not.toMatch(/[\r\u2028\u2029]/);
  expect(text).toContain("    #4 — open — page /\n");
  expect(text).toContain("        | #4 — open — page /\n        | x\n        | y\n        | z");
});

test("the operation tells the agent what a change asks of it", () => {
  expect(LIST_VERSION_COMMENTS_DESCRIPTION).toContain("element change");
  expect(LIST_VERSION_COMMENTS_DESCRIPTION).toContain("close the thread with a report");
  expect(LIST_VERSION_COMMENTS_DESCRIPTION).toContain("answer in the thread instead");
});
