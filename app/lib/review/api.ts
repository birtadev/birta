// What the review widget talks to, on a site host: the project's
// address, its custom domain, or a version's own address.
//
// These endpoints live under the site host rather than under the panel because the
// widget runs inside the published page and can only reach its own origin. The caller
// (lib/visibility/host.ts) has already resolved the version and the viewer, so
// everything here is scoped to one version and one identified reader by construction.
//
// Only a person reaches these endpoints: the credential they accept is the browser
// cookie the caller was issued. The agent writes into threads through its own
// operation (lib/review/agent-write.ts), never through this surface.
//
// That person is not always the owner. Three viewers reach this
// surface (lib/review/viewer.ts), each with a role: a role that may
// comment reads and writes and edits and deletes its own, only a member whose role
// allows it decides a thread is resolved, and "view" sees no threads at all. The role
// is read afresh on every request, so a role taken away mid-page refuses the next
// write with role_changed rather than with a generic error.
//
// One property is inherent to reviewing ON the page and cannot be locked away here:
// this surface shares an origin with the site's own scripts, so anything the owner
// put on the version — an analytics snippet, a chat widget — can call it with the
// cookie. No in-page secret helps, because a script on the page can read whatever the
// page holds; the only real separation would be another origin, and the version's
// pages cannot be served from the panel's (stored XSS). So the payloads carry no more
// than the widget draws.

import { getReviewConfig, type ReviewConfig } from "@/lib/config";
import type { Locale } from "@/lib/locale/locales";
import { enqueueRemark } from "@/lib/notifications/queue";
import { noteOwnMessage } from "@/lib/webhooks/deliver";
import { projectReviewTarget } from "@/lib/notifications/links";
import { noteRemark } from "@/lib/product-events/remarks";
import { findDraft, type Project, type VersionRow } from "@/lib/projects/repo";

import { liveKeyFor, versionScope } from "./access";
import { menuDto } from "./access-window";
import { isActualVersion } from "./actual";
import {
  checkLength,
  isRefusal,
  isWidgetSelector,
  json,
  readBody,
  sameOrigin,
  str,
  toMessageDto,
  toThreadDto,
} from "./api-shapes";
import { safeVersionPath } from "./gate";
import {
  readyToWrite,
  viewerDto,
  widgetLocale,
  withinGuestBudget,
  type ViewerDto,
} from "./reader";
import { parseChange } from "./change";
import { threadDocument } from "./documents";
import { reviewRefusal, type ReviewRefusal } from "./refusals";
import { placedVersion, settlePlaces } from "./relocate";
import { findMessage, firstMessageId, listThreads, messageCount, openThreadCount } from "./repo";
import { draftStamp, threadsStamp } from "./live";
import { noteMention } from "./mentions";
import { reviewStrings } from "./strings";
import { canResolveThreads, canReview, isAuthoredBy, viewerAuthor, type ReviewViewer } from "./viewer";
import {
  addMessage,
  createThread,
  deleteMessage,
  deleteThread,
  editMessage,
  setThreadResolved,
  type WriteScope,
} from "./writes";

// Longest an element path and its human label may be. Both are written by the
// widget, not by a person, so these are sanity bounds rather than product rules.
const MAX_SELECTOR_LENGTH = 1024;
const MAX_LABEL_LENGTH = 200;
// A path the browser was actually on. Bounded like the other two: an over-long one is
// still a path the widget can never match, so the thread it opens would be a remark
// with no pin, impossible to find again.
const MAX_PAGE_LENGTH = 512;

/**
 * What one new message may be, plus the one rule that only applies to adding: how many
 * the project holds.
 *
 * Counted and then written, not both at once. Two remarks sent in the same instant can
 * therefore both see room and both land, leaving the project one over — which is a
 * cap on people's own typing, not a boundary anything depends on, and closing it
 * would mean serializing every write against a count.
 */
export async function checkComment(
  projectId: string,
  body: string,
  limits: ReviewConfig,
  carriesChange: boolean,
): Promise<ReviewRefusal | null> {
  // A remark that carries an element change may say nothing in words:
  // the change is then the whole remark.
  const wordless = carriesChange && body === "";
  const tooLong = wordless ? null : checkLength(body, limits.REVIEW_COMMENT_MAX_LENGTH);
  if (tooLong) return tooLong;
  if ((await messageCount(projectId)) >= limits.REVIEW_MAX_COMMENTS_PER_PROJECT) {
    return "version_full";
  }
  return null;
}

/** The version a widget write is made from, as the writes take it. */
function scopeOf(version: VersionRow): WriteScope {
  return { projectId: version.projectId, publicationId: version.id, version: version.version };
}

/** The reader's language and how they will be signed — settled in that order. */
async function readerOf(
  req: Request,
  version: VersionRow,
  viewer: ReviewViewer,
): Promise<{ locale: Locale; who: ViewerDto }> {
  const locale = await widgetLocale(req, viewer);
  return { locale, who: await viewerDto(version, viewer, locale) };
}

/**
 * What a past version's widget gets: its words and where the newer
 * version is, nothing else — no threads, and no nickname issued to a guest, since there
 * is nothing to sign on it.
 */
async function pastStateResponse(
  req: Request,
  project: Project,
  viewer: ReviewViewer,
  limits: ReviewConfig,
): Promise<Response> {
  const locale = await widgetLocale(req, viewer);
  return json({
    page: safeVersionPath(new URL(req.url).searchParams.get("page")),
    strings: reviewStrings(limits.REVIEW_COMMENT_MAX_LENGTH, locale),
    actual: false,
    projectLink: await projectReviewTarget(project),
  });
}

/** Everything the widget needs to draw itself: its words, who it is, and the threads. */
async function stateResponse(
  req: Request,
  project: Project,
  version: VersionRow,
  viewer: ReviewViewer,
  limits: ReviewConfig,
): Promise<Response> {
  // A reviewer opening an actual version is one of the moments its missing places are
  // worked out, and the pins drawn below must already be where they are.
  await settlePlaces(placedVersion(project, version), true);
  // "View" sees no threads, pins or count: the menu it gets has only
  // "Comment", which asks for access.
  if (!canReview(viewer)) return await viewOnlyStateResponse(req, project, version, viewer, limits);
  // Every thread of the project travels, whatever page it is on: the list of all
  // threads is the project's. The page's pins are the ones placed here.
  const page = safeVersionPath(new URL(req.url).searchParams.get("page"));
  // The stamp is read before the threads, so a change landing between the two moves it
  // past what the page holds and the next check reloads rather than missing it.
  const stamp = await threadsStamp(project.id);
  const [threads, openCount, reader] = await Promise.all([
    listThreads(project.id, version.id),
    openThreadCount(project.id),
    // The language first and the reader from it, but both in with the reads beside
    // them: the widget reloads this on every page it is carried to, and a serial
    // "which language does this viewer read" would add a round trip to each. The
    // order inside matters — a nickname is issued once and never re-issued, so it
    // must not be allocated from a language that is not yet settled.
    readerOf(req, version, viewer),
  ]);
  const { locale, who } = reader;
  return json({
    // Echoed back, and the widget keys its pins off THIS rather than off its own idea
    // of the path: two hand-written normalizations agreeing by prose alone would file
    // a remark under one key and look for it under another, silently.
    page,
    strings: reviewStrings(
      limits.REVIEW_COMMENT_MAX_LENGTH,
      locale,
      // Only when there is a name to say: a guest past the version's ceiling has
      // none, and a plate signing them as nobody reads as a broken page.
      who.guest && who.name !== "" ? who.name : undefined,
    ),
    // A guest's own name is shown to them, because nothing else tells them what they
    // are signing with. Nobody else's is: no name and no id travels for an account,
    // since this surface shares an origin with whatever scripts the published page
    // carries (see the note at the top).
    viewer: who,
    menu: await menuDto(project, viewer),
    actual: true,
    // Live update lives on drafts only, and its choice is kept per reader.
    draft: version.status === "draft",
    liveKey: liveKeyFor(viewer, versionScope(version.token)),
    projectLink: await projectReviewTarget(project),
    openCount,
    threadsStamp: stamp,
    threads: threads.map((thread) => toThreadDto(thread, viewer)),
  });
}

/** The state of a viewer whose role only views: words and who they are, no threads. */
async function viewOnlyStateResponse(
  req: Request,
  project: Project,
  version: VersionRow,
  viewer: ReviewViewer,
  limits: ReviewConfig,
): Promise<Response> {
  const locale = await widgetLocale(req, viewer);
  return json({
    page: safeVersionPath(new URL(req.url).searchParams.get("page")),
    strings: reviewStrings(limits.REVIEW_COMMENT_MAX_LENGTH, locale),
    // No nickname: a guest who only views is never served the widget, and an account
    // is told nothing about itself (see stateResponse).
    viewer: { name: "", guest: viewer.kind === "guest", canResolve: false, canComment: false, mention: null },
    menu: await menuDto(project, viewer),
    actual: true,
    draft: version.status === "draft",
    liveKey: liveKeyFor(viewer, versionScope(version.token)),
    projectLink: await projectReviewTarget(project),
    openCount: null,
    threads: [],
  });
}

/**
 * After a thread appears on the version on the project address, find its place on the
 * draft too, if there is one. Best effort: the draft's next read or
 * change looks again.
 */
async function placeOnLiveDraft(project: Project, version: VersionRow): Promise<void> {
  if (version.status === "draft") return;
  const draft = await findDraft(project.id);
  if (draft) await settlePlaces(placedVersion(project, draft), true);
}

/** Open a thread on an element with its first remark. */
async function createThreadResponse(
  req: Request,
  project: Project,
  version: VersionRow,
  viewer: ReviewViewer,
  limits: ReviewConfig,
): Promise<Response> {
  const body = await readBody(req, limits);
  if (isRefusal(body)) return reviewRefusal(body);
  const selector = str(body, "selector");
  const label = str(body, "label");
  const page = safeVersionPath(str(body, "page"));
  const text = str(body, "body");
  if (selector === "" || selector.length > MAX_SELECTOR_LENGTH || !isWidgetSelector(selector)) {
    return reviewRefusal("bad_request");
  }
  if (page.length > MAX_PAGE_LENGTH) return reviewRefusal("bad_request");
  const sent = Object.hasOwn(body, "change") ? body.change : undefined;
  const change = parseChange(sent, limits.REVIEW_COMMENT_MAX_LENGTH);
  if (typeof change === "string") return reviewRefusal(change);
  const refusal = await checkComment(project.id, text, limits, change !== null);
  if (refusal) return reviewRefusal(refusal);

  // Last, so a remark that was going to be refused anyway does not spend one of the
  // guest's slots — the same order the sharing throttle keeps.
  if (!(await withinGuestBudget(req, viewer, version))) return reviewRefusal("too_many");
  if (!(await readyToWrite(req, version, viewer))) return reviewRefusal("guests_full");
  const thread = await createThread(scopeOf(version), viewerAuthor(viewer), {
    page,
    selector,
    // On a markdown document page the agent is told which document and which block — read
    // from the stored source here, not from the page.
    document: await threadDocument(version, page, selector),
    // Trimmed rather than refused, unlike the selector and the page beside it: those
    // two address the element, so a shortened one points at the wrong thing or at
    // nothing, while the label is only what the pin is called. Losing its tail costs
    // the reviewer nothing; losing the remark over it would.
    //
    // Code points, not UTF-16 units: cutting mid-pair leaves half an emoji, which is
    // stored as a replacement character in the pin's own title.
    label: Array.from(label).slice(0, MAX_LABEL_LENGTH).join(""),
    body: text,
    change,
  });
  // The thread was just created, so it holds exactly the remark that made it — never
  // a history, which is what must not be queued (see enqueueRemark).
  const [first] = thread.messages;
  if (first !== undefined) {
    await enqueueRemark(version.projectId, first.id);
    // The first message of a thread can call the agent too.
    await noteMention(viewer, thread.id, first.id, text);
    noteOwnMessage(viewer, thread.id, { id: first.id, body: text });
  }
  // The remark is what the card was waiting for: the event goes to
  // the owner and the first one closes their card. Replies are not remarks.
  noteRemark(project, viewer);
  await placeOnLiveDraft(project, version);
  return json({
    thread: toThreadDto(thread, viewer),
    openCount: await openThreadCount(project.id),
  });
}

/** Add a reply to a thread of this project. */
async function addMessageResponse(
  req: Request,
  version: VersionRow,
  viewer: ReviewViewer,
  threadId: string,
  limits: ReviewConfig,
): Promise<Response> {
  const body = await readBody(req, limits);
  if (isRefusal(body)) return reviewRefusal(body);
  const text = str(body, "body");
  // A reply never carries a change: whatever the body says
  // about one is not read.
  const refusal = await checkComment(version.projectId, text, limits, false);
  if (refusal) return reviewRefusal(refusal);
  if (!(await withinGuestBudget(req, viewer, version))) return reviewRefusal("too_many");
  if (!(await readyToWrite(req, version, viewer))) return reviewRefusal("guests_full");
  // No lookup first: the write is already scoped to a thread of this project and
  // says whether it found one, and a lookup before it would only be a second answer to
  // the same question — one that can go stale between the two.
  const message = await addMessage(scopeOf(version), threadId, viewerAuthor(viewer), text);
  if (message === null) return reviewRefusal("unknown_thread");
  await enqueueRemark(version.projectId, message.id);
  await noteMention(viewer, threadId, message.id, text);
  // The author's own webhooks: apart from the mention above, which stops
  // at people who may not call an agent while "every message I write" does not.
  noteOwnMessage(viewer, threadId, { id: message.id, body: text });
  return json({ message: toMessageDto(message, viewer) });
}

/** Close a thread or reopen it — the pin dims or comes back, and the count follows. */
async function resolveResponse(
  req: Request,
  version: VersionRow,
  viewer: ReviewViewer,
  threadId: string,
  limits: ReviewConfig,
): Promise<Response> {
  // The widget draws no switch for a role that cannot resolve, so nothing on the page
  // reaches this unless the role changed under an open page — which is also why it is
  // checked here: the page is not the boundary (the origin note at the top of this file).
  if (!canResolveThreads(viewer)) return reviewRefusal("role_changed");
  const body = await readBody(req, limits);
  if (isRefusal(body)) return reviewRefusal(body);
  // Strictly a boolean: a typo'd or missing key must not read as "reopen" and quietly
  // undo a thread the owner had closed.
  if (!Object.hasOwn(body, "resolved") || typeof body.resolved !== "boolean") {
    return reviewRefusal("bad_request");
  }
  const resolved = body.resolved;
  // The write carries the scope and reports whether it matched, so there is nothing to
  // look up first; a write that matched nothing must say so, or the widget shows a
  // state the version does not have.
  //
  // A thread already in the state asked for is not a refusal for a person: whoever
  // got there first — another reviewer, or the agent — did what they wanted, and the
  // answer is the same as if this request had done it.
  const outcome = await setThreadResolved(version.projectId, threadId, viewer.userId, resolved);
  if (outcome === "missing") return reviewRefusal("unknown_thread");
  return json({ resolved, openCount: await openThreadCount(version.projectId) });
}

/** Rewrite one's own message; another author's is refused rather than hidden. */
async function editMessageResponse(
  req: Request,
  version: VersionRow,
  viewer: ReviewViewer,
  messageId: string,
  limits: ReviewConfig,
): Promise<Response> {
  const hit = await findMessage(version.projectId, messageId);
  if (!hit) return reviewRefusal("unknown_message");
  if (!isAuthoredBy(viewer, hit.message)) return reviewRefusal("forbidden");
  // Nobody rewrites what an agent said — not the person it acts for either: the report is
  // the agent's account of what it did.
  if (hit.message.authorKind === "agent") return reviewRefusal("forbidden");
  const body = await readBody(req, limits);
  if (isRefusal(body)) return reviewRefusal(body);
  const text = str(body, "body");
  // Only the words are rewritten; a remark whose change says it all may lose them
  // entirely, and the change itself stays as it was sent.
  const emptied = text === "" && hit.message.change !== null;
  const refusal = emptied ? null : checkLength(text, limits.REVIEW_COMMENT_MAX_LENGTH);
  if (refusal) return reviewRefusal(refusal);
  // Rewriting is a write like any other: one message id is enough to loop on.
  if (!(await withinGuestBudget(req, viewer, version))) return reviewRefusal("too_many");
  // The stamp comes back from the row rather than from this process's clock, so the
  // widget shows the moment that is stored and a reload does not change it. No stamp
  // means no row was touched — the message went while this request was in flight.
  const editedAt = await editMessage(version.projectId, messageId, text);
  if (editedAt === null) return reviewRefusal("unknown_message");
  return json({ id: messageId, body: text, editedAt: editedAt.toISOString() });
}

/** Delete one's own message; deleting the first one ends the thread and its pin. */
async function deleteMessageResponse(
  req: Request,
  version: VersionRow,
  viewer: ReviewViewer,
  messageId: string,
): Promise<Response> {
  const hit = await findMessage(version.projectId, messageId);
  if (!hit) return reviewRefusal("unknown_message");
  if (!isAuthoredBy(viewer, hit.message)) return reviewRefusal("forbidden");
  // Budgeted like the writes it undoes: deleting frees room under the project's cap,
  // so a write-then-delete loop is otherwise the one way to write without end.
  if (!(await withinGuestBudget(req, viewer, version))) return reviewRefusal("too_many");

  const first = await firstMessageId(hit.thread.id);
  const threadGone = first === messageId;
  if (threadGone) await deleteThread(version.projectId, hit.thread.id);
  else await deleteMessage(version.projectId, messageId);
  return json({
    threadId: hit.thread.id,
    threadDeleted: threadGone,
    openCount: await openThreadCount(version.projectId),
  });
}

/**
 * Route one review request. Null means no endpoint here answers that shape — the
 * caller turns it into the same "nothing here" as any other unknown address, because
 * the whole prefix is reserved (like the lead intake's "_forms") and a site's own file
 * can never be reached through it.
 */
export async function handleReviewRequest(
  req: Request,
  segments: string[],
  version: VersionRow,
  viewer: ReviewViewer,
  project: Project,
): Promise<Response | null> {
  const [head, id, tail] = segments;
  // Read once for the whole request: every handler below wants the same two numbers.
  const limits = getReviewConfig();

  // HEAD arrives at the GET export carrying its own method, so it has to be named
  // here or it would fall through to the write branch and be refused as cross-origin.
  if (req.method === "GET" || req.method === "HEAD") {
    if (segments.length === 1 && head === "live") {
      if (req.method === "HEAD") return json(null);
      // Read from the actual row, so a draft published or discarded since the page
      // opened answers as what it is now.
      // The threads' stamp rides along for a reader who sees them, so an
      // agent's answer reaches an open page without a reload.
      const [stamp, threads] = await Promise.all([
        draftStamp(project, version),
        canReview(viewer) ? threadsStamp(project.id) : null,
      ]);
      return json({ stamp, threads });
    }
    if (segments.length !== 1 || head !== "state") return null;
    // Nothing to build for a body Next discards — the same short circuit the page path
    // takes.
    if (req.method === "HEAD") return json(null);
    if (!isActualVersion(version, project)) return await pastStateResponse(req, project, viewer, limits);
    return await stateResponse(req, project, version, viewer, limits);
  }

  // Everything below changes stored state, so it must come from the page itself.
  if (!sameOrigin(req)) return reviewRefusal("bad_origin");
  // Only the actual versions take writes; a page opened before the
  // version was replaced or discarded is told so, and keeps its text. Checked
  // here, once, rather than in every handler below — each of them writes.
  if (!isActualVersion(version, project)) return reviewRefusal("version_closed");
  // Every write below needs a role that comments; one taken away since the page opened
  // is told so and keeps what was typed.
  if (!canReview(viewer)) return reviewRefusal("role_changed");

  if (req.method === "POST") {
    if (segments.length === 1 && head === "threads") {
      return await createThreadResponse(req, project, version, viewer, limits);
    }
    if (segments.length === 3 && head === "threads" && id !== undefined) {
      if (tail === "messages") {
        return await addMessageResponse(req, version, viewer, id, limits);
      }
      if (tail === "resolve") return await resolveResponse(req, version, viewer, id, limits);
    }
    return null;
  }

  if (segments.length === 2 && head === "messages" && id !== undefined) {
    if (req.method === "PATCH") {
      return await editMessageResponse(req, version, viewer, id, limits);
    }
    if (req.method === "DELETE") return await deleteMessageResponse(req, version, viewer, id);
  }
  return null;
}
