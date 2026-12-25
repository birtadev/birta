// A daily ceiling on how many DIFFERENT people one account sends invitation emails to.
//
// The per-attempt throttles in access-rate-limit.ts bound how fast addresses can be
// probed; they reset within minutes, so on their own they let one account mail hundreds
// of strangers a day under the instance's name. A real owner invites a few people a week, so a
// cap per day costs them nothing.
//
// Counted from the rows the emails came from, not from a counter: invitations created
// in the window (revoked ones too — the email went out regardless) and memberships
// granted in it to an existing account. A membership the person ASKED for is not the
// owner reaching out, so a granted access request does not count. Accounts younger
// than INVITE_NEW_ACCOUNT_DAYS get the smaller cap: an account made for abuse is
// used on the day it was created.
//
// Serialised per owner, and a passing check reserves its new addresses in throttle_hit
// under its own bucket: the grant writes its rows only after the per-attempt throttle,
// so without the reservation a burst of parallel requests would all read the same
// count and together reach many times the cap. A reserved address whose email is then
// refused by a throttle still counts — the ceiling errs on the owner's side.

import { and, eq, gt, ne, notExists, sql } from "drizzle-orm";

import { getSharingConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { accessRequest, project, projectAccess, projectInvite, throttleHit, user } from "@/lib/db/schema";

/** The reservations of one owner: a bucket each, so the per-bucket index finds them. */
function reservationBucket(ownerId: string): string {
  return `invite-recipients:${ownerId}`;
}

/** Distinct addresses this owner's projects sent emails to since `cutoff`, lowercased, read through `db` (the caller's transaction). */
async function recentRecipients(
  db: Pick<ReturnType<typeof getDb>, "select">,
  ownerId: string,
  cutoff: Date,
): Promise<Set<string>> {
  const invited = await db
    .select({ email: projectInvite.email })
    .from(projectInvite)
    .innerJoin(project, eq(project.id, projectInvite.projectId))
    .where(and(eq(project.userId, ownerId), gt(projectInvite.createdAt, cutoff)));
  const granted = await db
    .select({ email: user.email })
    .from(projectAccess)
    .innerJoin(project, eq(project.id, projectAccess.projectId))
    .innerJoin(user, eq(user.id, projectAccess.userId))
    .where(
      and(
        eq(project.userId, ownerId),
        ne(projectAccess.userId, ownerId),
        gt(projectAccess.grantedAt, cutoff),
        notExists(
          db
            .select({ one: sql`1` })
            .from(accessRequest)
            .where(
              and(
                eq(accessRequest.projectId, projectAccess.projectId),
                eq(accessRequest.userId, projectAccess.userId),
                eq(accessRequest.status, "granted"),
              ),
            ),
        ),
      ),
    );
  return new Set([...invited, ...granted].map((r) => r.email.toLowerCase()));
}

/** When the account was created, or null when it does not exist (nothing to invite from). */
async function accountCreatedAt(ownerId: string): Promise<Date | null> {
  const [row] = await getDb().select({ createdAt: user.createdAt }).from(user).where(eq(user.id, ownerId)).limit(1);
  return row?.createdAt ?? null;
}

/**
 * Whether inviting `emails` keeps this owner within the day's ceiling on distinct
 * recipients, reserving the new ones when it does. An address already reached in the
 * window is free: re-sending to the same people is not the spread this bounds. A
 * refusal records nothing.
 */
export async function withinInviteRecipientCap(ownerId: string, emails: string[]): Promise<boolean> {
  const {
    INVITE_RECIPIENTS_WINDOW_SECONDS,
    INVITE_RECIPIENTS_MAX,
    INVITE_NEW_ACCOUNT_RECIPIENTS_MAX,
    INVITE_NEW_ACCOUNT_DAYS,
  } = getSharingConfig();
  // Date.now, not new Date(): tests move the clock by replacing Date.now.
  const now = Date.now();
  const createdAt = await accountCreatedAt(ownerId);
  if (createdAt === null) return false;
  const isNew = now - createdAt.getTime() < INVITE_NEW_ACCOUNT_DAYS * 86_400_000;
  const max = isNew ? INVITE_NEW_ACCOUNT_RECIPIENTS_MAX : INVITE_RECIPIENTS_MAX;
  const cutoff = new Date(now - INVITE_RECIPIENTS_WINDOW_SECONDS * 1000);
  const bucket = reservationBucket(ownerId);

  return getDb().transaction(async (tx) => {
    // One owner's checks run one at a time across machines, each seeing the last one's reservations.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('invite-recipients'), hashtext(${ownerId}))`);
    const reached = await recentRecipients(tx, ownerId, cutoff);
    const reserved = await tx
      .select({ email: throttleHit.key })
      .from(throttleHit)
      .where(and(eq(throttleHit.bucket, bucket), gt(throttleHit.at, cutoff)));
    for (const row of reserved) reached.add(row.email);
    const fresh = [...new Set(emails.map((email) => email.trim().toLowerCase()))].filter((e) => !reached.has(e));
    if (reached.size + fresh.length > max) return false;
    if (fresh.length > 0) {
      const at = new Date(now);
      const expiresAt = new Date(now + INVITE_RECIPIENTS_WINDOW_SECONDS * 1000);
      await tx.insert(throttleHit).values(fresh.map((key) => ({ bucket, key, at, expiresAt })));
    }
    return true;
  });
}
