// Where the feed's four kinds of row come from.
//
// Two of them are aggregates: a day's leads through one form, and a day's remarks on
// one version, each collapsed in SQL. The day is cut in UTC, which is the day the
// feed's own divider uses (lib/format.ts) — so a collapsed row can never straddle two
// dates, which is what a feed needs.
//
// What the collapsing costs, on the record. The grouping key is an expression over the
// day, and the order is over a group's newest row, so neither can be served by an index
// on the raw timestamp: a page of the feed groups every lead — or every remark — the
// project has, and the first page has no bound at all to narrow it with. The bound the
// later pages DO get cannot be tightened past the day boundary without truncating a
// group and counting it twice, which is the bug it was written to fix.
//
// Accepted rather than indexed: an expression index would leave page one exactly as it
// is, since page one has no predicate to match, and a project's leads are bounded by
// its intake throttle. If a project ever
// does grow past what one grouping can carry, the answer is a stored per-day rollup,
// not another index.
//
// Every aggregate timestamp is mapped through its own column's reader: a raw sql``
// expression has no type of its own, so the driver hands back whatever it feels like —
// a Date on one, a string on another — and the merge orders Dates.
//
// Every timestamp is truncated to milliseconds, for the ordering AND for the keyset
// comparison: the columns store microseconds, a JS Date carries milliseconds, and
// comparing full precision against a millisecond cursor silently drops the rows that
// share that millisecond.

import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  lead,
  leadForm,
  projectAccess,
  publication,
  reviewMessage,
  reviewThread,
  user,
} from "@/lib/db/schema";
import { accountSignature } from "@/lib/projects/authors";

import { windowFor, type EventsCursor, type FeedEvent } from "./feed-cursor";
import { isVersionRow } from "./repo";

/**
 * A text tie-break key, ordered the way JavaScript orders it.
 *
 * Both halves of the keyset have to agree: the SQL window below decides which rows
 * come back, and `isBefore` in feed-cursor.ts re-checks them at the boundary instant.
 * A database collation (en_US and friends) ignores punctuation at the first level, so
 * `'a-b' < 'ab0'` there and not in JS — and a row SQL returned would be dropped by the
 * belt and vanish from every page. Every key here is ASCII (a form key, a uuid), and
 * on ASCII the C collation and JS string comparison are the same order.
 */
function ordered(key: SQL): SQL {
  return sql`${key} collate "C"`;
}

/**
 * The keyset condition for one source: its `at` expression, its tie-break key
 * expression, and where the previous page stopped.
 *
 * The timestamp crosses as an ISO string plus a cast — a raw Date inside a sql``
 * fragment is not serialized by the postgres driver (pglite is more forgiving, so
 * tests alone would not catch it).
 */
function keysetCondition(
  before: EventsCursor | undefined,
  kind: FeedEvent["kind"],
  at: SQL,
  key: SQL,
): SQL | undefined {
  const window = windowFor(before, kind);
  if (window.mode === "all") return undefined;
  const boundary = window.at.toISOString();
  if (window.mode === "before") return sql`${at} < ${boundary}::timestamptz`;
  if (window.mode === "atOrBefore") return sql`${at} <= ${boundary}::timestamptz`;
  // Row-value comparison keeps the keyset stable across equal timestamps.
  return typeof window.key === "string"
    ? sql`(${at}, ${ordered(key)}) < (${boundary}::timestamptz, ${window.key} collate "C")`
    : sql`(${at}, ${key}) < (${boundary}::timestamptz, ${window.key})`;
}

/**
 * The rows an aggregate source can drop before grouping — and the trap in doing it.
 *
 * The bound has to be one a WHOLE GROUP is on one side of. A group's timestamp is the
 * newest of its rows, so bounding rows by the cursor itself would not exclude a group
 * whose newest row is above the cursor: it would TRUNCATE it, lowering its max until
 * it qualified again, and the day already shown would come back on the next page with
 * the leftover half of its count.
 *
 * The day is part of every grouping key here, so the cut is made at a day boundary
 * instead: everything from the day AFTER the cursor's is dropped, which takes whole
 * groups and never part of one. What is left is decided by the HAVING, on counts and
 * a max that no filter has touched. Expressed as a plain range on the column so the
 * index still applies — the same reason it exists at all.
 */
function rowsBefore(before: EventsCursor | undefined, at: SQL): SQL | undefined {
  if (before === undefined) return undefined;
  const cursor = before.at;
  const dayAfter = new Date(
    Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate() + 1),
  );
  return sql`${at} < ${dayAfter.toISOString()}::timestamptz`;
}

// The go-live time of a version: publishedAt, or createdAt for legacy pre-draft rows.
const VERSION_AT = sql`date_trunc('milliseconds', coalesce(${publication.publishedAt}, ${publication.createdAt}))`;

/**
 * Published-version events, newest first by go-live time, keyset-paginated
 * and independent of the 10-version history window — the feed can walk the whole
 * history. Drafts and rejected attempts are not events: nothing went live.
 */
export async function versionEvents(
  projectId: string,
  before: EventsCursor | undefined,
  limit: number,
): Promise<FeedEvent[]> {
  // The token filter lives in the WHERE, not in a post-LIMIT pass: a dropped row would
  // silently shorten the page and end pagination early.
  const conditions = [
    eq(publication.projectId, projectId),
    eq(publication.status, "success"),
    isNotNull(publication.version),
    isNotNull(publication.token),
    keysetCondition(before, "version", VERSION_AT, sql`${publication.seq}`),
  ];
  const rows = await getDb()
    .select()
    .from(publication)
    .where(and(...conditions))
    .orderBy(sql`${VERSION_AT} desc`, sql`${publication.seq} desc`)
    .limit(limit);
  return rows.filter(isVersionRow).map((row) => ({
    kind: "version" as const,
    seq: row.seq,
    at: row.publishedAt ?? row.createdAt,
    version: row.version,
    description: row.description,
  }));
}

// One day's leads through one form: how many, and when the last of them arrived —
// which is the time the row shows.
const LEADS_DAY = sql`(${lead.createdAt} at time zone 'UTC')::date`;
const LEADS_AT = sql<Date>`date_trunc('milliseconds', max(${lead.createdAt}))`.mapWith(lead.createdAt);

/**
 * Collapsed lead events. A row says a form took N submissions that day and nothing
 * about what any of them said: a visitor's words belong in their lead, not in a feed
 * the owner scrolls past.
 *
 * The count is of everything that arrived, whether or not anybody has opened it — the
 * row is a fact about the day, and "new" lives on the Leads tab it points to.
 */
export async function leadEvents(
  projectId: string,
  before: EventsCursor | undefined,
  limit: number,
): Promise<FeedEvent[]> {
  const rows = await getDb()
    .select({
      at: LEADS_AT,
      count: sql<number>`count(*)::int`,
      formKey: lead.formKey,
      formLabel: leadForm.label,
    })
    .from(lead)
    // The form's title as it stands now, or null when it carries none or is gone. The
    // join is on the unique (project, key) pair, so it can never multiply a group.
    .leftJoin(
      leadForm,
      and(eq(leadForm.projectId, lead.projectId), eq(leadForm.key, lead.formKey)),
    )
    .where(and(eq(lead.projectId, projectId), rowsBefore(before, sql`${lead.createdAt}`)))
    .groupBy(LEADS_DAY, lead.formKey, leadForm.label)
    // The window itself is a HAVING: it compares the group's own newest timestamp,
    // which does not exist until the rows are grouped. The WHERE above is the cheap
    // half of the same bound, so the index still narrows what gets grouped.
    .having(keysetCondition(before, "leads", LEADS_AT, sql`${lead.formKey}`))
    .orderBy(sql`${LEADS_AT} desc`, sql`${ordered(sql`${lead.formKey}`)} desc`)
    .limit(limit);
  return rows.map((row) => ({
    kind: "leads" as const,
    at: row.at,
    count: row.count,
    formKey: row.formKey,
    formLabel: row.formLabel,
  }));
}

// One day's remarks on one version. Grouped by the version's NUMBER rather than its
// row id: the number is what the row shows and what the keyset orders by, and a
// version has exactly one of each.
const REMARKS_DAY = sql`(${reviewMessage.createdAt} at time zone 'UTC')::date`;
const REMARKS_AT = sql<Date>`date_trunc('milliseconds', max(${reviewMessage.createdAt}))`.mapWith(reviewMessage.createdAt);

/**
 * Collapsed message events: how many messages a version took that day.
 *
 * Every author counts — the owner, a member, someone reviewing by link, and
 * an agent answering in a thread.
 * The feed is one history of the project for everyone who reaches it, so a person sees
 * their own remarks in it beside everyone else's.
 *
 * And every VERSION counts, including one still a draft — deliberately unlike the
 * publish rows above, which are only ever versions that went live. The two say
 * different things: a publish is news about the site, so a draft is not one; a remark
 * is news about somebody's reading of a version, and a draft has a number and an
 * address to be read at from the moment it is created. Somebody reviewing a
 * draft has done something, and a feed that hid it would leave the owner wondering
 * where the remarks in their inbox came from.
 */
export async function remarkEvents(
  projectId: string,
  before: EventsCursor | undefined,
  limit: number,
): Promise<FeedEvent[]> {
  const rows = await getDb()
    .select({
      at: REMARKS_AT,
      count: sql<number>`count(*)::int`,
      version: reviewMessage.leftOnVersion,
    })
    .from(reviewMessage)
    .innerJoin(reviewThread, eq(reviewMessage.threadId, reviewThread.id))
    // The thread is the project's, so the version a message was left on need not exist
    // any more for it to count.
    .where(and(eq(reviewThread.projectId, projectId), rowsBefore(before, sql`${reviewMessage.createdAt}`)))
    .groupBy(REMARKS_DAY, reviewMessage.leftOnVersion)
    .having(keysetCondition(before, "remarks", REMARKS_AT, sql`${reviewMessage.leftOnVersion}`))
    .orderBy(sql`${REMARKS_AT} desc`, sql`${reviewMessage.leftOnVersion} desc`)
    .limit(limit);
  return rows.map((row) => ({ kind: "remarks" as const, at: row.at, count: row.count, version: row.version }));
}

const ACCESS_AT = sql<Date>`date_trunc('milliseconds', ${projectAccess.grantedAt})`.mapWith(projectAccess.grantedAt);

/**
 * Access handed to someone. Revoked grants stay in the feed: it is the
 * history of the project, and "we gave Anna access in August" does not stop being
 * true when she leaves.
 *
 * Which means a former member's signature stays readable to whoever is added next, and
 * for an account with no name set that signature is their email. That
 * is deliberate — the row names them and remains after the
 * revocation — and it is worth knowing rather than discovering: the alternative, a row
 * that keeps the fact and drops the person, says "somebody was let in" and helps
 * nobody.
 *
 * A re-grant moves the existing row's date rather than adding a second one — the
 * unique (project, person) pair says so — so the feed shows the CURRENT grant, which
 * is the one the access block shows too.
 */
export async function accessEvents(
  projectId: string,
  before: EventsCursor | undefined,
  limit: number,
): Promise<FeedEvent[]> {
  const rows = await getDb()
    .select({
      id: projectAccess.id,
      at: ACCESS_AT,
      name: user.name,
      email: user.email,
    })
    .from(projectAccess)
    .innerJoin(user, eq(projectAccess.userId, user.id))
    .where(
      and(
        eq(projectAccess.projectId, projectId),
        keysetCondition(before, "access", ACCESS_AT, sql`${projectAccess.id}`),
      ),
    )
    .orderBy(sql`${ACCESS_AT} desc`, sql`${ordered(sql`${projectAccess.id}`)} desc`)
    .limit(limit);
  return rows.map((row) => ({
    kind: "access" as const,
    at: row.at,
    id: row.id,
    // Their name, or the email their account signs in with — the same signature the
    // access block and a remark use.
    member: accountSignature(row.name, row.email),
  }));
}
