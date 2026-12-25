// What a submitted value must satisfy: the patterns, the bounds and the
// refusal codes, in one place. The rules an agent reads and the rules intake enforces are
// this module, so a form can never describe a rule the server does not apply. The text
// built from them lives in form-contract.ts.

import type { LeadFieldType, LeadFormField } from "./forms";

// A plain email shape: something, an @, a dotted domain. Deliberately loose — the
// address belongs to the visitor, and refusing an unusual but valid one would lose
// the owner a lead.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A phone as people write it: digits with the separators they use, and nothing else.
// The count rule is on the digits themselves — the character class alone would accept
// "(())" — so an uncallable value is caught without guessing a country's format.
export const PHONE_PATTERN = /^\+?[\d\s\-().]+$/;

// A calendar date without a timezone: the owner must see the day the visitor picked,
// so the value is the day itself, not an instant.
export const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
export const DATE_FORMAT = "YYYY-MM-DD";

// The path a site's own markup submits to, reserved under every project's address.
// One segment, so a form is addressed the way it is declared and no absolute address
// or project id has to appear in the markup.
export const LEAD_SUBMIT_PREFIX = "_forms";

/** Where a form's submissions go: a relative path on the site's own host. */
export function submitPath(formKey: string): string {
  return `/${LEAD_SUBMIT_PREFIX}/${formKey}`;
}

// Every way intake can refuse a submission. The agent branches on these, so they are
// part of the contract; the sentence beside them is not.
export const INTAKE_REFUSAL_CODES = [
  "invalid_body",
  "payload_too_large",
  "no_such_form",
  "unknown_field",
  "missing_field",
  "invalid_value",
  "not_an_option",
  "value_too_long",
  "value_out_of_range",
  "value_too_precise",
  "too_many_values",
  "consent_not_given",
  "too_many_submissions",
  "project_busy",
  // The project is blocked by an admin: the form shows, but takes nothing.
  "form_unavailable",
] as const;

export type IntakeRefusalCode = (typeof INTAKE_REFUSAL_CODES)[number];

/** The HTTP status a refusal answers with: what kind of wrong it is. */
export function intakeRefusalStatus(code: IntakeRefusalCode): number {
  switch (code) {
    case "payload_too_large":
      return 413;
    case "no_such_form":
      return 404;
    case "too_many_submissions":
    case "project_busy":
      return 429;
    case "form_unavailable":
      return 403;
    default:
      return 400;
  }
}

/**
 * Every bound a submitted value is held to, as the running server applies them —
 * one object, so intake checks a value against the same numbers a form documents.
 * Null wherever a connection could not learn them (a server that does not report
 * them), so a rule states the shape it knows for certain instead of inventing a bound.
 *
 * Every field type has bounds. Where a type's natural bound is its declaration — the
 * values a choice field lists, a consent being a boolean — the declaration is the
 * bound and there is nothing to configure.
 */
export interface LeadValueLimits {
  shortMaxLength: number;
  longMaxLength: number;
  // An address longer than this cannot be delivered to, so it is not an address.
  emailMaxLength: number;
  // Counted on the digits, not the written form: "8 (900) 123-45-67" is 11 digits.
  phoneMinDigits: number;
  phoneMaxDigits: number;
  numberMin: number;
  numberMax: number;
  numberMaxDecimals: number;
  // The window a picked day may fall in, counted from the day of submission: wide
  // enough back for a birth date, far enough ahead for a booking.
  datePastYears: number;
  dateFutureYears: number;
  bodyMaxBytes: number;
}

/**
 * Every bound intake holds a whole submission to, values and frequency together — what
 * a form's contract quotes. The frequency half is not a property of any one field: it
 * caps how often a visitor may send the form at all, and an agent that does not know it
 * reads its own debugging attempts as a broken form.
 */
export interface LeadIntakeLimits extends LeadValueLimits {
  maxPerVisitor: number;
  visitorWindowSeconds: number;
  maxPerProject: number;
  projectWindowSeconds: number;
}

/** The JSON a submitted value has to be. Named as the model would say it. */
export type JsonType = "string" | "number" | "boolean" | "array of strings";

/** One field's rule: the shape of the value, its bounds, and how it is refused. */
export interface FieldRule {
  key: string;
  label?: string;
  type: LeadFieldType;
  required: boolean;
  json: JsonType;
  // Present only where the rule has one; an absent bound is not an unbounded value
  // but a bound this connection could not read.
  maxLength?: number;
  pattern?: string;
  minDigits?: number;
  maxDigits?: number;
  min?: number;
  max?: number;
  maxDecimals?: number;
  format?: string;
  // A date's window, in years either side of the day the submission arrives — relative
  // because the bound moves with that day, not with when this was read.
  pastYears?: number;
  futureYears?: number;
  maxItems?: number;
  oneOf?: string[];
  // The panel-only text each allowed value carries. Not part of what a submission is
  // matched by — it travels here because update_form replaces a whole composition, so
  // an agent that did not read the labels would drop them from the owner's panel.
  optionLabels?: Record<string, string>;
  mustBeTrue?: boolean;
  note?: string;
  refusals: IntakeRefusalCode[];
}

/** Human-readable name of a field type, for the lines a tool prints back. */
export function fieldTypeName(type: LeadFieldType): string {
  switch (type) {
    case "short_text":
      return "short text";
    case "long_text":
      return "long text";
    case "email":
      return "email";
    case "phone":
      return "phone";
    case "number":
      return "number";
    case "date":
      return "date";
    case "single_choice":
      return "single choice";
    case "multi_choice":
      return "multiple choice";
    case "consent":
      return "consent";
  }
}

/** An identifier with its label when it has one, so a line names both at once. */
export function keyWithLabel(key: string, label: string | undefined): string {
  return label === undefined ? key : `${key} ("${label}")`;
}

/** "3 fields" / "1 field" — used wherever a form is summarised. */
export function fieldCountText(fields: LeadFormField[]): string {
  return fields.length === 1 ? "1 field" : `${fields.length} fields`;
}

/** The values a choice field declared — what a submitted choice is matched against. */
function optionValues(field: LeadFormField): string[] {
  return (field.options ?? []).map((option) => option.value);
}

/** The display text the declared values carry, when any of them carries one. */
function optionLabels(field: LeadFormField): { optionLabels?: Record<string, string> } {
  const labels: Record<string, string> = {};
  for (const option of field.options ?? []) {
    if (option.label !== undefined) labels[option.value] = option.label;
  }
  return Object.keys(labels).length === 0 ? {} : { optionLabels: labels };
}

/** The length bound of a text value: each text type has its own ceiling. */
function lengthBound(
  type: LeadFieldType,
  limits: LeadValueLimits | null,
): { maxLength?: number } {
  if (limits === null) return {};
  if (type === "long_text") return { maxLength: limits.longMaxLength };
  if (type === "email") return { maxLength: limits.emailMaxLength };
  return { maxLength: limits.shortMaxLength };
}

/** How many digits a phone is held to, when the server reported the range. */
function digitBounds(
  limits: LeadValueLimits | null,
): { minDigits?: number; maxDigits?: number } {
  if (limits === null) return {};
  return { minDigits: limits.phoneMinDigits, maxDigits: limits.phoneMaxDigits };
}

/** The range and precision a number is held to, when the server reported them. */
function numberBounds(
  limits: LeadValueLimits | null,
): { min?: number; max?: number; maxDecimals?: number } {
  if (limits === null) return {};
  return {
    min: limits.numberMin,
    max: limits.numberMax,
    maxDecimals: limits.numberMaxDecimals,
  };
}

/** The window a picked day has to fall in, when the server reported it. */
function dateBounds(
  limits: LeadValueLimits | null,
): { pastYears?: number; futureYears?: number } {
  if (limits === null) return {};
  return { pastYears: limits.datePastYears, futureYears: limits.dateFutureYears };
}

/**
 * The rule one declared field puts on a submitted value. A required field can also be
 * refused for being absent, so its own refusal list says so — the agent needs to know
 * which codes its markup can provoke.
 */
export function fieldRule(field: LeadFormField, limits: LeadValueLimits | null): FieldRule {
  const base = {
    key: field.key,
    ...(field.label === undefined ? {} : { label: field.label }),
    type: field.type,
    required: field.required,
  };
  const text = lengthBound(field.type, limits);
  const absent: IntakeRefusalCode[] = field.required ? ["missing_field"] : [];

  switch (field.type) {
    case "short_text":
    case "long_text":
      return {
        ...base,
        json: "string",
        ...text,
        refusals: [...absent, "invalid_value", "value_too_long"],
      };
    case "email":
      return {
        ...base,
        json: "string",
        pattern: EMAIL_PATTERN.source,
        ...text,
        refusals: [...absent, "invalid_value", "value_too_long"],
      };
    case "phone":
      return {
        ...base,
        json: "string",
        pattern: PHONE_PATTERN.source,
        ...digitBounds(limits),
        ...text,
        refusals: [...absent, "invalid_value", "value_too_long"],
      };
    case "number":
      return {
        ...base,
        json: "number",
        ...numberBounds(limits),
        note: "A string of digits is accepted and stored as a number.",
        refusals: [...absent, "invalid_value", "value_out_of_range", "value_too_precise"],
      };
    case "date":
      return {
        ...base,
        json: "string",
        format: DATE_FORMAT,
        ...dateBounds(limits),
        note: "The day has to exist — 2026-02-31 does not.",
        refusals: [...absent, "invalid_value", "value_out_of_range"],
      };
    case "single_choice":
      return {
        ...base,
        json: "string",
        oneOf: optionValues(field),
        ...optionLabels(field),
        note: "Matched exactly against the declared values, not against what the page displays.",
        refusals: [...absent, "invalid_value", "not_an_option"],
      };
    case "multi_choice":
      return {
        ...base,
        json: "array of strings",
        oneOf: optionValues(field),
        ...optionLabels(field),
        // Its own declaration is the bound: there is nothing to pick beyond the values
        // it lists, so a longer list is a broken page, not a visitor's choice.
        maxItems: optionValues(field).length,
        note: "A repeated pick collapses; the stored order follows the declaration.",
        refusals: [...absent, "invalid_value", "not_an_option", "too_many_values"],
      };
    case "consent":
      return {
        ...base,
        json: "boolean",
        ...(field.required ? { mustBeTrue: true } : {}),
        refusals: field.required
          ? [...absent, "invalid_value", "consent_not_given"]
          : ["invalid_value"],
      };
  }
}

