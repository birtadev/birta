// What a lead-form declaration must look like. One place decides it.
//
// Two kinds of string, two sets of rules. A key is contract: ASCII, case-exact,
// compared byte for byte when a submission arrives. A label is display text: any
// script, but stripped of what cannot be seen, so the panel never shows a line
// that is secretly two lines or a name that is secretly empty.

import {
  CHOICE_TYPES,
  isLeadFieldType,
  isLeadKey,
  type FormRefusal,
  type LeadFormField,
  type LeadFormOption,
} from "@/lib/publish";

import { getLeadFormConfig, type LeadFormConfig } from "@/lib/config";

export type DeclarationCheck =
  | { ok: true; key: string; label?: string; fields: LeadFormField[] }
  | { ok: false; refusal: FormRefusal };

type LabelCheck = { ok: true; label?: string } | { ok: false; refusal: FormRefusal };
type FieldCheck = { ok: true; field: LeadFormField } | { ok: false; refusal: FormRefusal };
type OptionsCheck = { ok: true; options: LeadFormOption[] } | { ok: false; refusal: FormRefusal };

// A declaration as it arrives: keys of the agent's own making, values unknown until
// each one is checked.
type Sent = Record<string, unknown>;

/** True when a sent value is an object whose properties can be read by name. */
function isSent(value: unknown): value is Sent {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read one property off an untrusted object without asserting its shape. Own
 * properties only: reading through the prototype chain would hand back an inherited
 * function as if the agent had declared it.
 */
function prop(source: Sent, key: string): unknown {
  return Object.hasOwn(source, key) ? source[key] : undefined;
}

/** A contract identifier, or null when the value is not one. */
function readKey(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (key.length === 0 || key.length > limit) return null;
  return isLeadKey(key) ? key : null;
}

/**
 * A label as it will be stored, or the refusal for one that is too long. Absent
 * and blank both mean "no label": the field falls back to its key in the panel.
 * Format characters go first — a zero-width space or a bidi override is text the
 * owner cannot see, and whitespace runs collapse so a label stays one line.
 */
function readLabel(value: unknown, subject: string, limit: number): LabelCheck {
  if (typeof value !== "string") return { ok: true };
  const label = value
    .normalize("NFC")
    .replace(/\p{C}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (label.length === 0) return { ok: true };
  // Counted in code points, not UTF-16 units, so the ceiling means the same
  // number of characters whatever script the owner writes in.
  if ([...label].length > limit) {
    return { ok: false, refusal: { code: "label_too_long", subject, limit } };
  }
  return { ok: true, label };
}

/** The allowed values of one choice field, each a contract identifier of its own. */
function readOptions(raw: unknown, field: string, limits: LeadFormConfig): OptionsCheck {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, refusal: { code: "no_options", field } };
  }
  if (raw.length > limits.LEAD_FORM_MAX_OPTIONS) {
    return {
      ok: false,
      refusal: { code: "too_many_options", field, limit: limits.LEAD_FORM_MAX_OPTIONS },
    };
  }

  const options: LeadFormOption[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isSent(entry)) {
      return {
        ok: false,
        refusal: { code: "option_invalid", field, limit: limits.LEAD_FORM_MAX_KEY_LENGTH },
      };
    }
    const value = readKey(prop(entry, "value"), limits.LEAD_FORM_MAX_KEY_LENGTH);
    if (value === null) {
      return {
        ok: false,
        refusal: { code: "option_invalid", field, limit: limits.LEAD_FORM_MAX_KEY_LENGTH },
      };
    }
    if (seen.has(value)) {
      return { ok: false, refusal: { code: "duplicate_option", field, value } };
    }
    seen.add(value);
    const label = readLabel(
      prop(entry, "label"),
      `option "${value}" of field "${field}"`,
      limits.LEAD_FORM_MAX_LABEL_LENGTH,
    );
    if (!label.ok) return label;
    options.push({ value, ...(label.label === undefined ? {} : { label: label.label }) });
  }
  return { ok: true, options };
}

/**
 * Check one field against the limits and return it in stored shape. Split from
 * the form check so the per-field refusals can name the field they are about.
 */
function checkField(raw: Sent, limits: LeadFormConfig): FieldCheck {
  const key = readKey(prop(raw, "key"), limits.LEAD_FORM_MAX_KEY_LENGTH);
  if (key === null) {
    return {
      ok: false,
      refusal: { code: "field_key_invalid", limit: limits.LEAD_FORM_MAX_KEY_LENGTH },
    };
  }

  const rawType = prop(raw, "type");
  if (!isLeadFieldType(rawType)) {
    const given = typeof rawType === "string" ? rawType : String(rawType);
    return { ok: false, refusal: { code: "unknown_type", field: key, given } };
  }

  const type = rawType;
  const required = prop(raw, "required") === true;
  const label = readLabel(
    prop(raw, "label"),
    `field "${key}"`,
    limits.LEAD_FORM_MAX_LABEL_LENGTH,
  );
  if (!label.ok) return label;
  const base = { key, type, required, ...(label.label === undefined ? {} : { label: label.label }) };

  const rawOptions = prop(raw, "options");
  if (!CHOICE_TYPES.includes(type)) {
    // An absent options key and an empty list both mean "none declared"; only a
    // non-empty list on a type that takes none is a contradiction worth refusing.
    if (Array.isArray(rawOptions) && rawOptions.length > 0) {
      return { ok: false, refusal: { code: "options_not_allowed", field: key, type } };
    }
    return { ok: true, field: base };
  }

  const options = readOptions(rawOptions, key, limits);
  if (!options.ok) return options;
  return { ok: true, field: { ...base, options: options.options } };
}

/**
 * Validate a whole declaration — the form's key, its title and its ordered fields
 * — and return it in stored shape. The per-project form count is checked by the
 * caller, the only one that knows how many the project already has.
 */
export function checkDeclaration(
  rawKey: unknown,
  rawLabel: unknown,
  rawFields: unknown,
): DeclarationCheck {
  const limits = getLeadFormConfig();
  const keyLimit = limits.LEAD_FORM_MAX_KEY_LENGTH;
  const key = readKey(rawKey, keyLimit);
  if (key === null) {
    return { ok: false, refusal: { code: "form_key_invalid", limit: keyLimit } };
  }
  const label = readLabel(rawLabel, `form "${key}"`, limits.LEAD_FORM_MAX_LABEL_LENGTH);
  if (!label.ok) return label;

  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    return { ok: false, refusal: { code: "no_fields" } };
  }
  const list: unknown[] = rawFields;
  if (list.length > limits.LEAD_FORM_MAX_FIELDS) {
    return { ok: false, refusal: { code: "too_many_fields", limit: limits.LEAD_FORM_MAX_FIELDS } };
  }

  const fields: LeadFormField[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!isSent(raw)) {
      return { ok: false, refusal: { code: "field_key_invalid", limit: keyLimit } };
    }
    const checked = checkField(raw, limits);
    if (!checked.ok) return { ok: false, refusal: checked.refusal };
    // Exactly, not case-insensitively: the key rule already rules out the case
    // variants, so two keys that differ at all are two different keys.
    if (seen.has(checked.field.key)) {
      return { ok: false, refusal: { code: "duplicate_field", field: checked.field.key } };
    }
    seen.add(checked.field.key);
    fields.push(checked.field);
  }
  return { ok: true, key, ...(label.label === undefined ? {} : { label: label.label }), fields };
}
