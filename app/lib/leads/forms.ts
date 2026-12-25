// The form operations themselves, which the online MCP calls in-process.
// Limits, uniqueness and refusals are decided here and nowhere else.

import type { FormRefusal, LeadForm } from "@/lib/publish";

import { getLeadFormConfig } from "@/lib/config";
import { uniqueViolationConstraint } from "@/lib/db/errors";
import { checkDeclaration } from "./fields";
import {
  countForms,
  createForm,
  deleteForm,
  findForm,
  FORM_KEY_CONSTRAINT,
  listForms,
  replaceForm,
  type LeadFormRow,
} from "./repo";

export type DeclareOutcome =
  | { kind: "declared"; form: LeadForm }
  | { kind: "rejected"; refusal: FormRefusal };

export type ChangeOutcome =
  | { kind: "changed"; form: LeadForm }
  | { kind: "no-such-form" }
  | { kind: "rejected"; refusal: FormRefusal };

export type RemoveOutcome = { kind: "deleted" } | { kind: "no-such-form" };

/** The stored row as every surface hands it out: the contract plus its optional title. */
export function toLeadForm(row: LeadFormRow): LeadForm {
  return { key: row.key, ...(row.label === null ? {} : { label: row.label }), fields: row.fields };
}

/** Every form declared for a project, in declaration order. */
export async function readForms(projectId: string): Promise<LeadForm[]> {
  return (await listForms(projectId)).map(toLeadForm);
}

/** One form of a project by the key it was declared under, or null. */
export async function readForm(projectId: string, key: string): Promise<LeadForm | null> {
  const row = await findForm(projectId, key);
  return row ? toLeadForm(row) : null;
}

/**
 * Declare a new form. The per-project ceiling is checked before validating the
 * composition so a project at its limit gets the reason that actually blocks it,
 * not a complaint about the fields it sent.
 */
export async function declareForm(
  projectId: string,
  rawKey: unknown,
  rawLabel: unknown,
  rawFields: unknown,
): Promise<DeclareOutcome> {
  const { LEAD_FORM_MAX_PER_PROJECT } = getLeadFormConfig();
  if ((await countForms(projectId)) >= LEAD_FORM_MAX_PER_PROJECT) {
    return {
      kind: "rejected",
      refusal: { code: "too_many_forms", limit: LEAD_FORM_MAX_PER_PROJECT },
    };
  }

  const checked = checkDeclaration(rawKey, rawLabel, rawFields);
  if (!checked.ok) return { kind: "rejected", refusal: checked.refusal };

  try {
    const row = await createForm(projectId, checked.key, checked.label, checked.fields);
    return { kind: "declared", form: toLeadForm(row) };
  } catch (e: unknown) {
    // The only unique index on the table is the per-project key; a concurrent
    // declaration of the same key loses the race and reads as "already taken".
    if (uniqueViolationConstraint(e) === FORM_KEY_CONSTRAINT) {
      return { kind: "rejected", refusal: { code: "form_key_taken", key: checked.key } };
    }
    throw e;
  }
}

/**
 * Replace a declared form's composition, and its title when one was sent. The form
 * is addressed by its key, which the change never touches — a new key is a new
 * contract, and renaming would silently detach the form from the site's markup.
 */
export async function changeForm(
  projectId: string,
  key: string,
  rawLabel: unknown,
  rawFields: unknown,
): Promise<ChangeOutcome> {
  const existing = await findForm(projectId, key);
  if (!existing) return { kind: "no-such-form" };

  const checked = checkDeclaration(existing.key, rawLabel, rawFields);
  if (!checked.ok) return { kind: "rejected", refusal: checked.refusal };

  const row = await replaceForm(projectId, existing.key, checked.label, checked.fields);
  if (!row) return { kind: "no-such-form" };
  return { kind: "changed", form: toLeadForm(row) };
}

/** Remove a declared form; leads already received through it are untouched. */
export async function removeForm(projectId: string, key: string): Promise<RemoveOutcome> {
  return (await deleteForm(projectId, key)) ? { kind: "deleted" } : { kind: "no-such-form" };
}
