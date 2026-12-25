// Getting a reader onto a site host — a project's address, its custom domain or a
// version's own address.
//
// The panel and the version live on different registrable domains — the panel on
// BETTER_AUTH_URL, versions under SITE_BASE_DOMAIN — so the
// panel's session cookie can never be read there, and the version's own pages must
// not be served from the panel origin (that is the host guard in the preview route,
// standing against stored XSS from a published site).
//
// So the panel hands the browser a one-time grant and redirects it to the version
// host, which exchanges the grant for a cookie of its own. Both carriers are the same
// shape: a JSON payload signed with the app secret.
//
// Neither carrier is trusted on its signature alone. The grant names a nonce that is
// spent in the database, so "once" holds across machines that start on demand; the
// cookie names the panel session it was minted from, so signing out of the panel
// takes the version address with it instead of leaving it open for the cookie's whole
// life (the address opens for a signed-in user).

import { createHmac, randomUUID } from "node:crypto";

import { and, eq, gt, lte } from "drizzle-orm";

import { getReviewConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { reviewGrantUse, session } from "@/lib/db/schema";

import { field, hostCookie, keyFor, liveUntil, pack, scopedCookieValue, unpack } from "./carrier";
import type { ReviewViewer } from "./viewer";

// Host-scoped by construction (lib/review/carrier.ts hostCookie): every site host ends
// up with its own, and a sibling subdomain cannot write it for another.
export const REVIEW_COOKIE = "__Host-birta_review";

// The guest's own carrier, separate from the one above because the two
// have nothing in common but their host: this one names no account and no panel
// session, so there is nothing to confirm it against, and it lives for as long as the
// browser keeps it rather than for a sitting. Host-scoped for the same reason — a
// guest of one version must not be a guest of another.
export const REVIEW_GUEST_COOKIE = "__Host-birta_review_guest";

// The path the version host answers review requests on. Its own reserved prefix,
// like the lead intake's "_forms": a site is free to use every other path.
export const REVIEW_PREFIX = "_review";

/**
 * What a carrier opens: a whole project on its own address and its custom
 * domain, or one version on the version's address. Signed into every carrier so one
 * minted for a version is useless on the project's address and the other way round,
 * even if the hosting layer ever let a cookie cross hosts.
 */
export type AccessScope = `p:${string}` | `v:${string}`;

/** The scope of a project's own address and of its custom domain. */
export function projectScope(projectId: string): AccessScope {
  return `p:${projectId}`;
}

/** The scope of one version's or the draft's own address. */
export function versionScope(token: string): AccessScope {
  return `v:${token}`;
}

interface GrantPayload {
  // Scope this grant is for; a grant minted for one address is useless on another.
  t: string;
  // Account the panel verified.
  u: string;
  // Expiry, epoch milliseconds.
  e: number;
  // Single-use marker.
  n: string;
}

interface SessionPayload {
  t: string;
  u: string;
  e: number;
  // Panel session this was minted from; it has to still be alive for the cookie to
  // mean anything.
  s: string;
}

// What the panel puts on the address it sends a reader back to when nobody is signed
// in and the project opens by link.
//
// Signed, single-use and short-lived, not a bare flag. A flag would be durable, and a
// durable one passed onward is worse than useless: it suppresses the trip through the
// panel, so a MEMBER — who has a session but no cookie on this host yet — would be
// handed a guest nickname on their own project instead of being recognised.
//
// What it does NOT close, stated so nobody reads more into it than is there: the gate
// mints a handoff for any anonymous caller on an open project, so somebody holding the
// link can fetch a fresh one and send THAT to a member. Inside its lifetime the member
// would then read one page as a guest. REVIEW_HANDOFF_TTL_SECONDS is how long that is
// possible, which is why it is seconds; the next navigation recognises them again.
interface HandoffPayload {
  t: string;
  e: number;
  // Single-use marker. Signing stops a mark being forged; this is what stops one being
  // FORWARDED — a guest who copies their address bar before the widget cleans it hands
  // over a mark their own browser has already spent.
  n: string;
}

interface GuestPayload {
  // Scope this guest belongs to. Carried even though the cookie is already host-scoped:
  // the check costs nothing and makes a mistake in the hosting layer unable to turn one
  // project's guest into another's.
  t: string;
  // The guest id the nickname row hangs off.
  g: string;
  e: number;
  // Until when the panel's answer "nobody is signed in here" holds. Past
  // it the next page navigation goes through the panel again, so a guest who has since
  // signed in, or been invited, stops being a guest; the id itself is kept.
  c: number;
}

/** Narrow an unpacked value to a grant that has not expired. */
function asGrant(value: unknown, now: number): GrantPayload | null {
  const e = liveUntil(value, now);
  const [t, u, n] = [field(value, "t"), field(value, "u"), field(value, "n")];
  if (e === null || t === null || u === null || n === null) return null;
  return { t, u, e, n };
}

/** Narrow an unpacked value to a session that has not expired. */
function asSession(value: unknown, now: number): SessionPayload | null {
  const e = liveUntil(value, now);
  const [t, u, s] = [field(value, "t"), field(value, "u"), field(value, "s")];
  if (e === null || t === null || u === null || s === null) return null;
  return { t, u, e, s };
}

/** Narrow an unpacked value to a handoff that has not expired. */
function asHandoff(value: unknown, now: number): HandoffPayload | null {
  const e = liveUntil(value, now);
  const [t, n] = [field(value, "t"), field(value, "n")];
  if (e === null || t === null || n === null || n === "") return null;
  return { t, e, n };
}

/** Narrow an unpacked value to a guest identity that has not expired. */
function asGuest(value: unknown, now: number): GuestPayload | null {
  const e = liveUntil(value, now);
  const [t, g] = [field(value, "t"), field(value, "g")];
  if (e === null || t === null || g === null || g === "") return null;
  const c: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "c") : null;
  return { t, g, e, c: typeof c === "number" ? c : 0 };
}

/** Mint the one-time grant the panel redirects an owner to the version host with. */
export function issueGrant(scope: AccessScope, userId: string, sessionId: string): string {
  const { REVIEW_GRANT_TTL_SECONDS } = getReviewConfig();
  return pack("grant", {
    t: scope,
    u: userId,
    e: Date.now() + REVIEW_GRANT_TTL_SECONDS * 1000,
    // The nonce carries the panel session across to the cookie, so the two halves of
    // the handshake are one credential rather than two.
    n: `${randomUUID()}.${sessionId}`,
  });
}

/**
 * Spend a grant for this version: returns the owner and the panel session it names,
 * or null when it is forged, stale, for another version, or already used.
 *
 * Claiming the nonce is an insert: the primary key decides the race, so two machines
 * handed the same grant cannot both accept it.
 */
export async function redeemGrant(
  value: string,
  scope: AccessScope,
): Promise<{ userId: string; sessionId: string } | null> {
  const now = Date.now();
  const grant = asGrant(unpack("grant", value), now);
  if (!grant || grant.t !== scope) return null;
  // Split on the first dot, and refuse when there is none: slicing from indexOf + 1
  // would hand back the whole nonce for a dotless one, which is not a session id.
  const dot = grant.n.indexOf(".");
  if (dot < 0) return null;
  const sessionId = grant.n.slice(dot + 1);
  if (sessionId === "") return null;

  const db = getDb();
  // Opportunistic sweep on the same path that writes. A row is done only when BOTH of
  // its jobs are: the grant can no longer be replayed, and the retry window has moved
  // past the spend. Sweeping on expiry alone would silently cap the retry window at
  // the grant's own lifetime, and raising one without the other would quietly restore
  // the loop this table exists to end.
  const { REVIEW_HANDSHAKE_RETRY_SECONDS } = getReviewConfig();
  await db
    .delete(reviewGrantUse)
    .where(
      and(
        lte(reviewGrantUse.expiresAt, new Date(now)),
        lte(reviewGrantUse.spentAt, new Date(now - REVIEW_HANDSHAKE_RETRY_SECONDS * 1000)),
      ),
    );
  try {
    await db.insert(reviewGrantUse).values({
      nonce: grant.n,
      sessionId,
      versionToken: scope,
      expiresAt: new Date(grant.e),
    });
  } catch (e: unknown) {
    // Already spent — by this machine or another one.
    if (isUniqueViolation(e)) return null;
    throw e;
  }
  return { userId: grant.u, sessionId };
}

// How many spent grants in the window mean the browser is not keeping the cookie. Two,
// not one: a single spend plus a return visit is what two tabs opened at once look
// like, and refusing that would turn an ordinary double click into a dead end. Two
// spends means a whole handshake was completed and thrown away twice.
const HANDSHAKES_BEFORE_GIVING_UP = 2;

/**
 * Whether this browser keeps completing handshakes for this version and coming back
 * for another. Each one worked, so what is failing is the cookie — and minting again
 * would only send it round once more, for ever. The panel is where this can be seen at
 * all: the version host cannot leave a marker with a browser that keeps nothing from
 * the version host.
 */
export async function handshakeKeepsFailing(
  sessionId: string,
  scope: AccessScope,
): Promise<boolean> {
  const { REVIEW_HANDSHAKE_RETRY_SECONDS } = getReviewConfig();
  const since = new Date(Date.now() - REVIEW_HANDSHAKE_RETRY_SECONDS * 1000);
  const spent = await getDb()
    .select({ nonce: reviewGrantUse.nonce })
    .from(reviewGrantUse)
    .where(
      and(
        eq(reviewGrantUse.sessionId, sessionId),
        eq(reviewGrantUse.versionToken, scope),
        gt(reviewGrantUse.spentAt, since),
      ),
    )
    .limit(HANDSHAKES_BEFORE_GIVING_UP);
  return spent.length >= HANDSHAKES_BEFORE_GIVING_UP;
}

/** The Set-Cookie value that keeps this account on this address for a sitting. */
export function issueSessionCookie(
  scope: AccessScope,
  userId: string,
  sessionId: string,
): string {
  const { REVIEW_SESSION_TTL_SECONDS } = getReviewConfig();
  const value = pack("session", {
    t: scope,
    u: userId,
    e: Date.now() + REVIEW_SESSION_TTL_SECONDS * 1000,
    s: sessionId,
  });
  return hostCookie(REVIEW_COOKIE, scope, value, REVIEW_SESSION_TTL_SECONDS);
}

/**
 * The mark the panel puts on the page it sends a reader back to.
 *
 * Its whole job is to say "the panel has already looked at this request and found
 * nobody signed in", so the version host serves the page instead of bouncing it back
 * for ever. It grants nothing on its own: the host still checks that the project opens
 * its versions by link before it issues anything.
 *
 * The same short life as the account grant, and for the same reason — it only has to
 * survive one redirect.
 */
export function issueGuestHandoff(scope: AccessScope): string {
  const { REVIEW_HANDOFF_TTL_SECONDS } = getReviewConfig();
  return pack("handoff", {
    t: scope,
    e: Date.now() + REVIEW_HANDOFF_TTL_SECONDS * 1000,
    n: randomUUID(),
  });
}

// Handoffs already used, held until they would have expired anyway.
//
// In process, not in the database. What a handoff opens is a version its project has
// made public, so a replay landing on a second machine costs nobody anything the link
// itself does not already give — and the grant's nonce table buys "once
// installation-wide" at the price of a write per redemption, which a guest pays on
// every page they open. The short lifetime above is what actually bounds this; the map
// is the cheap half.
const spentHandoffs = new Map<string, number>();

// When to walk the whole map instead of just adding to it. Entries live for the
// handoff's own lifetime, so this holds that much of the mint traffic; past this many
// it is worth the walk.
const SWEEP_HANDOFFS_ABOVE = 10_000;

/**
 * Spend a handoff for this version: true once, then never again.
 *
 * Forwarding is the case this exists for. A guest whose widget never ran — a page
 * with no closing body tag, one too large to splice, one whose own CSP blocks the
 * script — keeps the mark in their address bar, and the URL they paste to the owner
 * would otherwise suppress the very trip through the panel that recognises them.
 */
export function spendGuestHandoff(value: string | null, scope: AccessScope): boolean {
  if (value === null || value === "") return false;
  const now = Date.now();
  const carried = asHandoff(unpack("handoff", value), now);
  if (carried === null || carried.t !== scope) return false;
  // Walked only once the map has grown past what a normal minute of traffic leaves in
  // it — the same threshold and the same reason as the compacting window in
  // lib/rate-limit.ts: a sweep on every call is O(n) on the guest's own critical path.
  if (spentHandoffs.size > SWEEP_HANDOFFS_ABOVE) {
    for (const [nonce, expires] of spentHandoffs) {
      if (expires <= now) spentHandoffs.delete(nonce);
    }
  }
  if (spentHandoffs.has(carried.n)) return false;
  spentHandoffs.set(carried.n, carried.e);
  return true;
}

/** Forget every spent handoff — for tests, which share this module-level state. */
export function resetGuestHandoffs(): void {
  spentHandoffs.clear();
}

/**
 * A guest identity for this project's address, as a Set-Cookie value. `guestId` keeps the
 * one the browser already carries — a re-check through the panel confirms nobody is signed
 * in, it does not rename the guest.
 *
 * The id is minted here rather than stored first: the row that carries the nickname
 * is written when the widget asks for its state, so a crawler following the link — or
 * a preview card fetching it — costs nothing at all. The signature is what makes the
 * id worth anything: without it a reader could put someone else's guest id in their
 * own cookie and edit that person's remarks.
 *
 * Long-lived on purpose. The nickname "lives in the guest's browser until its data is
 * cleared", and there is no session behind it to expire against. What
 * expires within a sitting is only the check, `c`.
 */
export function issueGuestCookie(
  scope: AccessScope,
  guestId: string = randomUUID(),
): { cookie: string; guestId: string } {
  const { REVIEW_GUEST_TTL_SECONDS, REVIEW_SESSION_TTL_SECONDS } = getReviewConfig();
  const now = Date.now();
  const value = pack("guest", {
    t: scope,
    g: guestId,
    e: now + REVIEW_GUEST_TTL_SECONDS * 1000,
    c: now + REVIEW_SESSION_TTL_SECONDS * 1000,
  });
  return { cookie: hostCookie(REVIEW_GUEST_COOKIE, scope, value, REVIEW_GUEST_TTL_SECONDS), guestId };
}

/** The guest this browser carries here, and whether the panel's check still holds. */
export interface CarriedGuest {
  guestId: string;
  fresh: boolean;
}

/**
 * The guest this browser carries for this scope, or null.
 *
 * Signature alone, with no lookup: there is nothing to look it up against until the
 * nickname row exists, and the row is created from this id rather than the other way
 * round. What bounds it is the project's general access, checked per request by the
 * caller — the moment the owner makes the project private, this stops meaning
 * anything.
 */
export function readGuest(req: Request, scope: AccessScope): CarriedGuest | null {
  const raw = scopedCookieValue(req, REVIEW_GUEST_COOKIE, scope);
  if (raw === null) return null;
  const now = Date.now();
  const carried = asGuest(unpack("guest", raw), now);
  if (carried === null || carried.t !== scope) return null;
  return { guestId: carried.g, fresh: carried.c > now };
}

/**
 * Owner id the cookie claims for this version address, on its signature alone.
 *
 * Enough for a sub-resource: an asset is only ever fetched for a page that was itself
 * checked, and reaching it needs a cookie that is signed, host-scoped and short-lived.
 * A page load pulls dozens of them, and asking the database about the panel session
 * once per image would double the queries behind every version anyone opens.
 *
 * The price is stated plainly: signing out does not cut a browser off from this
 * version's ASSETS at once — pages stop immediately, assets keep answering until the
 * cookie expires (REVIEW_SESSION_TTL_SECONDS). The exposure is one owner's own
 * version on one machine for that window, which is why the window is a small number
 * of minutes' worth of config and not a day.
 */
export function reviewViewerClaim(req: Request, scope: AccessScope): string | null {
  return readSession(req, scope)?.u ?? null;
}

/** The cookie's payload for this version, verified and parsed once. */
function readSession(req: Request, scope: AccessScope): SessionPayload | null {
  const raw = scopedCookieValue(req, REVIEW_COOKIE, scope);
  if (raw === null) return null;
  const carried = asSession(unpack("session", raw), Date.now());
  return carried && carried.t === scope ? carried : null;
}

/**
 * The same, confirmed against the panel session the cookie was minted from — so
 * signing out of Birta closes the version address too, rather than leaving it open
 * until the cookie lapses. Every page and the whole review surface go
 * through this.
 *
 * Everything that is NOT an HTML page does not, and that is the one thing signing out
 * does not reach: every other stored file — a stylesheet or a script, but equally a
 * .json, .txt or .xml, which on a data-driven site is the content rather than the
 * chrome — keeps answering on the claim until the cookie itself lapses. It is
 * reachable only by someone who already holds that cookie, and only file by file,
 * since the page naming them is closed; what it buys is not paying for a session
 * lookup forty times over on every page anyone opens. REVIEW_SESSION_TTL_SECONDS is
 * how long that lasts, which is why it is an hour rather than a day.
 */
export async function reviewViewerId(
  req: Request,
  scope: AccessScope,
): Promise<string | null> {
  const carried = readSession(req, scope);
  if (carried === null) return null;

  const [live] = await getDb()
    .select({ id: session.id })
    .from(session)
    .where(
      and(
        eq(session.id, carried.s),
        eq(session.userId, carried.u),
        gt(session.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return live ? carried.u : null;
}

/**
 * The key a page keeps this reader's live-update choice under: one per
 * reader per version, so two accounts sharing a browser each keep their own. Derived,
 * never the id itself — the page shares an origin with whatever the site runs, and
 * no account or guest id ever travels to it.
 */
export function liveKeyFor(viewer: ReviewViewer, scope: AccessScope): string {
  const who = viewer.kind === "guest" ? `g:${viewer.guestId}` : `u:${viewer.userId}`;
  return createHmac("sha256", keyFor("live")).update(`${scope}\u0000${who}`).digest("base64url").slice(0, 22);
}
