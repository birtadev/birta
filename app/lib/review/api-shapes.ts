// The shapes the review widget's endpoints speak: what a thread and a
// message look like on the wire, and how a request body is read. Apart from
// lib/review/api.ts so the handlers there stay readable.
//
// This surface shares an origin with whatever scripts the published page carries
// (see the note at the top of api.ts), so the payloads carry no more than the widget
// draws: no account id and no guest id ever travels.

import { type ReviewConfig } from "@/lib/config";
import { versionRoot } from "@/lib/site/addresses";
import { KEYED_HEADER } from "@/lib/site/keyed";
import { readBoundedJson } from "@/lib/request-body";

import { PER_VIEWER_HEADERS } from "./gate";
import type { ReviewRefusal } from "./refusals";
import type { ReviewMessage, ReviewThread } from "./repo";
import { isAuthoredBy, type ReviewViewer } from "./viewer";

// The most one counted character can take on the wire: JSON writes a control character
// or a lone surrogate as a six-byte \uXXXX escape, more than any UTF-8 sequence.
const MAX_BYTES_PER_CHAR = 6;
// Room for the placement fields beside the remark.
const BODY_OVERHEAD_BYTES = 8192;
// Room for an element change on top: its new text is held to the same
// ceiling as a remark, and nine short style values fit well inside the rest.
const CHANGE_OVERHEAD_BYTES = 4096;

/** JSON answer that must never be cached: every one of these is per-viewer state. */
export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: PER_VIEWER_HEADERS });
}

/**
 * The message shape the widget renders. "Mine" is decided here rather than by handing
 * the widget an id to compare: a boolean says everything the widget needs.
 */
export function toMessageDto(message: ReviewMessage, viewer: ReviewViewer): Record<string, unknown> {
  return {
    id: message.id,
    author: message.author,
    // Whether the signature is an issued nickname rather than an account:
    // the reader has to be able to tell a colleague from someone with the link.
    guest: message.guest,
    // An agent's message, signed with its tool and the person it acts for. Nobody edits
    // one; only that person deletes it — `mine` says who that is.
    agent: message.agent,
    agentName: message.agentName,
    version: message.version,
    mine: isAuthoredBy(viewer, message),
    body: message.body,
    change: message.change,
    // "Open vN" under an agent's answer: the draft it made the edit in.
    action:
      message.action === null
        ? null
        : {
            version: message.action.version,
            url: `${versionRoot(message.action.token)}/`,
          },
    // The author's alone: why the agent they called could not answer in the thread.
    notice: isAuthoredBy(viewer, message) ? message.notice : null,
    createdAt: message.createdAt.toISOString(),
    editedAt: message.editedAt === null ? null : message.editedAt.toISOString(),
  };
}

/**
 * The thread shape the widget renders: where the pin goes on this version and what it
 * says. A thread with no place here has no page and no selector; its list item names
 * the page of the element it is looking for instead.
 */
export function toThreadDto(thread: ReviewThread, viewer: ReviewViewer): Record<string, unknown> {
  return {
    id: thread.id,
    number: thread.number,
    page: thread.place?.page ?? null,
    selector: thread.place?.selector ?? null,
    label: thread.place?.label ?? thread.sought.label,
    placed: thread.place !== null,
    soughtPage: thread.sought.page,
    resolved: thread.resolvedAt !== null,
    messages: thread.messages.map((message) => toMessageDto(message, viewer)),
  };
}

/**
 * Read a JSON body under a ceiling. The ceiling bounds what is buffered, not merely
 * what is accepted — see lib/request-body.ts; oversized and unparsable read alike,
 * because neither is a remark this surface can do anything with.
 */
export async function readBody(
  req: Request,
  limits: ReviewConfig,
): Promise<Record<string, unknown> | ReviewRefusal> {
  // Two fields are held to the remark limit — the words and a change's new text — and
  // either may be written entirely in escapes and still be within its limit.
  const max =
    limits.REVIEW_COMMENT_MAX_LENGTH * MAX_BYTES_PER_CHAR * 2 + BODY_OVERHEAD_BYTES + CHANGE_OVERHEAD_BYTES;
  const read = await readBoundedJson(req, max);
  // Told apart on the way out: a body over the ceiling is a remark that is too long,
  // and saying "something went wrong" instead would hide the one thing the owner can
  // act on.
  if (read.kind === "too-large") return "too_long";
  if (read.kind === "unreadable" || !isRecord(read.value)) return "bad_request";
  return read.value;
}

/** Whether a readBody outcome is the body or the reason there is none. */
export function isRefusal(read: Record<string, unknown> | ReviewRefusal): read is ReviewRefusal {
  return typeof read === "string";
}

/**
 * A JSON object, as opposed to an array, a scalar or null. @/lib/publish has the
 * same guard, but keeps it inside its http module rather than exporting it from the
 * package, and widening that surface for three lines would cost more than it saves.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * One string property of a body, trimmed. Own properties only: a body may carry a
 * key called "constructor", and reading through the prototype chain would hand back
 * an inherited function as if it had been sent.
 */
export function str(body: Record<string, unknown>, key: string): string {
  if (!Object.hasOwn(body, key)) return "";
  const value = body[key];
  if (typeof value !== "string") return "";
  // The NUL goes, the rest stays: Postgres text cannot hold one, but dropping the
  // whole field would refuse a full remark as if the owner had typed nothing.
  return value.replaceAll("\u0000", "").trim();
}

/**
 * What one message may be: not empty, and no longer than the ceiling — counted in
 * characters the owner sees rather than in bytes, so an emoji is one character.
 * Shared by every author, the agent included.
 */
export function checkLength(body: string, maxLength: number): ReviewRefusal | null {
  if (body === "") return "empty";
  if (Array.from(body).length > maxLength) return "too_long";
  return null;
}

/**
 * A state-changing request must come from the version's own page. The cookie is
 * SameSite=Lax, so a cross-site POST arrives without it and fails earlier; this is
 * the second lock, and the one that also covers a same-site sibling host.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return false;
  // A page on an instance of one address runs in the browser's sandbox, so its calls say
  // "null"; the viewer key its address carries is what such a call is let in on, and a
  // page elsewhere cannot know it (lib/site/path-site.ts).
  if (origin === "null") return req.headers.get(KEYED_HEADER) === "1";
  try {
    return new URL(origin).host === (req.headers.get("host") ?? "");
  } catch (_error: unknown) {
    return false;
  }
}

// One element inside one root, as lib/review/selector.js writes it: a unique id, a
// unique test id, or the path of tags from the root down.
// Each escape reads one way only (all the hex digits there are, up to six, or one other
// character), so a long id is matched in one pass on any engine.
const HEX_ESCAPE = String.raw`\\(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{1,5}(?![0-9A-Fa-f])) ?`;
const ID_STEP = String.raw`#(?:[A-Za-z0-9_-]|[^\x00-\x7f]|${HEX_ESCAPE}|\\[^0-9A-Fa-f\n])+`;
const TEST_ID_STEP = String.raw`\[data-testid="(?:[^"\\]|\\.)*"\]`;
const TAG = String.raw`[a-z][a-z0-9_-]*(?::nth-of-type\([1-9][0-9]*\))?`;
const TAG_PATH = `${TAG}(?: > ${TAG})*`;
const DOC_PATH = String.raw`\[data-birta-doc\](?: > ${TAG})+`;
const ROOT_STEP = `(?:${ID_STEP}|${TEST_ID_STEP}|${TAG_PATH}|${DOC_PATH})`;
const WIDGET_SELECTOR = new RegExp(`^${ROOT_STEP}(?: >>> ${ROOT_STEP})*$`);

/**
 * Whether a thread's address is one the widget could have written. The address is later
 * run as a selector over the page, on the server and in every reader's browser, and
 * free-form selectors include ones that take minutes on a long page; the widget's own
 * are a few fixed shapes, so anything else is refused when the thread is created.
 */
export function isWidgetSelector(selector: string): boolean {
  return WIDGET_SELECTOR.test(selector);
}
