import { msg, plural } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import type { LeadEntry } from "@/lib/publish";

import {
  actionLink,
  block,
  caption,
  emailShell,
  fieldLine,
  footnote,
  paragraph,
  plainText,
} from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";
import { formatDayIn, formatTimeIn } from "@/lib/format";
import { leadValueText } from "@/lib/leads/value-text";

/** One lead of the window, as the digest names it. */
export interface DigestLead {
  // The form's title, or the key it was declared under when it carries none.
  formName: string;
  at: Date;
  // Everything the visitor left, as the snapshot froze it.
  fields: LeadEntry[];
  // Where this lead lives in the panel.
  url: string;
}

interface LeadsDigestInput {
  productName: string;
  // The project's NAME, not its address: the owner reads the label they gave it.
  projectName: string;
  leads: DigestLead[];
  i18n: I18n;
}

/** One field's label — its title, or the key it was declared under. */
function fieldName(entry: LeadEntry): string {
  return entry.label ?? entry.key;
}

/** A consent box, in words. The only value whose text belongs to a catalog. */
function consentText(value: boolean, i18n: I18n): string {
  return value ? i18n._(msg`yes`) : i18n._(msg`no`);
}

/** One submitted value as this email prints it. */
function valueText(entry: LeadEntry, i18n: I18n): string {
  return typeof entry.value === "boolean"
    ? consentText(entry.value, i18n)
    : leadValueText(i18n.locale, entry);
}

/**
 * The leads digest: everything that came in through the project's forms
 * while the window was open, in one message — the form each came through, when, all
 * of what the visitor left, and the way to the lead in the panel.
 *
 * It carries personal data by nature, which is why it only ever goes to the account
 * email of someone who reaches the project — the sender decides that, not this file.
 *
 * Times are UTC, like every date the panel shows (lib/format.ts).
 */
export function renderLeadsDigest({
  productName,
  projectName,
  leads,
  i18n,
}: LeadsDigestInput): EmailContent {
  const count = leads.length;
  const subject = i18n._(
    msg`${plural(count, { one: "New lead", other: "# new leads" })} · ${projectName}`,
  );
  const heading = i18n._(
    msg`${plural(count, { one: "A new lead", other: "# new leads" })} on ${projectName}`,
  );
  const openLead = i18n._(msg`Open the lead`);
  const why = i18n._(
    msg`You are getting this because you have access to ${projectName} in ${productName}.`,
  );

  /** What a lead's block says under its heading: its fields, or that none were filled. */
  const contentOf = (lead: DigestLead): string => {
    const fields = lead.fields.map((entry) => fieldLine(fieldName(entry), valueText(entry, i18n)));
    // A lead can arrive with nothing filled in — every field optional and left blank.
    // The line says so rather than leaving a block that looks broken.
    return fields.length > 0 ? fields.join("") : paragraph(i18n._(msg`No fields were filled in.`));
  };

  /** Its heading: which form it came through and when. */
  const headingOf = (lead: DigestLead): string =>
    `${lead.formName} · ${formatDayIn(i18n.locale, lead.at)}, ${formatTimeIn(i18n.locale, lead.at)}`;

  const blocks = leads.map((lead) =>
    block([caption(headingOf(lead)), contentOf(lead), actionLink(lead.url, openLead)].join("")),
  );

  const text = plainText([
    heading,
    "",
    ...leads.flatMap((lead) => [
      headingOf(lead),
      ...(lead.fields.length > 0
        ? lead.fields.map((entry) => `${fieldName(entry)}: ${valueText(entry, i18n)}`)
        : [i18n._(msg`No fields were filled in.`)]),
      lead.url,
      "",
    ]),
    why,
  ]);

  return {
    subject,
    html: emailShell({
      locale: i18n.locale,
      productName,
      heading,
      bodyHtml: [...blocks, footnote(why)].join(""),
    }),
    text,
  };
}
