import { msg, plural } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import { emailShell, footnote, paragraph, plainText, slab } from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";

interface OtpEmailInput {
  code: string;
  // Drives the "expires in N minutes" line; same value as the code's real TTL
  // (AUTH_OTP_TTL_SECONDS) so what the owner reads can't drift from the truth.
  ttlSeconds: number;
  // The brand (COMPANY_PRODUCT_NAME), passed in so the message is config-driven
  // rather than hardcoded.
  productName: string;
  // Catalog the wording is resolved against. Handed in rather than resolved here:
  // the code travels to whoever is signing in, in the language their browser asked
  // for, and this way a test can hand in a catalog of its own.
  i18n: I18n;
}

/**
 * The sign-in code email content: the code large and front-and-centre,
 * how long it lasts, and a reassuring note for anyone who didn't ask for it.
 * Jargon-free per the mission voice; content is provider-independent.
 */
export function renderOtpEmail({
  code,
  ttlSeconds,
  productName,
  i18n,
}: OtpEmailInput): EmailContent {
  // Never rounds down to zero: a code that lasts 20 seconds still promises a minute
  // rather than telling the owner it has already expired.
  const minutes = Math.max(1, Math.round(ttlSeconds / 60));
  const subject = i18n._(msg`Your ${productName} sign-in code`);
  const heading = i18n._(msg`Your sign-in code`);
  const expiresLong = i18n._(
    msg`This code expires in ${plural(minutes, { one: "# minute", other: "# minutes" })}.`,
  );
  const expiresShort = i18n._(
    msg`Expires in ${plural(minutes, { one: "# minute", other: "# minutes" })}.`,
  );
  const ignore = i18n._(msg`Didn't request this? You can safely ignore this email.`);

  const text = plainText([heading, "", code, "", expiresLong, "", ignore]);

  // The code sits in its own slab rather than a paragraph — it is the one thing the
  // owner came to this message for, and it has to be readable at a glance and
  // selectable in a tap.
  const body = [
    slab(code),
    `<div style="padding-top:24px;">${paragraph(expiresShort)}</div>`,
    footnote(ignore),
  ].join("");

  return { subject, html: emailShell({ locale: i18n.locale, productName, heading, bodyHtml: body }), text };
}
