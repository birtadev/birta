// Everything the review surface needs to know about the person in front of it, as
// opposed to what they are asking for: the language they read in, the name their
// remarks will carry, whether the row that name hangs off exists yet, and how much
// they may write.
//
// Apart from lib/review/api.ts because the four answers have one subject between them
// and nothing to do with threads. The reader can be someone with no
// account at all, and that is where all four of them differ.

import { mentions } from "@/extensions/mentions";
import { clientIp } from "@/lib/analytics/visitor";
import { getReviewConfig } from "@/lib/config";
import type { Locale } from "@/lib/locale/locales";
import { parseLocale } from "@/lib/locale/locales";
import { pickBrowserLocale } from "@/lib/locale/negotiate";
import type { VersionRow } from "@/lib/projects/repo";
import { canMention } from "@/lib/projects/roles";

import { connectedAgents } from "./agent-handles";
import { allowGuestRemark } from "./guest-rate-limit";
import { ensureGuest } from "./guests";
import { viewerLocale } from "./repo";
import { canResolveThreads, canReview, type ReviewViewer } from "./viewer";

/** Who the widget says the reader is, and what it lets them do. */
export interface ViewerDto {
  // The issued nickname, and ONLY for a guest — the one reader who cannot otherwise
  // know what their remarks will be signed with. An account's own name or email is
  // deliberately absent: this surface shares an origin with whatever scripts the
  // published page carries (see the note atop lib/review/api.ts), and a reviewer's
  // email travelling to the page would be readable by every one of them.
  name: string;
  guest: boolean;
  canResolve: boolean;
  // Whether the role reads threads and writes remarks.
  canComment: boolean;
  // Who "@" offers: the version's agent if it has one, then the viewer's own; null for a
  // role whose "@" stays text.
  mention: { agents: MentionAgentDto[] } | null;
}

/** One entry of the "@" list: what to type, the tool's name, and whether it is the viewer's own. */
export interface MentionAgentDto {
  handle: string;
  label: string;
  own: boolean;
}

/** The "@" list for a viewer who may call agents, or null for one whose "@" stays text. */
async function mentionList(viewer: ReviewViewer): Promise<ViewerDto["mention"]> {
  if (viewer.kind === "guest" || !canMention(viewer.role)) return null;
  const own = await connectedAgents(viewer.userId);
  return {
    agents: [
      ...mentions.offered(),
      ...own.map((agent) => ({ handle: agent.handle, label: agent.label, own: true })),
    ],
  };
}

/**
 * Language the widget speaks to this viewer in: the account's when the
 * viewer has one, their browser's otherwise. A version address has no language mark
 * of its own — it is the owner's site, not a page of ours — so there is nothing else
 * to read it from.
 *
 * A guest has no account to have stored a language on, so the browser branch is
 * theirs. For an account it is the fallback for one that has not signed in
 * since the language was stored.
 */
export async function widgetLocale(req: Request, viewer: ReviewViewer): Promise<Locale> {
  const browser = pickBrowserLocale(req.headers.get("accept-language"));
  if (viewer.kind === "guest") return browser;
  const stored = await viewerLocale(viewer.userId);
  return stored === null ? browser : parseLocale(stored);
}

/**
 * How this viewer will be signed, and what they may do — the line under the panel
 * and the presence of the resolve switch both come from here.
 *
 * A guest's row is written here, on the first thing the widget asks for, which is
 * what keeps a page fetched without scripts from creating anything at all.
 */
export async function viewerDto(
  version: VersionRow,
  viewer: ReviewViewer,
  locale: Locale,
): Promise<ViewerDto> {
  const shared = {
    guest: viewer.kind === "guest",
    canResolve: canResolveThreads(viewer),
    canComment: canReview(viewer),
    mention: await mentionList(viewer),
  };
  // An account is told nothing about itself: it knows its own name, and sending it
  // would hand every script on the page the reviewer's email.
  if (viewer.kind !== "guest") return { ...shared, name: "" };
  // No name to be had — the project has issued as many as it may. The
  // reader still gets the page; what they lose is the surface that needs a signature.
  const guest = await ensureGuest(version.projectId, viewer.guestId, locale);
  return { ...shared, name: guest?.nickname ?? "" };
}

/**
 * Make sure the guest has the row their remark will hang off, and say whether they
 * do. False means the project has issued as many names as it may, so there is nothing
 * to sign this remark with — the caller refuses rather than writing an unsigned one.
 *
 * The widget asks for its state before it draws anything, so on the ordinary path the
 * row is already there and this is one indexed read. It is here anyway because the
 * row is what the message REFERENCES: a write that arrived without one — a retry
 * after a failed state call, a second tab, anything not the widget — would otherwise
 * fail on the foreign key and read as "something went wrong" instead of working.
 */
export async function readyToWrite(
  req: Request,
  version: VersionRow,
  viewer: ReviewViewer,
): Promise<boolean> {
  if (viewer.kind !== "guest") return true;
  const guest = await ensureGuest(version.projectId, viewer.guestId, await widgetLocale(req, viewer));
  return guest !== null;
}

/**
 * Whether this reader may leave one more remark in this project right now.
 *
 * Everyone who arrived by the LINK is counted — a guest and an account alike. Only a
 * member is exempt: they are on the project, and its own cap is what bounds them. An
 * account is not the assurance it looks like here, because the link opens to any account
 * at all and anyone can have one in the time it takes to read an email.
 *
 * Keyed by the address, which is the only thing about an anonymous reader that is not
 * one line of script to change — and by their own identity where there is no address
 * to key on: `clientIp` answers "unknown" whenever the edge in front of us names none,
 * and one shared bucket would have the tenth remark by anybody lock out every other
 * reader of that version.
 */
export async function withinGuestBudget(
  req: Request,
  viewer: ReviewViewer,
  version: VersionRow,
): Promise<boolean> {
  if (viewer.kind === "member") return true;
  const own = viewer.kind === "guest" ? viewer.guestId : viewer.userId;
  return withinLinkBudget(req, "remark", own, version.projectId);
}

/**
 * Whether a new guest identity may be issued to this address right now.
 *
 * The row behind a nickname is written by an unauthenticated request, so without this
 * a loop could fill a project with guests nobody ever was. Refusing is graceful: the
 * page is still served, only without a name to sign remarks with.
 *
 * With no address to key on there is nothing of the reader's own to fall back on —
 * that is what is being issued — and one shared bucket per project would lock out the
 * eleventh person to open the link in a minute. So on a stack with no edge naming the
 * address, the handoff's own single-use rule is the bound: one identity per trip
 * through the panel, which is the exact thing this is trying to bound anyway.
 */
export async function withinGuestMintBudget(req: Request, projectId: string): Promise<boolean> {
  return withinLinkBudget(req, "mint", null, projectId);
}

/**
 * The budget behind both of the above. Named per purpose so a page opened ten times
 * does not spend the remarks anybody may still write on it.
 */
async function withinLinkBudget(
  req: Request,
  purpose: "remark" | "mint",
  // What to key on where the edge names no address. Null means there is nothing of
  // the reader's own to fall back on — an identity is what is being issued — and the
  // budget stands aside rather than putting every reader of the project in one bucket;
  // what bounds issuance there is the per-project ceiling in lib/review/guests.ts.
  own: string | null,
  projectId: string,
): Promise<boolean> {
  const from = clientIp(req);
  if (from === "unknown" && own === null) return true;
  const { REVIEW_GUEST_WINDOW_SECONDS, REVIEW_GUEST_MAX } = getReviewConfig();
  const who = from === "unknown" ? own : from;
  const key = `${purpose}|${who ?? ""}|${projectId}`;
  return allowGuestRemark(key, REVIEW_GUEST_WINDOW_SECONDS, REVIEW_GUEST_MAX);
}
