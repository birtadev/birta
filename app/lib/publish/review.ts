// Version review comments as an agent reads them: one shape and one
// rendering.
//
// Remarks are written by the people reviewing the version; the agent answers in a
// thread, closes it or reopens it with reply_to_thread (review-reply.ts).

import { utcStamp } from "./http";

/** One message in a thread, with the signature and time the owner saw. */
export interface VersionCommentMessage {
  author: string;
  // Whether the signature is a nickname issued to someone who opened the version by
  // link, rather than an account. Absent on answers from before it existed.
  guest?: boolean;
  // Whether an agent wrote it for the person its connection acts for:
  // `author` is then that person, and `agentName` the tool, when it named itself.
  agent?: boolean;
  agentName?: string | null;
  // The number of the version the message was left on.
  version?: number;
  at: string;
  edited: boolean;
  body: string;
  // What the remark asks the element to become: only on a thread's first
  // message, and only when the reviewer changed its text or style in the widget.
  change?: VersionCommentChange;
}

/**
 * An element change: the element's new text and the new values of the style
 * properties the reviewer changed — what to change, never how it looked. Property
 * names are CSS names, the same in every language; values are as the reviewer set
 * them, each size with its unit.
 */
export interface VersionCommentChange {
  text?: string;
  style?: { name: string; value: string }[];
}

/** One remark: where on the page it sits, whether it is still open, and its messages. */
export interface VersionCommentThread {
  number: number;
  // The page of the version the pin sits on, as a path.
  page: string;
  // What the owner clicked, as the widget described it ("h1 · «…»").
  element: string;
  // How to find that element in the version's markup.
  selector: string;
  // Only on a markdown document page: the document the block sits in on
  // this version — null once the block is gone from it — and the block's text as it
  // was written in the source when the thread was opened.
  document?: VersionCommentDocument;
  resolved: boolean;
  // False when the element is not on this version: page, element and
  // selector then say where the thread was last seen. Absent on older answers.
  placed?: boolean;
  messages: VersionCommentMessage[];
}

/** Where a thread on a markdown document page points, for the agent editing the source. */
export interface VersionCommentDocument {
  path: string | null;
  block: string;
}

/** How an answer names the version it is reporting on. */
export function versionCommentsLabel(version: number | null): string {
  return version === null ? "this version" : `version ${version}`;
}

/**
 * How a published version's own address is described in its history line — never the
 * draft's, which is the agent's workspace and printed nowhere.
 * It names what the address is FOR first — the page where remarks are marked — and
 * then who it opens for: only the project's owner and members, signed in, whatever the
 * project's general access says.
 */
export function versionAddressNote(url: string): string {
  return (
    "Address of this version — remarks are marked on that page (read them with " +
    "list_version_comments). It opens only for the owner and the project's members, signed in, " +
    `whatever the project says about who opens the site — anyone else is asked to sign in or to request access: ${url}`
  );
}

/**
 * How the project's address is described when it is handed over:
 * the live site, and where remarks are marked — one address that stays the same through
 * every publish and rollback. Who it opens for is the project's general access.
 */
export function projectAddressNote(url: string): string {
  return (
    "Project address — the live site, and where remarks are marked on the page (read them " +
    "with list_version_comments). Who it opens for is the project's setting of who opens the site " +
    `(project_settings shows it): ${url}`
  );
}

/**
 * What the owner is handed once a version is live: the
 * project address is where they look at the site and mark what to change, and it stays
 * the same after the next publish.
 */
export function publishedReviewNote(version: number | null): string {
  const numbered = version === null ? "" : ` ${version}`;
  return (
    "Give the owner the project address: it is the live site and where they mark what to " +
    `change; it stays the same after every publish. Read the remarks with list_version_comments${numbered}. ` +
    "What they ask for next goes into a new draft and is published the same way."
  );
}

// Said once, at the end of every answer: the one operation that acts on what was read.
// How to use it lives in its own description.
const REPLY_NOTE =
  "To answer in a thread, close it or reopen it, call reply_to_thread with its number.";

/** How list_version_comments describes itself. */
export const LIST_VERSION_COMMENTS_DESCRIPTION =
  "Read what the people who work on the project marked up on a version — the draft included: " +
  "every thread with its number, whether it is still open, the page and the element it is " +
  "pinned to — or that it has no place, when its element is not on this version — and each " +
  "message with the version it was left on, its author, a guest or agent mark, and its time. " +
  "The threads are the project's: every version shows the same ones, each placed on that " +
  "version where its element is. Threads keep their numbers for " +
  'good, so a remark can be named as "do number 3" and mean it. A remark may carry an element ' +
  "change — the new text of its element and new values of style properties under their CSS " +
  "names: that is the reviewer's exact request, so make that change in the site's source, then " +
  "close the thread with a report; if you cannot make it, or it would change other elements " +
  "too, answer in the thread instead. Answer in a thread, close it or reopen it with " +
  "reply_to_thread.";

/** The refusal an agent gets when it tries to write through the comments endpoint. */
export const REVIEW_WRITE_REFUSAL =
  "Comments are not written through this endpoint. Reply in a thread, close it or reopen " +
  "it with reply_to_thread.";

/** The word standing in for an agent's tool when its connection gave no name. */
export const UNNAMED_AGENT = "Agent";

/** Who said one message, with the guest or agent mark riding beside the signature. */
function signedBy(message: VersionCommentMessage): string {
  if (message.agent === true) {
    return `${message.agentName ?? UNNAMED_AGENT} · ${message.author} (agent)`;
  }
  return message.guest === true ? `${message.author} (guest)` : message.author;
}

// Every character a reader may take for a line end. Splitting on all of them keeps
// each line someone wrote under its own prefix, so no text can start a line of its
// own and pass for the answer's structure.
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/** Render an element change: what the element should become, nothing of how it was. */
function changeLines(change: VersionCommentChange): string[] {
  const lines = ["    change to make on the element:"];
  if (change.text !== undefined) {
    lines.push("      new text:");
    for (const line of change.text.split(LINE_BREAK)) lines.push(`        | ${line}`);
  }
  for (const entry of change.style ?? []) lines.push(`      style: ${entry.name} = ${entry.value}`);
  return lines;
}

/** Render one thread: its state, where it points, and everything said in it. */
function threadLines(thread: VersionCommentThread): string[] {
  const state = thread.resolved ? "resolved" : "open";
  const place =
    thread.placed === false
      ? `unplaced (element not on this version; last seen on page ${thread.page})`
      : `page ${thread.page}`;
  const lines = [`#${thread.number} — ${state} — ${place} — ${thread.element}`];
  lines.push(`  element: ${thread.selector}`);
  if (thread.document !== undefined) {
    // The file to edit, and the block as it read when the remark was made — so the
    // agent finds what to change in the source without rendering the page.
    lines.push(
      thread.document.path === null
        ? "  document: none — the block is no longer on this version"
        : `  document: ${thread.document.path}`,
    );
    lines.push("  block as written when the thread was opened:");
    for (const line of thread.document.block.split(LINE_BREAK)) lines.push(`    | ${line}`);
  }
  for (const message of thread.messages) {
    const edited = message.edited ? " (edited)" : "";
    const on = message.version === undefined ? "" : ` · v${message.version}`;
    lines.push(`  ${signedBy(message)}${on} · ${utcStamp(message.at)}${edited}`);
    if (message.body !== "") {
      for (const line of message.body.split(LINE_BREAK)) lines.push(`    ${line}`);
    }
    if (message.change !== undefined) lines.push(...changeLines(message.change));
  }
  return lines;
}

/** The whole answer for one version, in the order the owner left the remarks. */
export function versionCommentsText(
  versionLabel: string,
  threads: VersionCommentThread[],
): string {
  if (threads.length === 0) {
    return `No comments on ${versionLabel}.`;
  }
  const open = threads.filter((thread) => !thread.resolved).length;
  const head =
    `Comments on ${versionLabel} — ${threads.length} thread(s), ${open} still open. ` +
    "Threads keep their numbers, so you can refer to one by number in conversation.";
  const body = threads.flatMap(threadLines);
  return [head, "", ...body, "", REPLY_NOTE].join("\n");
}

/**
 * What an agent is told about markdown documents, said where
 * files are put into a draft: a document is a site file like any other, and the one
 * thing it cannot learn from the page it never sees is how a heading's anchor is made.
 */
export const MARKDOWN_DOCUMENTS_NOTE =
  "Markdown documents (.md, .markdown) are site files too: each opens as a readable page on every " +
  "address of the site, and index.md is the start page when there is no index.html (a folder " +
  "address opens its index.md the same way). Link between files with ordinary relative links. " +
  "Every heading gets an anchor: its text lower-cased, spaces turned into one hyphen, letters, " +
  "digits, hyphens and underscores kept, everything else dropped; a repeat on one page gets -2, -3 and so on. " +
  "HTML written into a document is drawn on its page (collapsible <details>, <kbd>, merged table cells, " +
  "images with a size, inline style) without scripts, frames, forms or style blocks; a ```mermaid code " +
  "block is drawn as a diagram; the metadata block at the top (--- lines) shows as a table of its fields. " +
  "So there is no need to turn such a document into an HTML site for its markup, diagrams or metadata";
