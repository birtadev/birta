// The lead-form contract: the field types, the tool names, and the
// wording of every answer the MCP server gives.
//
// A declared form is a contract for intake, not a description of the page. What
// it stores are keys: the form's key, each field's key and each choice's value
// are what a submission is matched by, so they are machine identifiers. The text
// a visitor reads lives in the markup and the agent may change it freely; the
// optional labels here exist only so the owner's panel has something friendlier
// than a key to show.

import { fieldCountText, fieldTypeName, keyWithLabel, type LeadIntakeLimits } from "./field-rules";
import { renderForm } from "./form-contract";

/**
 * What a form field can collect. These identifiers are part of the agent-facing
 * contract: they appear in tool arguments and in the embedding instruction, so
 * they are stable names, not display labels.
 */
export const FIELD_TYPES = [
  "short_text",
  "long_text",
  "email",
  "phone",
  "number",
  "date",
  "single_choice",
  "multi_choice",
  "consent",
] as const;

export type LeadFieldType = (typeof FIELD_TYPES)[number];

// The two types that carry a list of allowed values; every other type refuses one.
export const CHOICE_TYPES: readonly LeadFieldType[] = ["single_choice", "multi_choice"];

/** True when the value is one of the declared field types. */
export function isLeadFieldType(value: unknown): value is LeadFieldType {
  return typeof value === "string" && FIELD_TYPES.some((type) => type === value);
}

// Every identifier in the contract — form key, field key, choice value — follows
// this one shape. ASCII and case-exact, so matching a submission is a byte
// comparison: no normalisation, no invisible characters, no lookalike pairs.
export const KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

/** The key rule in words, for every refusal and tool description that states it. */
export const KEY_RULE =
  "lowercase latin letters, digits and underscores, starting with a letter";

/** True when the value is a well-formed contract identifier. */
export function isLeadKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

/** One allowed value of a choice field: what a submission carries, plus optional display text. */
export interface LeadFormOption {
  value: string;
  label?: string;
}

/** One declared field, addressed by its key; the label is for the panel only. */
export interface LeadFormField {
  key: string;
  type: LeadFieldType;
  required: boolean;
  label?: string;
  // Present only on choice fields; the values a submission may carry.
  options?: LeadFormOption[];
}

/** A declared form: a key unique within the project and an ordered set of fields. */
export interface LeadForm {
  key: string;
  label?: string;
  fields: LeadFormField[];
}

// The form operations the agent connection exposes. Asserted against the
// registered tools in the tests, so the two cannot drift apart.
export const FORM_TOOL_NAMES = [
  "create_form",
  "delete_form",
  "get_form",
  "list_forms",
  "update_form",
] as const;

/** Why a form declaration was refused, with the context its wording needs. */
export type FormRefusal =
  | { code: "form_key_invalid"; limit: number }
  | { code: "form_key_taken"; key: string }
  | { code: "too_many_forms"; limit: number }
  | { code: "no_fields" }
  | { code: "too_many_fields"; limit: number }
  | { code: "duplicate_field"; field: string }
  | { code: "field_key_invalid"; limit: number }
  | { code: "unknown_type"; field: string; given: string }
  | { code: "no_options"; field: string }
  | { code: "too_many_options"; field: string; limit: number }
  | { code: "option_invalid"; field: string; limit: number }
  | { code: "duplicate_option"; field: string; value: string }
  | { code: "options_not_allowed"; field: string; type: LeadFieldType }
  | { code: "label_too_long"; subject: string; limit: number };

/** Render a refusal for the calling model: what is wrong and what to send instead. */
export function formRejectionMessage(refusal: FormRefusal): string {
  switch (refusal.code) {
    case "form_key_invalid":
      return `A form needs a key of 1–${refusal.limit} characters: ${KEY_RULE}.`;
    case "form_key_taken":
      return (
        `This project already has a form with the key "${refusal.key}". Pick another key, or ` +
        "change that form with update_form."
      );
    case "too_many_forms":
      return (
        `This project already has the maximum of ${refusal.limit} forms. Delete one with ` +
        "delete_form before declaring another."
      );
    case "no_fields":
      return "A form needs at least one field — send the fields the site collects.";
    case "too_many_fields":
      return `A form takes at most ${refusal.limit} fields.`;
    case "duplicate_field":
      return (
        `Two fields share the key "${refusal.field}". Every field needs its own key — it is what ` +
        "a submitted value is matched by."
      );
    case "field_key_invalid":
      return `Every field needs a key of 1–${refusal.limit} characters: ${KEY_RULE}.`;
    case "unknown_type":
      return (
        `Field "${refusal.field}" has an unknown type "${refusal.given}". Use one of: ` +
        `${FIELD_TYPES.join(", ")}.`
      );
    case "no_options":
      return (
        `Field "${refusal.field}" is a choice field, so it needs the list of options a visitor ` +
        "may pick from."
      );
    case "too_many_options":
      return `Field "${refusal.field}" takes at most ${refusal.limit} options.`;
    case "option_invalid":
      return (
        `Every option of field "${refusal.field}" needs a value of 1–${refusal.limit} ` +
        `characters: ${KEY_RULE}.`
      );
    case "duplicate_option":
      return (
        `Field "${refusal.field}" lists the option value "${refusal.value}" twice. A submitted ` +
        "value must match exactly one option."
      );
    case "options_not_allowed":
      return (
        `Field "${refusal.field}" is of type ${refusal.type}, which takes no options. Only ` +
        `${CHOICE_TYPES.join(" and ")} do.`
      );
    case "label_too_long":
      return `The label of ${refusal.subject} is longer than ${refusal.limit} characters.`;
  }
}

/** Explain that form operations address a form by the key it was declared under. */
export function noSuchFormMessage(key: string): string {
  return (
    `This project has no form with the key "${key}". Use list_forms to see the declared ones — a ` +
    "form is addressed by its key, exactly as declared."
  );
}

/** One field as a summary line: its key, what it takes, whether it is required. */
function summaryLine(field: LeadFormField): string {
  const parts = [fieldTypeName(field.type)];
  if (field.required) parts.push("required");
  if (field.options !== undefined) {
    parts.push(field.options.length === 1 ? "1 option" : `${field.options.length} options`);
  }
  return `  ${keyWithLabel(field.key, field.label)} — ${parts.join(", ")}`;
}

/**
 * Every declared form with its fields but without the option lists — the answer
 * an agent reads to see what already exists before changing or adding.
 */
export function renderFormList(forms: LeadForm[]): string {
  if (forms.length === 0) {
    return "No forms declared for this project yet. Declare one with create_form.";
  }
  const blocks = forms.map((form) =>
    [
      `${keyWithLabel(form.key, form.label)} — ${fieldCountText(form.fields)}`,
      ...form.fields.map(summaryLine),
    ].join("\n"),
  );
  return [
    "Declared forms:",
    ...blocks,
    "Use get_form for a form's full contract: the values a choice field accepts, the rule every " +
      "field's value must satisfy, and where the markup submits it.",
  ].join("\n\n");
}

/**
 * Confirm a new declaration with the whole contract, so the agent can write the markup
 * from this answer without a second call. The reminder that the keys are the contract is
 * part of that contract now, so it is not repeated here.
 */
export function formCreatedMessage(form: LeadForm, limits: LeadIntakeLimits | null): string {
  return [renderForm(form, limits), "Declared."].join("\n\n");
}

/** Confirm a changed composition and say what the change does and does not touch. */
export function formChangedMessage(form: LeadForm, limits: LeadIntakeLimits | null): string {
  return [
    renderForm(form, limits),
    "Updated. Leads already received keep the fields they arrived with.",
  ].join("\n\n");
}

/** Confirm a deletion, including what survives it. */
export function formDeletedMessage(key: string): string {
  return (
    `Deleted the form "${key}". Leads already received through it stay in the owner's panel; ` +
    "declare the form again to collect through it once more."
  );
}
