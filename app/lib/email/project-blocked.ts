import { msg } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import { refusalReasons } from "@/extensions/refusal-reasons";
import { emailShell, paragraph, plainText } from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";

interface ProjectBlockedInput {
  productName: string;
  projectName: string;
  address: string;
  /** Null where the person's own administrator is the support. */
  supportEmail: string | null;
  i18n: I18n;
}

/** The one mail a project block sends: which site stopped, and where to appeal. */
export function renderProjectBlocked({
  productName,
  projectName,
  address,
  supportEmail,
  i18n,
}: ProjectBlockedInput): EmailContent {
  const subject = i18n._(msg`Your project ${projectName} has been blocked`);
  const reason = i18n._(refusalReasons.projectBlockedMail(projectName, address));
  const appeal = i18n._(
    supportEmail === null
      ? msg`Its site no longer opens. If you believe this is a mistake, contact your administrator.`
      : msg`Its site no longer opens. If you believe this is a mistake, write to ${supportEmail}.`,
  );
  const line = `${reason} ${appeal}`;
  return {
    subject,
    html: emailShell({ locale: i18n.locale, productName, heading: subject, bodyHtml: paragraph(line) }),
    text: plainText([subject, "", line]),
  };
}
