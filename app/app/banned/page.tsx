import { panelPath } from "@/lib/panel/path";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { links } from "@/extensions/links";
import { refusalReasons } from "@/extensions/refusal-reasons";
import { isBanned } from "@/lib/admin/state";
import { getRequestSession } from "@/lib/auth-request";

import { BanPage } from "./ban-page";

/**
 * The ban page, for a signed-in banned account only: nobody signed in
 * goes to sign in, and anyone not banned — a lifted ban included — back to the panel.
 */
export default async function BannedPage(): Promise<React.JSX.Element> {
  // headers() first: it marks the route dynamic, so the env-less build never reaches auth.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await isBanned(session.user.id))) redirect(panelPath());
  const i18n = await initOwnerLingui();
  return <BanPage reason={i18n._(refusalReasons.accountSuspended)} supportEmail={links.supportEmail()} />;
}
