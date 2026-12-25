// Reading received leads, one implementation for every surface that
// shows them: the panel renders these values and the online MCP calls this
// in-process. Whoever asks, a lead reads the same way.
//
// A stored row names its form by key; the words the owner sees come from the form as
// it stands now, so retitling a form retitles its leads and deleting one only marks
// them as coming from a form that is gone. The composition itself is never re-derived
// — it is the snapshot the row holds.

import type { Lead } from "@/lib/publish";

import { decodeKeyset, encodeKeyset } from "@/lib/keyset";

import {
  deleteLead,
  findLead,
  formTitles,
  listLeads,
  markLeadRead,
  type LeadCursor,
  type LeadRow,
} from "./lead-repo";

// How many leads one page carries — the panel's list and the agent's answer. Not
// configuration: it shapes an answer, it does not cap what the service accepts.
export const LEADS_PAGE = 25;

// The titles leads are shown under, when the caller already has them: the Leads tab
// reads the declared forms for its filter, and querying them twice per render would
// ask the same question twice.
export type FormTitles = Map<string, string | null>;

/**
 * The project a lead is read from: its id and its owner.
 */
export interface LeadsProject {
  id: string;
  userId: string;
}

/** One stored row as every surface hands it out, titled by the form as it stands now. */
function toLead(row: LeadRow, titles: Map<string, string | null>): Lead {
  const label = titles.get(row.formKey);
  return {
    id: row.id,
    form: row.formKey,
    ...(label === undefined || label === null ? {} : { formLabel: label }),
    // Undefined, not null: the key is absent from the map only when no form is
    // declared under it anymore.
    formDeleted: label === undefined,
    at: row.createdAt.toISOString(),
    read: row.readAt !== null,
    host: row.siteHost,
    fields: row.fields,
  };
}

export interface ReadLeadsOptions {
  formKey?: string;
  unreadOnly?: boolean;
  before?: LeadCursor;
  limit?: number;
  titles?: FormTitles;
}

// One page of leads plus where the next one starts; null when nothing older exists.
export interface LeadsPage {
  leads: Lead[];
  nextCursor: LeadCursor | null;
}

/**
 * One page of a project's leads, newest first. A full page hands back a cursor: a
 * short page means the history is exhausted, so the caller stops offering "show
 * earlier" instead of asking for a page that would come back empty.
 */
export async function readLeads(
  project: LeadsProject,
  opts: ReadLeadsOptions = {},
): Promise<LeadsPage> {
  const limit = opts.limit ?? LEADS_PAGE;
  // Neither read depends on the other, so they go together.
  const [rows, titles] = await Promise.all([
    listLeads(project.id, {
      ...(opts.formKey === undefined ? {} : { formKey: opts.formKey }),
      ...(opts.unreadOnly === undefined ? {} : { unreadOnly: opts.unreadOnly }),
      ...(opts.before === undefined ? {} : { before: opts.before }),
      limit,
    }),
    opts.titles ?? formTitles(project.id),
  ]);
  const last = rows.at(-1);
  return {
    leads: rows.map((row) => toLead(row, titles)),
    nextCursor:
      rows.length === limit && last ? { at: last.createdAt, id: last.id } : null,
  };
}

/** One lead of a project in full, or null when it has no such lead. */
export async function readLead(project: LeadsProject, id: string): Promise<Lead | null> {
  const [row, titles] = await Promise.all([findLead(project.id, id), formTitles(project.id)]);
  if (!row) return null;
  return toLead(row, titles);
}

/**
 * The owner opened a lead: hand it back and mark it seen, once. Returns
 * whether this reading was the one that marked it, so the caller can refresh the
 * counters that just changed and a second open changes nothing.
 */
export async function openLead(
  project: LeadsProject,
  id: string,
): Promise<{ lead: Lead; marked: boolean } | null> {
  const [row, titles] = await Promise.all([findLead(project.id, id), formTitles(project.id)]);
  if (!row) return null;
  const marked = row.readAt === null ? await markLeadRead(project.id, id) : false;
  // Show it as seen right away: the owner is looking at it, and the row we read
  // predates the mark.
  return { lead: { ...toLead(row, titles), read: true }, marked };
}

// One choice of the Leads tab's filter: the form's contract key, the title to show for
// it, and whether the form behind it is gone.
export interface FilterForm {
  key: string;
  label: string | null;
  deleted: boolean;
}

/**
 * The choices the filter offers: every declared form, then the forms that are gone but
 * whose leads are still here. A key that names neither — a stale link — is
 * offered too, so the control never sits blank on a selection it cannot describe.
 */
export function filterForms(
  declared: FormTitles,
  withLeads: Iterable<string>,
  selected: string | null,
): FilterForm[] {
  const gone = [...withLeads].filter((key) => !declared.has(key));
  if (selected !== null && !declared.has(selected) && !gone.includes(selected)) gone.push(selected);
  return [
    ...[...declared].map(([key, label]) => ({ key, label, deleted: false })),
    ...gone.sort().map((key) => ({ key, label: null, deleted: true })),
  ];
}

/**
 * Whether a render is a prefetch rather than the owner actually arriving. Next fetches
 * a route ahead of the click, and opening a lead is what marks it seen — a hovered
 * link must not consume it.
 */
export function isPrefetch(requestHeaders: Headers): boolean {
  return (
    requestHeaders.get("next-router-prefetch") === "1" ||
    requestHeaders.get("purpose") === "prefetch"
  );
}

/**
 * The lead a page shows: a prefetch reads it, a real arrival opens it. The choice lives
 * here rather than in the page so the rule can be asserted against a stored lead —
 * getting it wrong costs the owner the "new" mark on a lead they never opened, which
 * nothing later can restore.
 */
export async function showLead(
  project: LeadsProject,
  id: string,
  requestHeaders: Headers,
): Promise<{ lead: Lead; marked: boolean } | null> {
  if (!isPrefetch(requestHeaders)) return openLead(project, id);
  const lead = await readLead(project, id);
  return lead === null ? null : { lead, marked: false };
}

/** Delete one lead for good; false when the project has no such lead. */
export async function removeLead(projectId: string, id: string): Promise<boolean> {
  return deleteLead(projectId, id);
}

/** Encode a cursor for transport: "<receipt ISO>~<lead id>". */
export function encodeLeadCursor(cursor: LeadCursor): string {
  return encodeKeyset(cursor.at, cursor.id);
}

/** Decode a transport cursor; null for absent or garbage input (serve page one). */
export function decodeLeadCursor(value: string | null): LeadCursor | null {
  const decoded = decodeKeyset(value, 1);
  if (decoded === null) return null;
  const [at, id] = decoded;
  return id === undefined ? null : { at, id };
}
