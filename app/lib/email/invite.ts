import { msg } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import { actionLink, emailShell, paragraph, plainText } from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";

interface InviteInput {
  productName: string;
  url: string;
  i18n: I18n;
}

/** The invitation email: the invite link an admin issued, and nothing else. */
export function renderInvite({ productName, url, i18n }: InviteInput): EmailContent {
  const subject = i18n._(msg`You are invited to ${productName}`);
  const line = i18n._(msg`An account in ${productName} has been created for you. Open the link to sign in.`);
  const action = i18n._(msg`Sign in to ${productName}`);
  const note = i18n._(msg`The link works once and for a limited time.`);
  return {
    subject,
    html: emailShell({
      locale: i18n.locale,
      productName,
      heading: subject,
      bodyHtml: paragraph(line) + actionLink(url, action) + paragraph(note, "muted"),
    }),
    text: plainText([subject, "", line, "", url, "", note]),
  };
}
