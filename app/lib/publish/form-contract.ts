// The contract a declared form puts on the page that submits it, as the text
// an agent reads. It arrives wherever the agent already works — declaring a form, changing
// one, reading one — because a chat connection has no repository, no llms.txt and no
// second call it knows to make.
//
// A rule is stated once, in the lines under its field. The reader is a model, not a
// parser: restating the same numbers as a JSON block beside the prose would spend its
// attention on facts it already has, and leave two renderings free to drift apart. So the
// prose itself names the exact numbers, patterns and allowed values.
//
// Everything quoted here comes from field-rules.ts and from the answering server's
// configuration, so the contract cannot promise a rule intake does not apply.

import {
  fieldCountText,
  fieldRule,
  fieldTypeName,
  INTAKE_REFUSAL_CODES,
  intakeRefusalStatus,
  keyWithLabel,
  submitPath,
  type FieldRule,
  type IntakeRefusalCode,
  type LeadIntakeLimits,
} from "./field-rules";
import type { LeadForm } from "./forms";

/** "1 year" / "10 years" — a date window reads as a sentence, not as a field. */
function yearsText(count: number): string {
  return count === 1 ? "1 year" : `${count} years`;
}

/** "1 submission" / "5 submissions" — a counted noun, so a limit reads as a sentence. */
function countText(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/**
 * A window in seconds as people say it. Exported because a refusal says the same window
 * back to the agent: the limit it was told and the limit it hit have to read alike.
 */
export function windowText(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return hours === 1 ? "an hour" : `${hours} hours`;
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
}

/** The bounds of one rule as clauses, in the order they narrow the value. */
function shapeClauses(rule: FieldRule): string[] {
  const clauses = [`JSON ${rule.json}`];
  if (rule.oneOf !== undefined) {
    // Named with their labels: the value is the contract, the label is what the owner
    // reads — and what update_form has to send back to keep.
    const named = rule.oneOf.map((value) => keyWithLabel(value, rule.optionLabels?.[value]));
    clauses.push(`one of: ${named.join(", ")}`);
  }
  if (rule.format !== undefined) clauses.push(`formatted ${rule.format}`);
  if (rule.pattern !== undefined) clauses.push(`matching /${rule.pattern}/`);
  if (rule.minDigits !== undefined && rule.maxDigits !== undefined) {
    clauses.push(`carrying ${rule.minDigits}–${rule.maxDigits} digits`);
  }
  if (rule.min !== undefined && rule.max !== undefined) {
    clauses.push(`between ${rule.min} and ${rule.max}`);
  }
  if (rule.maxDecimals !== undefined) {
    clauses.push(
      rule.maxDecimals === 0
        ? "whole — no decimals"
        : `with at most ${rule.maxDecimals} decimal places`,
    );
  }
  if (rule.pastYears !== undefined && rule.futureYears !== undefined) {
    clauses.push(
      `falling between ${yearsText(rule.pastYears)} before and ${yearsText(rule.futureYears)} ` +
        "after the day it is submitted",
    );
  }
  if (rule.maxItems !== undefined) {
    clauses.push(rule.maxItems === 1 ? "at most 1 value" : `at most ${rule.maxItems} values`);
  }
  if (rule.maxLength !== undefined) clauses.push(`at most ${rule.maxLength} characters`);
  if (rule.mustBeTrue === true) {
    clauses.push("which has to be true — a required consent counts only as given");
  }
  return clauses;
}

/** One rule as the line printed under its field: the shape, then how it is refused. */
export function fieldRuleText(rule: FieldRule): string {
  const note = rule.note === undefined ? "" : ` ${rule.note}`;
  return `${shapeClauses(rule).join(", ")}.${note} Refused as ${rule.refusals.join(", ")}.`;
}

/** Every refusal grouped by the status it answers with, so no code goes unlisted. */
function answersText(): string {
  const byStatus = new Map<number, IntakeRefusalCode[]>();
  for (const code of INTAKE_REFUSAL_CODES) {
    const status = intakeRefusalStatus(code);
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return [...byStatus.entries()]
    .sort(([a], [b]) => a - b)
    .map(([status, codes]) => `${status} (${codes.join(", ")})`)
    .join(", ");
}

/**
 * How often the form may be sent at all. Omitted when the server reported no limits
 * rather than guessed at: a wrong number here would send the agent looking for a bug in
 * its own markup. The warning about refused attempts is the part that is not guessable —
 * an agent debugging a broken submission spends the visitor's budget doing it.
 */
function limitsLine(limits: LeadIntakeLimits): string {
  return (
    `Limits: a visitor may send ${countText(limits.maxPerVisitor, "submission")} in ` +
    `${windowText(limits.visitorWindowSeconds)} (too_many_submissions), and the site takes ` +
    `${countText(limits.maxPerProject, "lead")} in ${windowText(limits.projectWindowSeconds)} ` +
    "(project_busy). Every attempt spends the visitor's budget, refused ones included: " +
    "resending a broken submission until it works runs into the limit."
  );
}

/** How to submit this form, stated once under its fields. */
function submitLines(form: LeadForm, limits: LeadIntakeLimits | null): string[] {
  const bytes = limits === null ? "" : ` A submission is at most ${limits.bodyMaxBytes} bytes.`;
  return [
    `Submit: POST ${submitPath(form.key)} on the site's own host — the standard address or a ` +
      "connected domain, whichever the visitor is on. Intake is public: no key, token, project " +
      "id or absolute address belongs in the markup.",
    "Body: content-type application/json, a JSON object of these field keys and nothing else. " +
      'An absent key, null, "" and [] all mean not filled in: a required field is refused, an ' +
      `optional one is simply left out of the lead.${bytes} The page's own script sends it — a ` +
      "browser's native form submit posts form-encoded fields and is refused as invalid_body.",
    `Answers: 201 {"status":"accepted"}. A refusal is ${answersText()}, carrying ` +
      '{"error","code","field"} — branch on "code", never on the sentence.',
    ...(limits === null ? [] : [limitsLine(limits)]),
    "Intake works on the published site and on version and draft addresses alike, so a form " +
      "can be tried on the draft. A declared form accepts as soon as the project has a " +
      "published site; declaring or changing a form needs no re-publish.",
    // Last, because it is the one thing an agent gets wrong: the keys are the contract,
    // the visible text is not. Said on every read, not only when a form is written.
    "Keys: the form key and the field keys above are the contract, matched exactly. The text a " +
      "visitor reads is yours to choose — renaming a label on the page changes nothing here.",
  ];
}

/**
 * One form as the contract the site's markup must meet: every field with the rule its
 * value has to satisfy, then where a submission goes, what comes back, how often it may be
 * sent and what is matched exactly.
 */
export function renderForm(form: LeadForm, limits: LeadIntakeLimits | null): string {
  const fields = form.fields.flatMap((field, index) => {
    // A field's rule reads only the value bounds out of these limits; how often the form
    // may be sent belongs to the form, not to any one field.
    const rule = fieldRule(field, limits);
    const required = field.required ? "required" : "optional";
    return [
      `${index + 1}. ${keyWithLabel(field.key, field.label)} — ${fieldTypeName(field.type)}, ${required}`,
      `   ${fieldRuleText(rule)}`,
    ];
  });

  return [
    `Form ${keyWithLabel(form.key, form.label)} — ${fieldCountText(form.fields)}`,
    ...fields,
    "",
    ...submitLines(form, limits),
  ].join("\n");
}
