// The limits this server enforces, in the shape the agent-facing contract quotes. One
// place, because a form's documented limit has to be the limit intake applies.

import type { LeadIntakeLimits } from "@/lib/publish";

import { getLeadConfig } from "@/lib/config";

/** The configured bounds a form's contract quotes and intake holds a submission to. */
export function leadIntakeLimits(): LeadIntakeLimits {
  const config = getLeadConfig();
  return {
    shortMaxLength: config.LEAD_MAX_SHORT_VALUE_LENGTH,
    longMaxLength: config.LEAD_MAX_LONG_VALUE_LENGTH,
    emailMaxLength: config.LEAD_MAX_EMAIL_LENGTH,
    phoneMinDigits: config.LEAD_PHONE_MIN_DIGITS,
    phoneMaxDigits: config.LEAD_PHONE_MAX_DIGITS,
    numberMin: config.LEAD_NUMBER_MIN,
    numberMax: config.LEAD_NUMBER_MAX,
    numberMaxDecimals: config.LEAD_NUMBER_MAX_DECIMALS,
    datePastYears: config.LEAD_DATE_PAST_YEARS,
    dateFutureYears: config.LEAD_DATE_FUTURE_YEARS,
    bodyMaxBytes: config.LEAD_MAX_BYTES,
    maxPerVisitor: config.LEAD_MAX_PER_VISITOR,
    visitorWindowSeconds: config.LEAD_VISITOR_WINDOW_SECONDS,
    maxPerProject: config.LEAD_MAX_PER_PROJECT,
    projectWindowSeconds: config.LEAD_PROJECT_WINDOW_SECONDS,
  };
}
