import { msg } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import { refusalReasons } from "@/extensions/refusal-reasons";
import { emailShell, paragraph, plainText } from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";

interface AccountBannedInput {
  productName: string;
  /** Null where the person's own administrator is the support. */
  supportEmail: string | null;
  i18n: I18n;
}

/** The one mail a ban sends: why the sites stopped, and where to appeal. */
export function renderAccountBanned({ productName, supportEmail, i18n }: AccountBannedInput): EmailContent {
  const subject = i18n._(msg`Your ${productName} account has been suspended`);
  const reason = i18n._(refusalReasons.accountSuspendedMail(productName));
  const appeal = i18n._(
    supportEmail === null
      ? msg`Your sites no longer open. If you believe this is a mistake, contact your administrator.`
      : msg`Your sites no longer open. If you believe this is a mistake, write to ${supportEmail}.`,
  );
  const line = `${reason} ${appeal}`;
  return {
    subject,
    html: emailShell({ locale: i18n.locale, productName, heading: subject, bodyHtml: paragraph(line) }),
    text: plainText([subject, "", line]),
  };
}
