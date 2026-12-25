// A received lead as every surface knows it: the snapshot it was
// stored as, and the wording the agent's tools print. The panel renders its
// own localized markup from the same shape; the sentences here are English on
// purpose — they are read by a model, not by the owner.
//
// A lead belongs to the form it arrived through, by that form's key. The key is
// the contract, so retitling a form never detaches its leads: the
// label travels with the lead only as the words the panel shows, resolved from
// the form as it stands now, while the composition it arrived with is frozen.

import type { LeadFieldType } from "./forms";

/** What one submitted field can carry; a list only for multi-choice fields. */
export type LeadValue = string | number | boolean | string[];

/**
 * One field of a lead, exactly as it arrived: the declaration it matched at that
 * moment plus the value. Kept whole rather than looked up later — a later change
 * to the form must not rewrite a lead already received.
 */
export interface LeadEntry {
  key: string;
  type: LeadFieldType;
  // The label the field carried when the lead arrived; absent when it had none.
  label?: string;
  value: LeadValue;
  // For a choice field: the labels its picked options carried at intake, by value.
  // Frozen with the rest of the snapshot, so a later relabelling of an option does
  // not change what the owner reads in a lead they already have.
  optionLabels?: Record<string, string>;
}

/**
 * One received lead. `form` is the contract key it came through; `formLabel` and
 * `formDeleted` describe that form as it stands now, because the owner reads the
 * current title even for a lead received under an older one.
 */
export interface Lead {
  id: string;
  form: string;
  formLabel?: string;
  formDeleted: boolean;
  // Receipt time as an ISO string: it crosses HTTP and the server/client boundary.
  at: string;
  // False until the owner opens the lead's card in the panel.
  read: boolean;
  // The address the submission arrived on — the standard one or a connected domain.
  host: string;
  fields: LeadEntry[];
}

/** True when the value has the shape a stored lead entry may carry. */
export function isLeadValue(value: unknown): value is LeadValue {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return true;
  }
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** A picked choice as the visitor saw it, falling back to the value it submitted. */
export function optionText(entry: LeadEntry, value: string): string {
  return entry.optionLabels?.[value] ?? value;
}

/** One submitted value as text, for the lines a tool prints back. */
export function formatLeadValue(entry: LeadEntry): string {
  if (typeof entry.value === "boolean") return entry.value ? "yes" : "no";
  if (Array.isArray(entry.value)) {
    return entry.value.map((value) => optionText(entry, value)).join(", ");
  }
  if (typeof entry.value === "string" && entry.optionLabels !== undefined) {
    return optionText(entry, entry.value);
  }
  return String(entry.value);
}

// Field types whose value is short enough to preview in a list row. A long text
// or a consent box says nothing at a glance, and the owner scans the list for who
// wrote in, not for what they wrote.
const PREVIEW_TYPES: readonly LeadFieldType[] = [
  "short_text",
  "email",
  "phone",
  "number",
  "single_choice",
];

// How many values one preview line carries: enough to recognise a lead, not
// enough to read it in the list instead of opening it.
const PREVIEW_FIELDS = 2;

/**
 * The short content line of a list row — the first couple of short values, in the
 * order the form declared them. Empty when the lead carries nothing previewable,
 * so a caller can fall back to naming the form alone.
 */
export function leadPreview(fields: LeadEntry[]): string {
  return fields
    .filter((entry) => PREVIEW_TYPES.includes(entry.type) && String(entry.value).trim() !== "")
    .slice(0, PREVIEW_FIELDS)
    .map(formatLeadValue)
    .join(" · ");
}

// The read-only lead operations the agent connection exposes. Asserted against
// the registered tools in the tests, so the two cannot drift.
// Read-only on purpose: marking a lead seen and deleting it are the
// owner's own actions in the panel.
export const LEAD_TOOL_NAMES = ["get_lead", "list_leads"] as const;

/** An identifier with its title when it has one, so a line names both at once. */
function withLabel(key: string, label: string | undefined): string {
  return label === undefined ? key : `${key} ("${label}")`;
}

/** How a lead's form is named in a printed line, deletion included. */
function formLine(lead: Lead): string {
  const named = withLabel(lead.form, lead.formLabel);
  return lead.formDeleted ? `${named} (form deleted)` : named;
}

/** One lead as a list row: when it arrived, what form, whether it is still new. */
function summaryLine(lead: Lead): string {
  const parts = [lead.at, formLine(lead)];
  if (!lead.read) parts.push("new");
  const preview = leadPreview(lead.fields);
  if (preview !== "") parts.push(preview);
  return `${lead.id} — ${parts.join(" · ")}`;
}

/**
 * The leads of a project, newest first — the answer an agent reads to see what
 * came in. Values are previewed, not printed in full: the owner's visitors wrote
 * them, so the whole content is fetched deliberately, one lead at a time.
 *
 * `truncated` says older leads were held back, and the heading then says so too: a
 * page presented as the whole story would have the owner told "25 leads" when they
 * asked how many came in.
 */
export function renderLeadList(
  leads: Lead[],
  opts: { unreadOnly?: boolean; truncated?: boolean } = {},
): string {
  if (leads.length === 0) {
    return opts.unreadOnly === true
      ? "No new leads for this project."
      : "No leads for this project yet. A lead arrives when a visitor submits a declared form on the published site.";
  }
  const heading =
    opts.truncated === true
      ? `The ${leads.length} newest leads (there are more; the owner sees the rest in their panel):`
      : leads.length === 1
        ? "1 lead:"
        : `${leads.length} leads:`;
  return [heading, ...leads.map(summaryLine), "Use get_lead with a lead id for the full content."].join(
    "\n",
  );
}

/**
 * One lead in full: every field it arrived with, under the labels it arrived with.
 */
export function renderLead(lead: Lead): string {
  const head = [
    `Lead ${lead.id} — ${formLine(lead)}`,
    `  received ${lead.at} on ${lead.host}${lead.read ? "" : " · not seen by the owner yet"}`,
  ];
  const lines = lead.fields.map(
    (entry) => `  ${withLabel(entry.key, entry.label)} — ${formatLeadValue(entry)}`,
  );
  return [
    ...head,
    ...lines,
    "The fields are the ones this lead arrived with; later changes to the form do not alter it.",
  ].join("\n");
}

/** Explain that a lead is addressed by the id the list prints. */
export function noSuchLeadMessage(id: string): string {
  return (
    `This project has no lead with the id "${id}". Use list_leads to see the leads it received — ` +
    "a lead is addressed by the id shown there."
  );
}
