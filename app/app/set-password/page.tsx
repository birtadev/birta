import { panelPath } from "@/lib/panel/path";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { needsPasswordSetup } from "@/lib/account/password-setup";
import { BANNED_PATH } from "@/lib/admin/panel-gate";
import { isBanned } from "@/lib/admin/state";
import { getRequestSession } from "@/lib/auth-request";

import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The set-password screen: the only page an account that came in through
 * an invite link on a stack without mail can open until it has a password.
 */
export default async function SetPasswordPage(): Promise<React.JSX.Element> {
  // headers() first: it marks the route dynamic, so the env-less build never reaches auth.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (await isBanned(session.user.id)) redirect(BANNED_PATH);
  if (!(await needsPasswordSetup(session.user.id))) redirect(panelPath());
  await initOwnerLingui();
  return <SetPasswordForm email={session.user.email} />;
}
