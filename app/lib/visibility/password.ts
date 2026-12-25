// The password on a project open by link: how it is kept, how a
// browser remembers it, and how many wrong guesses a browser gets.
//
// Kept encrypted rather than hashed because the owner reads and copies it back in the
// access window. It opens one project's address and nothing else — no account,
// no panel — which is what makes a reversible store acceptable here.

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { and, eq, isNull, sql } from "drizzle-orm";

import { PASSWORD_MIN_LENGTH } from "@/lib/publish/projects-access";

import { clientIp } from "@/lib/analytics/visitor";
import { getReviewConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { passwordAttempt, project } from "@/lib/db/schema";
import type { Project } from "@/lib/projects/repo";
import { field, hostCookie, keyFor, liveUntil, pack, scopedCookieValue, unpack } from "@/lib/review/carrier";
import { openText, sealText } from "@/lib/sealed";

// The browser's memory of a correct password. Host-scoped like every carrier, so a
// project's address and its custom domain each remember it on their own.
export const PASSWORD_COOKIE = "__Host-birta_pass";

/** Encrypt a password for the project row. */
export function encryptPassword(plain: string): string {
  return sealText("password-cipher", plain);
}

/** The stored password in the clear, or null when the stored value cannot be read. */
export function decryptPassword(stored: string | null): string | null {
  return openText("password-cipher", stored);
}

/** Whether a password is what the visitor must type before this project opens. */
export function passwordGuards(target: Project): boolean {
  return target.generalAccess === "link" && target.passwordOn;
}

/** The Set-Cookie value a correct password leaves with this browser. */
export function issuePasswordCookie(target: Project): string {
  const { REVIEW_GUEST_TTL_SECONDS } = getReviewConfig();
  const value = pack("password", {
    p: target.id,
    s: target.passwordStamp ?? "",
    e: Date.now() + REVIEW_GUEST_TTL_SECONDS * 1000,
  });
  // Lives as long as a guest's nickname: "until the browser's data is cleared" is the
  // promise for both, and a changed password ends it through the stamp, not the clock.
  return hostCookie(PASSWORD_COOKIE, `p:${target.id}`, value, REVIEW_GUEST_TTL_SECONDS);
}

/**
 * Whether this browser remembers the password the project has NOW. A change or a
 * switch-off gives the project a new stamp, which is all it takes to forget it in
 * every browser at once.
 */
export function passwordRemembered(req: Request, target: Project): boolean {
  const raw = scopedCookieValue(req, PASSWORD_COOKIE, `p:${target.id}`);
  if (raw === null || target.passwordStamp === null) return false;
  const carried = unpack("password", raw);
  if (liveUntil(carried, Date.now()) === null) return false;
  return field(carried, "p") === target.id && field(carried, "s") === target.passwordStamp;
}

/**
 * What the attempts are counted under: the browser's address. Not the guest cookie —
 * dropping it or taking a fresh nickname would buy a fresh set of guesses. Keyed —
 * never the raw address — so the table holds nothing a reader of it could turn back
 * into one.
 */
export function browserKeyOf(req: Request): string {
  return `a:${createHmac("sha256", keyFor("password")).update(clientIp(req)).digest("base64url")}`;
}

/** Constant-time comparison of what was typed against the stored password. */
function samePassword(given: string, stored: string): boolean {
  const a = createHmac("sha256", keyFor("password")).update(given).digest();
  const b = createHmac("sha256", keyFor("password")).update(stored).digest();
  return timingSafeEqual(a, b);
}

/** The minutes left of a pause, rounded up so "try in 0 min" is never said. */
function minutesUntil(until: Date, now: number): number {
  return Math.max(1, Math.ceil((until.getTime() - now) / 60_000));
}

// The longest pause is the configured one times 2^6: with 15 minutes, 16 hours.
const MAX_PAUSE_DOUBLINGS = 6;

export type PasswordAttempt = { kind: "ok" } | { kind: "wrong" } | { kind: "paused"; minutes: number };

/**
 * Check one typed password from one browser. A correct one clears the
 * count; the limit of wrong ones in a row closes input for the pause, and the answer
 * names the minutes left. A pause that follows another within a day is twice as long.
 *
 * The attempt is counted BEFORE the password is compared, in one upsert: a burst of
 * guesses sent at once each takes its own number, and those past the limit are never
 * compared at all. Checking the lock first and counting after would let every guess of
 * the burst through the check.
 */
export async function tryPassword(
  target: Project,
  browserKey: string,
  given: string,
): Promise<PasswordAttempt> {
  const { PROJECT_PASSWORD_MAX_FAILURES, PROJECT_PASSWORD_PAUSE_SECONDS } = getReviewConfig();
  const db = getDb();
  const now = Date.now();
  const key = and(eq(passwordAttempt.projectId, target.id), eq(passwordAttempt.browserKey, browserKey));
  // A live pause leaves the row as it is; an expired one starts the count over.
  const paused = sql`${passwordAttempt.lockedUntil} is not null and ${passwordAttempt.lockedUntil} > now()`;
  const [slot] = await db
    .insert(passwordAttempt)
    .values({ projectId: target.id, browserKey, failures: 1 })
    .onConflictDoUpdate({
      target: [passwordAttempt.projectId, passwordAttempt.browserKey],
      set: {
        failures: sql`case when ${paused} then ${passwordAttempt.failures} else ${passwordAttempt.failures} + 1 end`,
        lockedUntil: sql`case when ${paused} then ${passwordAttempt.lockedUntil} else null end`,
        // A caller who has stayed away for a day starts from the shortest pause again.
        pauses: sql`case when ${passwordAttempt.updatedAt} < now() - interval '1 day' then 0 else ${passwordAttempt.pauses} end`,
        updatedAt: sql`now()`,
      },
    })
    .returning({
      failures: passwordAttempt.failures,
      lockedUntil: passwordAttempt.lockedUntil,
      pauses: passwordAttempt.pauses,
    });
  if (slot?.lockedUntil && slot.lockedUntil.getTime() > now) {
    return { kind: "paused", minutes: minutesUntil(slot.lockedUntil, now) };
  }
  const taken = slot?.failures ?? 1;

  const stored = decryptPassword(target.passwordCipher);
  if (taken <= PROJECT_PASSWORD_MAX_FAILURES && stored !== null && samePassword(given, stored)) {
    await db.delete(passwordAttempt).where(key);
    return { kind: "ok" };
  }
  if (taken < PROJECT_PASSWORD_MAX_FAILURES) return { kind: "wrong" };
  // Each pause in a row doubles, so guessing on gets slower rather than merely interrupted.
  const before = slot?.pauses ?? 0;
  const until = new Date(now + PROJECT_PASSWORD_PAUSE_SECONDS * 1000 * 2 ** Math.min(before, MAX_PAUSE_DOUBLINGS));
  // Written from what this guess read, not added to: a burst of guesses that reach the
  // limit together is one pause, and must not count as many.
  await db
    .update(passwordAttempt)
    .set({ failures: 0, lockedUntil: until, pauses: before + 1 })
    .where(key);
  return { kind: "paused", minutes: minutesUntil(until, now) };
}

export type PasswordChange = { on: false } | { on: true; password: string };

/**
 * Switch the password or set a new one. Refused when it is too short.
 * Every change — a new value or the switch going off — takes a new stamp, so every
 * browser forgets the old one; the stored value survives the switch going off, so it
 * is there to prefill when the owner turns it back on.
 */
export async function setProjectPassword(
  target: Project,
  change: PasswordChange,
): Promise<Project | "too_short" | null> {
  if (change.on && change.password.length < PASSWORD_MIN_LENGTH) return "too_short";
  const next = change.on
    ? { passwordOn: true, passwordCipher: encryptPassword(change.password), passwordStamp: randomUUID() }
    : { passwordOn: false, passwordStamp: randomUUID() };
  const [row] = await getDb()
    .update(project)
    .set(next)
    .where(and(eq(project.id, target.id), isNull(project.deletedAt)))
    .returning();
  return row ?? null;
}
