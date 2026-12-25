import type { Metadata } from "next";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { getCompanyConfig } from "@/lib/config";

import { InviteAccept } from "./invite-accept";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Where an invite link leads. The link is spent only by the press on this
 * page, not by opening it: a mail scanner that fetches every link in an email would
 * otherwise use it up before the person ever saw it.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }): Promise<React.JSX.Element> {
  const { token } = await params;
  await initOwnerLingui();
  return <InviteAccept token={token} productName={getCompanyConfig().COMPANY_PRODUCT_NAME} />;
}
