// Upload addresses of a draft and the lease that keeps a send's files appearing at
// once. The address is handed out as a URL whose last segment is a random
// token; only that token's hash is stored, so the table can't give an address back.

import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, eq, gt, lt, or } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { draftLock, draftUpload, type StoredUploadAnswer } from "@/lib/db/schema";
import { logger } from "@/lib/logger";

// How long an address takes a send.
export const ADDRESS_TTL_MS = 15 * 60_000;
// How long one send may take to arrive.
export const RECEIVE_DEADLINE_MS = 5 * 60_000;
// A busy mark older than the receive deadline plus a margin belongs to a send that
// died without releasing it; the address is open again. A live send renews its mark
// once received (touchUpload), so the lease wait and the write phase get the same span.
const STALE_BUSY_MS = RECEIVE_DEADLINE_MS + 60_000;
// A live holder renews its lease this often, however long its work takes.
const LEASE_BEAT_MS = 15_000;
// A lease not renewed for this long belongs to a holder that died; it is taken over.
const STALE_LEASE_MS = 60_000;
// Addresses expired longer than this are of no use even for a repeat; they go.
const KEEP_EXPIRED_MS = 24 * 60 * 60_000;
// How often a waiter looks at the lease again.
const LEASE_POLL_MS = 200;

export type UploadAddressRow = typeof draftUpload.$inferSelect;

/** The token's stored form: a lookup key that can't be turned back into the address. */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface IssuedAddress {
  token: string;
  expiresAt: Date;
}

/**
 * Issue a new address for one draft. Every call issues a fresh one; the call
 * also clears this draft's addresses that expired long ago, so the table stays small
 * without a scheduled job.
 */
export async function issueUploadAddress(input: {
  publicationId: string;
  version: number;
  projectId: string;
  projectSlug: string;
  userId: string;
  clientId: string;
}): Promise<IssuedAddress> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const expiresAt = new Date(now + ADDRESS_TTL_MS);
  const db = getDb();
  await db
    .delete(draftUpload)
    .where(
      and(
        eq(draftUpload.publicationId, input.publicationId),
        lt(draftUpload.expiresAt, new Date(now - KEEP_EXPIRED_MS)),
      ),
    );
  await db.insert(draftUpload).values({
    id: randomUUID(),
    tokenHash: hashToken(token),
    ...input,
    expiresAt,
  });
  return { token, expiresAt };
}

/** The address a token names, or null for one never issued (or long cleared). */
export async function findUploadByToken(token: string): Promise<UploadAddressRow | null> {
  const [row] = await getDb()
    .select()
    .from(draftUpload)
    .where(eq(draftUpload.tokenHash, hashToken(token)))
    .limit(1);
  return row ?? null;
}

/**
 * Take an address for one send. A conditional update, so of two sends arriving
 * together exactly one gets it. A busy mark left by a send that died is
 * taken over once stale. The claim's time when taken, which the send renews it by.
 */
export async function claimUpload(id: string): Promise<Date | null> {
  const now = new Date();
  const rows = await getDb()
    .update(draftUpload)
    .set({ state: "busy", busySince: now })
    .where(
      and(
        eq(draftUpload.id, id),
        // A column-typed comparison: a bare Date inside a raw sql template is not
        // serialised by the production driver.
        gt(draftUpload.expiresAt, now),
        or(
          eq(draftUpload.state, "open"),
          and(
            eq(draftUpload.state, "busy"),
            lt(draftUpload.busySince, new Date(now.getTime() - STALE_BUSY_MS)),
          ),
        ),
      ),
    )
    .returning({ id: draftUpload.id });
  return rows.length > 0 ? now : null;
}

/**
 * Renew a send's busy mark once its body is in, so the lease wait and the write phase
 * that follow never let a retry take the address over as stale. The renewed
 * time, or null when the mark is no longer this send's.
 */
export async function touchUpload(id: string, claimedAt: Date): Promise<Date | null> {
  const now = new Date();
  const rows = await getDb()
    .update(draftUpload)
    .set({ busySince: now })
    .where(and(eq(draftUpload.id, id), eq(draftUpload.state, "busy"), eq(draftUpload.busySince, claimedAt)))
    .returning({ id: draftUpload.id });
  return rows.length > 0 ? now : null;
}

/** Give a busy address back: the send was refused in a way that doesn't use it up. */
export async function releaseUpload(id: string): Promise<void> {
  await getDb()
    .update(draftUpload)
    .set({ state: "open", busySince: null })
    .where(and(eq(draftUpload.id, id), eq(draftUpload.state, "busy")));
}

/** Record that the address took its one send, with the answer a repeat replays. */
export async function markUploadUsed(id: string, result: StoredUploadAnswer): Promise<void> {
  await getDb()
    .update(draftUpload)
    .set({ state: "used", usedAt: new Date(), busySince: null, result })
    .where(eq(draftUpload.id, id));
}

/** Try once to take the draft's lease; a stale one is taken over. */
async function tryAcquireLease(publicationId: string, holder: string): Promise<boolean> {
  const db = getDb();
  const inserted = await db
    .insert(draftLock)
    .values({ publicationId, holder, since: new Date() })
    .onConflictDoNothing()
    .returning({ holder: draftLock.holder });
  if (inserted.length > 0) return true;
  const taken = await db
    .update(draftLock)
    .set({ holder, since: new Date() })
    .where(
      and(
        eq(draftLock.publicationId, publicationId),
        lt(draftLock.since, new Date(Date.now() - STALE_LEASE_MS)),
      ),
    )
    .returning({ holder: draftLock.holder });
  return taken.length > 0;
}

/** Let go of a lease this holder has (a taken-over one is no longer ours to drop). */
async function releaseLease(publicationId: string, holder: string): Promise<void> {
  await getDb()
    .delete(draftLock)
    .where(and(eq(draftLock.publicationId, publicationId), eq(draftLock.holder, holder)));
}

/** Pause between lease polls. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Poll for the draft's lease until held or `waitMs` passes; the holder id when held. */
async function acquireWithin(publicationId: string, waitMs: number): Promise<string | null> {
  const holder = randomUUID();
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (await tryAcquireLease(publicationId, holder)) return holder;
    if (Date.now() >= deadline) return null;
    await pause(LEASE_POLL_MS);
  }
}

/** Renew a held lease; a failed renewal is logged, the next beat tries again. */
async function renewLease(publicationId: string, holder: string, onBeat?: () => Promise<void>): Promise<void> {
  try {
    const renewed = await getDb()
      .update(draftLock)
      .set({ since: new Date() })
      .where(and(eq(draftLock.publicationId, publicationId), eq(draftLock.holder, holder)))
      .returning({ holder: draftLock.holder });
    // Taken over after a stall: the work goes on unfenced, so leave a trace of it.
    if (renewed.length === 0) logger.warn("draft_lease.lost", { publicationId, holder });
    if (onBeat) await onBeat();
  } catch (e: unknown) {
    logger.warn("draft_lease.renew_failed", { publicationId, error: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * Run work holding the lease, renewing it while the work runs, so a long write or
 * restore is never mistaken for a dead holder and taken over halfway.
 */
async function holdWhile<T>(
  publicationId: string,
  holder: string,
  work: () => Promise<T>,
  onBeat?: () => Promise<void>,
): Promise<T> {
  const beat = setInterval(() => void renewLease(publicationId, holder, onBeat), LEASE_BEAT_MS);
  try {
    return await work();
  } finally {
    clearInterval(beat);
    await releaseQuietly(publicationId, holder);
  }
}

export type LeaseOutcome<T> = { kind: "done"; value: T } | { kind: "timed-out" };

/**
 * Run a send's write phase holding the draft's lease, so publishing or discarding
 * that draft never lands between its first write and its last. Gives up after
 * `waitMs` without running: the send is then answered as not stored. `onBeat` runs
 * with every renewal, for whatever else must stay marked live meanwhile.
 */
export async function withDraftLease<T>(
  publicationId: string,
  waitMs: number,
  work: () => Promise<T>,
  onBeat?: () => Promise<void>,
): Promise<LeaseOutcome<T>> {
  const holder = await acquireWithin(publicationId, waitMs);
  if (holder === null) return { kind: "timed-out" };
  return { kind: "done", value: await holdWhile(publicationId, holder, work, onBeat) };
}

/**
 * Drop a lease without letting a failure override what the work under it did: a lease
 * left behind goes stale and is taken over, a send answered wrongly does not.
 */
async function releaseQuietly(publicationId: string, holder: string): Promise<void> {
  try {
    await releaseLease(publicationId, holder);
  } catch (e: unknown) {
    logger.warn("draft_lease.release_failed", {
      publicationId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * Publish, discard or replace a draft holding its lease, so it sees a send either
 * wholly or not at all. It waits as long as a send's lease is alive — renewed —
 * however long that send's write or restore takes; a lease left by a crashed process
 * stops being renewed and is taken over within a minute.
 */
export async function underDraftLease<T>(publicationId: string, work: () => Promise<T>): Promise<T> {
  const holder = randomUUID();
  while (!(await tryAcquireLease(publicationId, holder))) await pause(LEASE_POLL_MS);
  return holdWhile(publicationId, holder, work);
}
