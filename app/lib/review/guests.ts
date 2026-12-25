// The nickname a guest reviews a project under, and where it
// comes from.
//
// Apart from lib/review/repo.ts because it answers a different question: that module
// is about threads and messages of a version, this one is about who a person without
// an account IS on that project. The two meet only where a message is signed.
//
// The row is written the first time the widget asks for its state, not when the page
// is served: the id already exists by then (it is in the signed cookie), so nothing is
// lost by waiting — and a crawler, a chat's link preview or anything else that fetches
// the page without running scripts leaves no trace at all.

import { and, count, eq, sql } from "drizzle-orm";

import { getReviewConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { isUniqueViolation, uniqueViolationConstraint } from "@/lib/db/errors";
import { reviewGuest, reviewMessage, reviewThread } from "@/lib/db/schema";
import type { Locale } from "@/lib/locale/locales";

import { guestNickname } from "./nicknames";

/** A guest as every reader sees them: the id their messages hang off, and their name. */
export interface GuestIdentity {
  id: string;
  nickname: string;
}

// The per-project nickname index, so an allocation can tell "that name is taken in
// this project" from every other unique violation on the table — which means this
// guest id was written by a request racing this one. Matches review-schema.ts.
const NICKNAME_CONSTRAINT = "review_guest_project_nickname_idx";

// How many names to try before giving up. Well past what the birthday bound needs for
// the guests a project can realistically have, and the names carry a number from the
// tenth attempt on, so reaching the end of this means something is wrong rather than
// merely unlucky.
const ALLOC_ATTEMPTS = 25;

/**
 * The guest this id names in this project, issuing a nickname the first time.
 *
 * Uniqueness is decided by the index rather than by a lookup: two people opening the
 * same link in the same second would both read "free" and both take the same name.
 *
 * The promise is "no two GUESTS of the project share a name". An account
 * signing with a name that happens to read like an issued one is not prevented — an
 * account can be renamed at any time, so nothing checked here could stay true anyway.
 */
export async function ensureGuest(
  projectId: string,
  guestId: string,
  locale: Locale,
): Promise<GuestIdentity | null> {
  const existing = await findGuest(projectId, guestId);
  if (existing) return existing;

  // The ceiling on how many people one project may have issued names to. It bounds
  // the table where nothing else can: the row is written for an unauthenticated
  // reader. Set well above any real audience, so a reader who hits it is not one.
  const { REVIEW_MAX_GUESTS_PER_PROJECT } = getReviewConfig();
  if ((await countGuests(projectId)) >= REVIEW_MAX_GUESTS_PER_PROJECT) return null;

  const db = getDb();
  const taken = await namesSigned(projectId);
  for (let attempt = 1; attempt <= ALLOC_ATTEMPTS; attempt++) {
    const nickname = guestNickname(locale, attempt);
    if (taken.has(nickname.toLowerCase())) continue;
    try {
      await db.insert(reviewGuest).values({ id: guestId, projectId, nickname });
      return { id: guestId, nickname };
    } catch (e: unknown) {
      if (!isUniqueViolation(e)) throw e;
      // The name went to someone else — try another. Any other unique violation is
      // this very id landing from a request that raced us, so read back what it wrote.
      if (uniqueViolationConstraint(e) === NICKNAME_CONSTRAINT) continue;
      const raced = await findGuest(projectId, guestId);
      if (raced) return raced;
      throw e;
    }
  }
  // Every attempt past the tenth carries a distinct number, so a run this long is not
  // bad luck. Null rather than a throw: the caller's answer is a page without a name
  // to sign with, the same graceful shape as the ceiling above.
  return null;
}

/**
 * Guest names the project's threads are already signed with, beyond the issued names
 * the unique index covers: a guest row may be gone while the signature on its message
 * stays. Lowercased, like the index.
 */
async function namesSigned(projectId: string): Promise<Set<string>> {
  const signed = await getDb()
    .selectDistinct({ name: sql<string>`lower(${reviewMessage.signature})` })
    .from(reviewMessage)
    .innerJoin(reviewThread, eq(reviewMessage.threadId, reviewThread.id))
    .where(and(eq(reviewThread.projectId, projectId), eq(reviewMessage.authorKind, "guest")));
  return new Set(signed.map((row) => row.name));
}

/** How many guests this project has issued names to — what the ceiling counts. */
async function countGuests(projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(reviewGuest)
    .where(eq(reviewGuest.projectId, projectId));
  return row?.total ?? 0;
}

/** One guest of one project, or null — scoped so an id never crosses projects. */
export async function findGuest(projectId: string, guestId: string): Promise<GuestIdentity | null> {
  const [row] = await getDb()
    .select({ id: reviewGuest.id, nickname: reviewGuest.nickname })
    .from(reviewGuest)
    .where(and(eq(reviewGuest.id, guestId), eq(reviewGuest.projectId, projectId)))
    .limit(1);
  return row ?? null;
}
