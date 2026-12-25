import { expect, test } from "bun:test";

import {
  DRAFT_HANDOVER_PHRASES,
  deletedVersionText,
  draftLabel,
  openRemarksLine,
  projectAddressNote,
  type DraftEntry,
} from "@/lib/publish";

const DRAFT: DraftEntry = {
  id: "tok-8",
  number: 8,
  previewUrl: "http://tok-8.pages.example",
  description: "Rewrote the first screen",
  fromPackage: true,
  fromVersion: null,
  author: null,
  editedAt: "2026-08-27T10:15:00Z",
};

test("the draft line says it is not live and carries no address to hand over", () => {
  const line = draftLabel(DRAFT);
  expect(line).toContain("version 8 — DRAFT (uploaded from the project folder)");
  expect(line).toContain("Rewrote the first screen");
  expect(line).toContain("last edited 2026-08-27 10:15 UTC");
  // The remarks are the project's, counted once above the history.
  expect(line).not.toContain("open remark");
  // The whole point of the round: what the owner sees at the project address has not
  // moved. Said so that it also holds for a project that has never published.
  // The draft is the agent's workspace, so its address is not printed.
  expect(line).toContain("Not live: the project address goes on serving the last published version");
  expect(line).toContain("opens nothing at all until there is one");
  expect(line).toContain("publish_version 8");
  expect(line).toContain("Who opens that address is the project's access setting");
  expect(line).toContain("never give it out");
  expect(line).not.toContain("http://tok-8.pages.example");
  for (const phrase of DRAFT_HANDOVER_PHRASES) expect(line).not.toMatch(phrase);
});

test("the draft line names where its content came from, and skips what is absent", () => {
  const copied = draftLabel({
    ...DRAFT,
    description: null,
    fromPackage: false,
    fromVersion: 7,
    editedAt: null,
  });
  expect(copied).toContain("version 8 — DRAFT (created from version 7)");
  expect(copied).not.toContain("last edited");
  expect(copied).not.toContain("open remark");
  const scratch = draftLabel({ ...DRAFT, fromPackage: false, fromVersion: null });
  expect(scratch).toContain("created from scratch");
});

test("the draft line names who opened it when that is somebody else", () => {
  expect(draftLabel({ ...DRAFT, author: "anna@mail.com" })).toContain("by anna@mail.com");
  expect(draftLabel(DRAFT)).not.toContain(" — by ");
});

// --- the project's remarks, as the agent is told about them ----------

test("the open count is one line for the project, and nothing when all is closed", () => {
  expect(openRemarksLine(3)).toBe("3 open remark(s) on this project — read them with list_version_comments.");
  expect(openRemarksLine(0)).toBeNull();
});

test("the project address is handed over by what it is for, and points at who it opens for", () => {
  const note = projectAddressNote("https://cake-shop.birta.site");
  expect(note).toContain("the live site, and where remarks are marked");
  // Who opens it is the project's general access, not something the note can promise — so
  // it sends the agent to the settings rather than guessing.
  expect(note).toContain("project_settings");
  expect(note.endsWith("https://cake-shop.birta.site")).toBe(true);
});

test("a discarded draft is said to leave the project's remarks in place", () => {
  expect(deletedVersionText(8, true)).toContain("The project's remarks stay, including those left on this draft.");
  expect(deletedVersionText(3, false)).toBe("Deleted version 3. The live site is unchanged.");
});
