// Why a submission was refused, in one place. Every refusal carries the
// context its sentence needs, so the answer says what is wrong rather than only
// that something is.
//
// The wording is English and machine-facing on purpose: Birta tells the agent which
// rule the submission broke so the agent can show the visitor its own text in its
// own voice. Nothing here is ever shown to a visitor by us.

import {
  fieldTypeName,
  intakeRefusalStatus,
  windowText,
  type LeadFieldType,
} from "@/lib/publish";

export type LeadRefusal =
  | { code: "invalid_body" }
  | { code: "payload_too_large"; limit: number }
  | { code: "no_such_form"; form: string }
  | { code: "unknown_field"; field: string }
  | { code: "missing_field"; field: string }
  | { code: "invalid_value"; field: string; type: LeadFieldType }
  | { code: "not_an_option"; field: string; allowed: string[] }
  | { code: "value_too_long"; field: string; limit: number }
  // The bounds are rendered as strings: a number's range and a date's window are the
  // same kind of refusal, and only their wording differs.
  | { code: "value_out_of_range"; field: string; min: string; max: string }
  | { code: "value_too_precise"; field: string; limit: number }
  | { code: "too_many_values"; field: string; limit: number }
  | { code: "consent_not_given"; field: string }
  | { code: "too_many_submissions"; limit: number; windowSeconds: number }
  | { code: "project_busy"; limit: number; windowSeconds: number }
  | { code: "form_unavailable" };

export type LeadRefusalCode = LeadRefusal["code"];

// A window is worded by the shared contract (`windowText`), not here: the limit a form
// documents and the limit a refusal reports have to read as the same sentence.

/** Render a refusal for whoever wrote the form: which rule broke, and on what. */
export function leadRefusalMessage(refusal: LeadRefusal): string {
  switch (refusal.code) {
    case "invalid_body":
      return "The submission must be a JSON object of field keys and their values.";
    case "payload_too_large":
      return `A submission may be at most ${refusal.limit} bytes.`;
    case "no_such_form":
      return (
        `This site has no form declared under the key "${refusal.form}". Declare it first, or ` +
        "submit under the key it was declared with."
      );
    case "unknown_field":
      return (
        `The form does not declare a field "${refusal.field}". A submission may only carry the ` +
        "declared field keys."
      );
    case "missing_field":
      return `The field "${refusal.field}" is required and was not submitted.`;
    case "invalid_value":
      return (
        `The value of "${refusal.field}" does not fit its type ${refusal.type} ` +
        `(${fieldTypeName(refusal.type)}).`
      );
    case "not_an_option":
      return (
        `The value of "${refusal.field}" is not one of its declared options: ` +
        `${refusal.allowed.join(", ")}.`
      );
    case "value_too_long":
      return `The value of "${refusal.field}" is longer than ${refusal.limit} characters.`;
    case "value_out_of_range":
      return (
        `The value of "${refusal.field}" is outside the range this field accepts: ` +
        `${refusal.min} to ${refusal.max}.`
      );
    case "value_too_precise":
      return (
        `The value of "${refusal.field}" carries more than ${refusal.limit} decimal ` +
        `${refusal.limit === 1 ? "place" : "places"}.`
      );
    case "too_many_values":
      return (
        `The field "${refusal.field}" takes at most ${refusal.limit} ` +
        `${refusal.limit === 1 ? "value" : "values"}, and more were submitted.`
      );
    case "consent_not_given":
      return (
        `The field "${refusal.field}" is a required consent and was submitted as not given. ` +
        "Submit it only once the visitor has agreed."
      );
    case "too_many_submissions":
      return (
        `This visitor has already sent ${refusal.limit} submissions in ${windowText(refusal.windowSeconds)}. ` +
        "Ask them to try again later."
      );
    case "project_busy":
      return (
        `This site has taken its ${refusal.limit} leads for ${windowText(refusal.windowSeconds)}. ` +
        "Intake resumes as the window moves on."
      );
    case "form_unavailable":
      return "This form is unavailable.";
  }
}

/**
 * The HTTP status a refusal answers with. Taken from the shared contract rather than
 * decided here: get_form documents these statuses to the agent, and a status the
 * documentation did not promise would be a broken contract, not a detail.
 */
export function leadRefusalStatus(refusal: LeadRefusal): number {
  return intakeRefusalStatus(refusal.code);
}

/** The field a refusal is about, when it is about one — the answer names it. */
export function leadRefusalField(refusal: LeadRefusal): string | null {
  return "field" in refusal ? refusal.field : null;
}
