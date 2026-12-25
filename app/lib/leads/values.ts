// What a submitted value must look like for each field type. Pure, so the
// rules are unit-tested without a request or a database, and used by exactly one
// caller — intake — so the standard address and a connected domain cannot end up
// accepting different values.
//
// The bounds arrive as the very object a form's contract quotes, which is what makes the
// documentation binding: a value is checked against the numbers the agent was told, not
// against a second copy of them.
//
// Every type refuses a value of the wrong shape rather than coercing it: the agent
// wrote the markup that submits it, and a silent coercion would hide a real mismatch
// between the page and the declared form until the owner read a lead that says
// something the visitor never typed.

import {
  DATE_PATTERN,
  EMAIL_PATTERN,
  PHONE_PATTERN,
  type LeadFormField,
  type LeadFormOption,
  type LeadValue,
  type LeadValueLimits,
} from "@/lib/publish";

import type { LeadRefusal } from "./refusals";

export type ValueCheck = { ok: true; value: LeadValue } | { ok: false; refusal: LeadRefusal };

/** How many digits a written phone number carries, whatever separators surround them. */
function digitCount(value: string): number {
  return (value.match(/\d/g) ?? []).length;
}

/** True when the label is a real calendar day, not just a well-shaped string. */
function calendarDay(value: string): Date | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  // Round-trip check: "2026-02-31" parses but rolls over into March.
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? date : null;
}

/** A trimmed string value, or null when the submission sent something else. */
function asText(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

/** The ceiling for a text value: each text type has its own. */
function textLimit(field: LeadFormField, limits: LeadValueLimits): number {
  if (field.type === "long_text") return limits.longMaxLength;
  if (field.type === "email") return limits.emailMaxLength;
  return limits.shortMaxLength;
}

/** Check one text value against its ceiling, counted in code points. */
function checkText(field: LeadFormField, value: string, limits: LeadValueLimits): ValueCheck {
  const limit = textLimit(field, limits);
  // Code points, not UTF-16 units, so the ceiling means the same number of
  // characters whatever alphabet the visitor writes in.
  if ([...value].length > limit) {
    return { ok: false, refusal: { code: "value_too_long", field: field.key, limit } };
  }
  return { ok: true, value };
}

/** The values a choice field declared — what a submitted choice is matched against. */
function allowedValues(options: LeadFormOption[] | undefined): string[] {
  return (options ?? []).map((option) => option.value);
}

/** One choice value: it has to be one of the declared ones, matched exactly. */
function checkChoice(field: LeadFormField, raw: unknown): ValueCheck {
  const value = asText(raw);
  if (value === null) {
    return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
  }
  const allowed = allowedValues(field.options);
  if (!allowed.includes(value)) {
    return { ok: false, refusal: { code: "not_an_option", field: field.key, allowed } };
  }
  return { ok: true, value };
}

/** Several choice values: a list no longer than the declaration, each one declared. */
function checkMultiChoice(field: LeadFormField, raw: unknown): ValueCheck {
  if (!Array.isArray(raw)) {
    return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
  }
  const allowed = allowedValues(field.options);
  // The declaration is the bound, and it is checked before the scan: nothing beyond
  // the listed values exists to be picked, so a longer list is a broken page.
  if (raw.length > allowed.length) {
    return {
      ok: false,
      refusal: { code: "too_many_values", field: field.key, limit: allowed.length },
    };
  }

  const picked: string[] = [];
  for (const entry of raw) {
    const value = asText(entry);
    if (value === null) {
      return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
    }
    if (!allowed.includes(value)) {
      return { ok: false, refusal: { code: "not_an_option", field: field.key, allowed } };
    }
    // A repeated pick is the same pick; keeping it once leaves the lead honest
    // without refusing a submission over something harmless.
    if (!picked.includes(value)) picked.push(value);
  }
  // Order follows the declaration, so two leads with the same picks read alike.
  return { ok: true, value: allowed.filter((value) => picked.includes(value)) };
}

/**
 * How many decimal places a number really carries. Exponential notation is folded
 * into the count rather than skipped: 1e-7 is seven decimals, and 1e21 is none.
 */
function decimalPlaces(value: number): number {
  const text = String(value);
  const exponent = /e([+-]?\d+)/i.exec(text);
  const mantissa = exponent === null ? text : text.slice(0, exponent.index);
  const point = mantissa.indexOf(".");
  const written = point === -1 ? 0 : mantissa.length - point - 1;
  const shift = exponent === null ? 0 : Number(exponent[1]);
  return Math.max(0, written - shift);
}

/** A number: a real one, in range, and no more precise than the field allows. */
function checkNumber(field: LeadFormField, raw: unknown, limits: LeadValueLimits): ValueCheck {
  const invalid: ValueCheck = {
    ok: false,
    refusal: { code: "invalid_value", field: field.key, type: field.type },
  };
  const parsed = numberOf(raw);
  if (parsed === null) return invalid;

  if (parsed < limits.numberMin || parsed > limits.numberMax) {
    return {
      ok: false,
      refusal: {
        code: "value_out_of_range",
        field: field.key,
        min: String(limits.numberMin),
        max: String(limits.numberMax),
      },
    };
  }
  if (decimalPlaces(parsed) > limits.numberMaxDecimals) {
    return {
      ok: false,
      refusal: { code: "value_too_precise", field: field.key, limit: limits.numberMaxDecimals },
    };
  }
  return { ok: true, value: parsed };
}

/** The finite number a submission carries, however the markup sent it. */
function numberOf(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const text = asText(raw);
  if (text === null || text === "") return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A day: a real one, inside the window the field accepts around today. */
function checkDate(
  field: LeadFormField,
  raw: unknown,
  limits: LeadValueLimits,
  now: Date,
): ValueCheck {
  const value = asText(raw);
  const day = value === null ? null : calendarDay(value);
  if (value === null || day === null) {
    return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
  }

  const earliest = new Date(now);
  earliest.setUTCFullYear(earliest.getUTCFullYear() - limits.datePastYears);
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + limits.dateFutureYears);
  if (day < earliest || day > latest) {
    return {
      ok: false,
      refusal: {
        code: "value_out_of_range",
        field: field.key,
        min: earliest.toISOString().slice(0, 10),
        max: latest.toISOString().slice(0, 10),
      },
    };
  }
  return { ok: true, value };
}

/** A phone: written as people write them, carrying a dialable count of digits. */
function checkPhone(field: LeadFormField, raw: unknown, limits: LeadValueLimits): ValueCheck {
  const value = asText(raw);
  if (value === null || !PHONE_PATTERN.test(value)) {
    return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
  }
  const digits = digitCount(value);
  if (digits < limits.phoneMinDigits || digits > limits.phoneMaxDigits) {
    return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
  }
  return checkText(field, value, limits);
}

/**
 * A consent: a boolean, and a required one has to be given. A required consent
 * submitted as `false` is not a missing field but a visitor who did not agree —
 * accepting it would store a lead the owner may not act on.
 */
function checkConsent(field: LeadFormField, raw: unknown): ValueCheck {
  if (typeof raw !== "boolean") {
    return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
  }
  if (field.required && !raw) {
    return { ok: false, refusal: { code: "consent_not_given", field: field.key } };
  }
  return { ok: true, value: raw };
}

/** Check one submitted value against the field that declared it. */
export function checkValue(
  field: LeadFormField,
  raw: unknown,
  limits: LeadValueLimits,
  now: Date,
): ValueCheck {
  switch (field.type) {
    case "short_text":
    case "long_text": {
      const value = asText(raw);
      if (value === null || value === "") {
        return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
      }
      return checkText(field, value, limits);
    }
    case "email": {
      const value = asText(raw);
      if (value === null || !EMAIL_PATTERN.test(value)) {
        return { ok: false, refusal: { code: "invalid_value", field: field.key, type: field.type } };
      }
      return checkText(field, value, limits);
    }
    case "phone":
      return checkPhone(field, raw, limits);
    case "number":
      return checkNumber(field, raw, limits);
    case "date":
      return checkDate(field, raw, limits, now);
    case "single_choice":
      return checkChoice(field, raw);
    case "multi_choice":
      return checkMultiChoice(field, raw);
    case "consent":
      return checkConsent(field, raw);
  }
}

/**
 * Whether a submission counts as having sent this field at all. An absent key, a
 * null and an empty string all mean "not filled in", because that is what an
 * untouched input submits; an optional field simply does not reach the lead.
 */
export function isBlank(raw: unknown): boolean {
  if (raw === undefined || raw === null) return true;
  if (typeof raw === "string") return raw.trim() === "";
  return Array.isArray(raw) && raw.length === 0;
}
