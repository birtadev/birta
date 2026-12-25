// The draft as an agent sees it: the history line that
// describes it, what publishing or discarding it answers, and the two read-only looks
// into a version's files. One shape and one rendering, so the same draft reads the
// same whether the owner asked from a chat or from a coding agent.

import { utcStamp } from "./http";

/** The project's open draft, as every surface describes it. */
export interface DraftEntry {
  // The version's token — its address is built from this; agents address it by number.
  id: string;
  number: number;
  previewUrl: string;
  description: string | null;
  // Where its content came from: an uploaded folder, a copy of a version, or nothing.
  fromPackage: boolean;
  fromVersion: number | null;
  // Who opened it, carried only in a shared project.
  author: string | null;
  editedAt: string | null;
}

/** Where a draft's content came from, said in one phrase. */
function draftOrigin(draft: DraftEntry): string {
  if (draft.fromPackage) return "uploaded from the project folder";
  if (draft.fromVersion !== null) return `created from version ${draft.fromVersion}`;
  return "created from scratch";
}

/**
 * The draft's history line: what it holds, when it last changed, and the fact that none
 * of it is live until it is published. It carries no address: the draft is the agent's
 * own workspace for grouping edits, never something handed to a person, and an address
 * printed here is one an agent would pass on.
 */
export function draftLabel(draft: DraftEntry): string {
  const note = draft.description === null ? "" : ` — ${draft.description}`;
  const by = draft.author === null ? "" : ` — by ${draft.author}`;
  const edited = draft.editedAt === null ? "" : `  last edited ${utcStamp(draft.editedAt)}\n`;
  return (
    `version ${draft.number} — DRAFT (${draftOrigin(draft)})${note}${by}\n` +
    edited +
    `  Not live: ${NOTHING_LIVE_YET}. ${publishWhenReadyNote(draft.number)}\n` +
    `  ${draftWorkspaceNote()}`
  );
}

/**
 * The project's open remarks in its history, or null when there are none: one number
 * for the project, since a thread is the same on every version.
 */
export function openRemarksLine(count: number): string | null {
  if (count === 0) return null;
  return `${count} open remark(s) on this project — read them with list_version_comments.`;
}

/**
 * What the project address serves while a draft is worked on.
 * One sentence for every surface, and it has to hold for a project that has never
 * published anything: "the published site" would be the first thing a first-time owner
 * is told that is not true, and an agent would repeat it.
 */
export const NOTHING_LIVE_YET =
  "the project address goes on serving the last published version, and opens nothing at all " +
  "until there is one";

/**
 * Every way an earlier flow was worded: publication waiting on the owner's
 * word. It lives beside the texts it must not creep back into, because that is where
 * someone rewording them will see it — the tool descriptions, the answers and the
 * documentation are asserted against this list.
 *
 * It is an anti-revert guard and nothing more: a list of sentences this change deleted,
 * not a test of the invariant. A new way to say "ask the owner first" passes it, and the
 * sanctioned hold-back ("publish once they say go") has to pass it — the two cannot be
 * told apart by a regex. Whoever writes a new phrasing of the old flow adds it here.
 */
export const WAITING_FOR_OWNER_PHRASES: readonly RegExp[] = [
  /only once (they|the owner) ha(ve|s) said it is good/i,
  /once the owner has said it is good/i,
  /when they say it is good/i,
  /publish (it )?by number once they approve/i,
  /give the owner that address and wait/i,
  // One sweep runs over rendered markup, where an apostrophe comes back escaped.
  /wait for (their|the owner(?:'|&#x27;|&apos;|\u2019)s) (reply|approval|word)/i,
];

/**
 * The default path in one sentence: the agent publishes once the edits are
 * done. Publishing only makes the version current at the project address; who opens that
 * address is the project's access setting, so the sentence says so instead of
 * calling the result public — a model told a publish exposes the site hesitates and hands
 * out the draft instead. It does not tell the agent to skip asking: the ChatGPT store
 * review rejects tool texts that talk a model past the client's confirmation.
 */
export function publishWhenReadyNote(version: number | null): string {
  // A surface that did not get a number back still has to hear the default path; the
  // tool name alone is enough to act on.
  const numbered = version === null ? "" : ` ${version}`;
  return (
    `When the edits the owner asked for are done, publish with publish_version${numbered}: it ` +
    "becomes the current version at the project address (and its domain). Who opens that " +
    "address is the project's access setting (project_settings), not the publish. That answer " +
    "is where you get the address to give the owner."
  );
}

/**
 * What the draft is to the agent: its own workspace for
 * grouping edits into one version. Its address never goes to a person — "show me first"
 * is a publish, since the access setting decides who sees it, and "don't publish yet"
 * keeps the edits here without a link.
 */
export function draftWorkspaceNote(): string {
  return (
    "The draft is your workspace for grouping edits into one version. Its address is not for " +
    "people: never give it out. If the owner asked not to publish yet, keep the edits here, tell " +
    "them what the draft holds, and publish when they say so. If they want to look first, " +
    "publish: who sees it is the project's access setting."
  );
}

/**
 * Every way the texts used to offer the draft to a person or call a publish public.
 * Like WAITING_FOR_OWNER_PHRASES, an anti-revert guard over the sentences this change
 * deleted: the agent's texts and the docs are asserted against it.
 */
export const DRAFT_HANDOVER_PHRASES: readonly RegExp[] = [
  /give them the (review|draft(?:'|&#x27;|&apos;|\u2019)?s?) address/i,
  /hand (the owner|them) (that|the draft(?:'|&#x27;|&apos;|\u2019)?s?) address/i,
  /draft(?:'|&#x27;|&apos;|\u2019)s own address/i,
  /asked to (see|look at) (it|the work|the draft) before it goes live/i,
  /open to anyone on the internet/i,
  /live public site/i,
];

/** Why a version number has no draft behind it. */
export type NothingToPublish = "no-such-version" | "not-a-draft" | "already-published";

/**
 * What to say when a publish finds no draft behind the number.
 * The panel prints it to the owner and the tool prints it to an agent, so it
 * states the observable fact and names no actor: the server cannot tell a draft the
 * owner discarded from a number that never existed, and "the owner did it" would be a
 * guess passed on as news. Each case closes on the live site being untouched, because
 * that is what the reader asks next.
 */
export function nothingToPublishText(kind: NothingToPublish, version: number | null): string {
  const unchanged = "Nothing was published and the live site is unchanged.";
  switch (kind) {
    // A caller can address a version by something that is not a number at all, and that
    // string has no place in the sentence: it is the caller's own text, not a fact.
    case "no-such-version":
      return version === null
        ? `No such version in this project, so there is no draft to publish. ${unchanged}`
        : `No version ${version} in this project, so there is no draft to publish under that number. ${unchanged}`;
    case "not-a-draft":
      return `Version ${version} is not a draft, so there is nothing to publish. ${unchanged}`;
    // Something was published here, just not by this call — saying "nothing was
    // published" would read as a denial of the version that is live.
    case "already-published":
      return (
        `Version ${version} is already published and live, so there is no draft left to publish. ` +
        "This call changed nothing and the live site is unchanged."
      );
  }
}

/**
 * The refusal a draft gets when it does not pass the checks — the whole list at
 * once, closed by what is still true: the draft is exactly as it was, so it can be
 * fixed and published again. Worded once, because the agent's tool and the panel
 * refuse the same draft for the same reasons — the panel prints it to the owner — so it
 * addresses nobody in particular. Whose job the fix is (the agent's) is
 * said where only the agent reads it, in the publish tool's own description.
 */
export function publishRejectionText(version: number, problems: string[]): string {
  return [
    `The draft can't be published (${problems.length} blocking issue(s)):`,
    ...problems.map((problem) => `- ${problem}`),
    `Fix these in the draft and publish again. Draft version ${version} is unchanged, its ` +
      "address included.",
  ].join("\n");
}

/**
 * What a deleted version costs. A draft is a
 * round of edits thrown away, and a published version leaving the history is not
 * that; either way the live site does not move, and the remarks are the project's
 * and stay.
 */
export function deletedVersionText(version: number, wasDraft: boolean): string {
  return wasDraft
    ? `Deleted draft version ${version}; its edits are gone. The project's remarks stay, ` +
        "including those left on this draft. The live site is unchanged."
    : `Deleted version ${version}. The live site is unchanged.`;
}

export interface VersionFiles {
  project: string;
  version: number;
  paths: string[];
}

/** One window of a file's lines, already carrying its reference gutter. */
export interface FileWindow {
  path: string;
  version: number;
  // Whether the text is the file's base64 representation rather than the file
  // itself — the reader has to know before editing it.
  binary: boolean;
  totalLines: number;
  from: number;
  returned: number;
  numbered: string;
}

/** The file listing as text. */
export function versionFilesText(files: VersionFiles): string {
  if (files.paths.length === 0) return `Version ${files.version} has no files yet.`;
  return [
    `Files of ${files.project} version ${files.version} (${files.paths.length} file(s)):`,
    ...files.paths.map((path) => `- ${path}`),
  ].join("\n");
}

/** The refusal for a path a version does not hold. */
export function missingFileMessage(path: string, version: number): string {
  return `No file ${path} in version ${version}. Use list_files to see the paths.`;
}

/**
 * One window of lines as text, headed by where it sits in the file. `gutterNote` is
 * the surface's own warning about the leading numbers — it goes INTO the header,
 * above the lines, where it cannot be read as one of them; a surface with no
 * per-file editing passes nothing.
 */
export function fileWindowText(window: FileWindow, gutterNote = ""): string {
  if (window.returned === 0) {
    return (
      `${window.path} in version ${window.version} has ${window.totalLines} line(s); ` +
      `line ${window.from} is past the end.`
    );
  }
  const last = window.from + window.returned - 1;
  const kind = window.binary ? "base64 lines" : "lines";
  const note = gutterNote === "" ? "" : `; ${gutterNote}`;
  const header =
    `${window.path} in version ${window.version} — ${kind} ${window.from}–${last} of ` +
    `${window.totalLines} (the leading number on each line is a reference gutter and is ` +
    `not part of the file's text${note}):`;
  return `${header}\n${window.numbered}`;
}
