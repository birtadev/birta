// Data access for received leads. Separate from repo.ts, which owns the
// declared forms: two tables with different lifetimes — a form is rewritten by its
// agent, a lead is written once and never edited — and one file for both would sit
// over the per-file line cap.

import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import type { LeadEntry } from "@/lib/publish";

import { getDb } from "@/lib/db";
import { lead, leadForm, leadMonth } from "@/lib/db/schema";

export type LeadRow = typeof lead.$inferSelect;

// The keyset cursor of the lead list: receipt time, id breaking ties. Both are
// needed because two leads can share a millisecond, and a page that ended on a
// timestamp alone would drop or repeat the leads that share it.
export interface LeadCursor {
  at: Date;
  id: string;
}

// The running calendar month as the counter keys it: cut in UTC, the one clock every
// deployment shares. Computed in SQL on both the write and the read, so the two can
// never disagree about which month "now" is in.
const CURRENT_MONTH = sql`date_trunc('month', now() at time zone 'UTC')::date`;

/**
 * Take the next position in this project's month, and never give it back.
 *
 * One statement, atomic per row, so two submissions landing together get two numbers.
 * A failed intake afterwards costs a number rather than reusing one: positions have to
 * be monotonic, not gapless, and burning one is the safe direction to be wrong in.
 */
async function takeMonthPosition(projectId: string): Promise<number> {
  const [row] = await getDb()
    .insert(leadMonth)
    .values({ projectId, month: CURRENT_MONTH, taken: 1 })
    .onConflictDoUpdate({
      target: [leadMonth.projectId, leadMonth.month],
      // Written out rather than interpolated: inside a SET fragment a drizzle column
      // renders unqualified, and this has to be the stored row's own value.
      set: { taken: sql`"lead_month"."taken" + 1` },
    })
    .returning({ taken: leadMonth.taken });
  // INSERT ... RETURNING always yields the row it wrote.
  if (!row) throw new Error("Lead month counter returned no row");
  return row.taken;
}

/**
 * Store one accepted lead as the snapshot it will stay.
 *
 * Its position inside the current calendar month comes from that month's counter, so
 * the monthly count is of the leads that ARRIVED and not of the rows that are still
 * there: deleting the ones already read — or the newest one,
 * or all of them — cannot hand their numbers to the leads that come next.
 */
export async function insertLead(
  projectId: string,
  formKey: string,
  fields: LeadEntry[],
  siteHost: string,
): Promise<LeadRow> {
  const monthPosition = await takeMonthPosition(projectId);
  const [row] = await getDb()
    .insert(lead)
    .values({ id: randomUUID(), projectId, formKey, fields, siteHost, monthPosition })
    .returning();
  // INSERT ... RETURNING always yields the inserted row; guard the typing anyway.
  if (!row) throw new Error("Lead insert returned no row");
  return row;
}

export interface ListLeadsOptions {
  formKey?: string;
  unreadOnly?: boolean;
  before?: LeadCursor;
  limit: number;
}

/**
 * One page of a project's leads, newest first — the panel list, the agent's
 * `list_leads` and the overview feed all read through here. The filters live in the
 * WHERE clause rather than in a post-pass, or a dropped row would silently shorten
 * a page and end the pagination early.
 */
export async function listLeads(
  projectId: string,
  opts: ListLeadsOptions,
): Promise<LeadRow[]> {
  const conditions = [eq(lead.projectId, projectId)];
  if (opts.formKey !== undefined) conditions.push(eq(lead.formKey, opts.formKey));
  if (opts.unreadOnly === true) conditions.push(isNull(lead.readAt));
  if (opts.before !== undefined) {
    // Row-value comparison keeps the keyset stable across equal timestamps. The
    // timestamp crosses as an ISO string + cast: a raw Date inside a sql`` fragment
    // is not serialized by the postgres driver (pglite is more forgiving, so tests
    // alone would not catch it).
    conditions.push(
      sql`(${lead.createdAt}, ${lead.id}) < (${opts.before.at.toISOString()}::timestamptz, ${opts.before.id})`,
    );
  }
  return getDb()
    .select()
    .from(lead)
    .where(and(...conditions))
    .orderBy(desc(lead.createdAt), desc(lead.id))
    .limit(opts.limit);
}

/** One lead of a project, or null — scoped by project so a foreign id cannot be read. */
export async function findLead(projectId: string, id: string): Promise<LeadRow | null> {
  const [row] = await getDb()
    .select()
    .from(lead)
    .where(and(eq(lead.projectId, projectId), eq(lead.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * Mark a lead seen, once. The `is null` guard makes a second open a no-op instead
 * of moving the timestamp: the transition is one-way, so the first
 * reading is the one that counts.
 */
export async function markLeadRead(projectId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .update(lead)
    .set({ readAt: new Date() })
    .where(and(eq(lead.projectId, projectId), eq(lead.id, id), isNull(lead.readAt)))
    .returning({ id: lead.id });
  return rows.length > 0;
}

/** Delete one lead for good; false when the project has no such lead. */
export async function deleteLead(projectId: string, id: string): Promise<boolean> {
  const rows = await getDb()
    .delete(lead)
    .where(and(eq(lead.projectId, projectId), eq(lead.id, id)))
    .returning({ id: lead.id });
  return rows.length > 0;
}

/**
 * Drop every lead of a project. Deleting a project is a soft delete, so the FK
 * cascade never fires — the delete handler clears these rows explicitly, exactly
 * as it does for the declared forms and a connected domain.
 */
export async function deleteLeadsForProject(projectId: string): Promise<void> {
  await getDb().delete(lead).where(eq(lead.projectId, projectId));
  // The month counters go with them: nothing is left for them to count, and a project
  // id is never reused, so no future project can inherit them.
  await getDb().delete(leadMonth).where(eq(leadMonth.projectId, projectId));
}

/** How many leads of this project nobody has opened — the tab's badge. */
export async function countUnread(projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(lead)
    .where(and(eq(lead.projectId, projectId), isNull(lead.readAt)));
  return row?.count ?? 0;
}

/**
 * Whether the project took any lead before this one. Product analytics marks the
 * lead that is a project's first — the moment a site starts paying off —
 * and asking it as "is anything ahead of me" rather than "how many are there" is
 * what makes exactly one of two simultaneous submissions the first: each compares
 * against its own place in the order, not against a total both of them can see.
 *
 * Ordered on the same `(created_at, id)` keyset the lead list pages by, so "before"
 * means the same thing in both.
 */
export async function hasEarlierLead(projectId: string, than: LeadCursor): Promise<boolean> {
  const [row] = await getDb()
    .select({ one: sql<number>`1` })
    .from(lead)
    .where(
      and(
        eq(lead.projectId, projectId),
        sql`(${lead.createdAt}, ${lead.id}) < (${than.at.toISOString()}::timestamptz, ${than.id})`,
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Whether anything ever arrived through one form key. Deleting a form is a different
 * event depending on it, and the key is what a lead holds — the form row
 * is already gone by the time this is asked, which is also why it is safe to ask
 * afterwards. Bounded: the answer is a yes/no, not a total.
 */
export async function hasLeadsForForm(projectId: string, formKey: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ one: sql<number>`1` })
    .from(lead)
    .where(and(eq(lead.projectId, projectId), eq(lead.formKey, formKey.trim())))
    .limit(1);
  return row !== undefined;
}

/**
 * How many leads this project's month has taken — the positions handed out, which is
 * what the next lead will be numbered after. Zero
 * until the month takes its first lead, so a quiet month needs no row.
 */
export async function monthLeadsUsed(projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({ taken: leadMonth.taken })
    .from(leadMonth)
    .where(and(eq(leadMonth.projectId, projectId), sql`"lead_month"."month" = ${CURRENT_MONTH}`))
    .limit(1);
  return row?.taken ?? 0;
}

/** How many leads arrived since a moment — the per-project intake window. */
export async function countLeadsSince(projectId: string, since: Date): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(lead)
    .where(and(eq(lead.projectId, projectId), gte(lead.createdAt, since)));
  return row?.count ?? 0;
}

// What one form has brought in: the total and how much of it is still new.
export interface FormLeadCount {
  total: number;
  unread: number;
}

/**
 * Leads per form key, including keys whose form has since been deleted — those
 * leads stay in the panel, so the filter has to keep offering them.
 * Counted in one grouped query rather than one query per form.
 */
export async function countsByForm(projectId: string): Promise<Map<string, FormLeadCount>> {
  const rows = await getDb()
    .select({
      formKey: lead.formKey,
      total: sql<number>`count(*)::int`,
      unread: sql<number>`count(*) filter (where ${lead.readAt} is null)::int`,
    })
    .from(lead)
    .where(eq(lead.projectId, projectId))
    .groupBy(lead.formKey)
    .orderBy(asc(lead.formKey));
  return new Map(rows.map((row) => [row.formKey, { total: row.total, unread: row.unread }]));
}

/** The forms a project declares now, by key — the titles every lead is shown under. */
export async function formTitles(projectId: string): Promise<Map<string, string | null>> {
  // Key and label only: the composition is a jsonb column per form, and nothing that
  // titles a lead needs to read it.
  const rows = await getDb()
    .select({ key: leadForm.key, label: leadForm.label })
    .from(leadForm)
    .where(eq(leadForm.projectId, projectId))
    .orderBy(asc(leadForm.createdAt), asc(leadForm.key));
  return new Map(rows.map((row) => [row.key, row.label]));
}

/**
 * How many unopened leads each of these projects holds, by project id — the count the
 * site list carries as a badge. One grouped query for the whole list rather
 * than one per row, and projects with nothing new are simply absent from the map.
 */
export async function unreadCountsByProject(projectIds: string[]): Promise<Map<string, number>> {
  if (projectIds.length === 0) return new Map();
  const rows = await getDb()
    .select({ projectId: lead.projectId, count: sql<number>`count(*)::int` })
    .from(lead)
    .where(and(inArray(lead.projectId, projectIds), isNull(lead.readAt)))
    .groupBy(lead.projectId);
  return new Map(rows.map((row) => [row.projectId, row.count]));
}

