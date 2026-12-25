// Who is looking at a site host, now that several different people can be. Everything the
// review surface allows or refuses is decided from this one union and the role it carries,
// so the rules live in one place instead of in every handler.
//
// The kinds are not levels of the same thing. A member reaches the PROJECT, with a
// role. The other two reach only the project's address, because it is open to anyone
// holding the link: an account signs with its own name, a guest with the nickname we
// issued, and both have the role by link.

import type { LinkRole } from "@/lib/publish/projects-access";

import { canComment, canResolve, type ProjectRole } from "@/lib/projects/roles";

/** The viewer behind a request on a site host. */
export type ReviewViewer =
  // The project's owner or a member, with their role.
  | { kind: "member"; userId: string; role: ProjectRole }
  // Signed in, not a member — arrived by link.
  | { kind: "account"; userId: string; role: LinkRole }
  // No account at all: reviewing under an issued nickname.
  | { kind: "guest"; guestId: string; role: LinkRole };

/** How a message written by this viewer is stored: exactly one of the two ids. */
export interface MessageAuthor {
  authorId: string | null;
  guestId: string | null;
}

/** The author columns for a write by this viewer — the schema's check enforces the pair. */
export function viewerAuthor(viewer: ReviewViewer): MessageAuthor {
  return viewer.kind === "guest"
    ? { authorId: null, guestId: viewer.guestId }
    : { authorId: viewer.userId, guestId: null };
}

/** The viewer who reaches the project, as narrowed by the guard below. */
export type ProjectViewer = Extract<ReviewViewer, { kind: "member" }>;

/**
 * Whether this viewer may close a thread or reopen it: a member whose role allows it. A
 * predicate rather than a boolean so the caller that passes the check also gets the
 * account id the thread is stamped with.
 */
export function canResolveThreads(viewer: ReviewViewer): viewer is ProjectViewer {
  return viewer.kind === "member" && canResolve(viewer.role);
}

/** Whether this viewer may read threads and write remarks at all. */
export function canReview(viewer: ReviewViewer): boolean {
  return canComment(viewer.role);
}

/** Whether a signed-in account is behind this viewer — what the menu's shape follows. */
export function isSignedIn(viewer: ReviewViewer): boolean {
  return viewer.kind !== "guest";
}

/**
 * Whether this viewer wrote that message — the whole of "only the author edits or
 * deletes", which holds for guests too.
 *
 * Compared column by column rather than on one id: a guest id and an account id are
 * both opaque strings, and a single comparison would let one stand in for the other
 * if the two spaces ever met.
 */
export function isAuthoredBy(viewer: ReviewViewer, message: MessageAuthor): boolean {
  const mine = viewerAuthor(viewer);
  return mine.guestId === null
    ? message.authorId !== null && message.authorId === mine.authorId
    : message.guestId !== null && message.guestId === mine.guestId;
}
