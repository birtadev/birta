// Shorthands for the two kinds of author a remark can have, so the
// tests that only care about "someone wrote this" do not spell the pair out.

import type { MessageAuthor } from "@/lib/review/viewer";

/** A remark written by an account — the owner or a member of the project. */
export function account(userId: string): MessageAuthor {
  return { authorId: userId, guestId: null };
}

/** A remark written by someone who opened the version by link. */
export function guest(guestId: string): MessageAuthor {
  return { authorId: null, guestId };
}
