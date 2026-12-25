import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { BanWatch } from "@/components/ban-watch";
import { MailProvider } from "@/components/mail-context";
import { OwnerDocument } from "@/components/owner-document";
import { PanelMenu } from "@/components/panel-menu";
import { rootMetadata } from "@/components/root-document";
import { docsAddress } from "@/extensions/docs";
import { panelFrame } from "@/extensions/panel";
import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { SETTINGS_PATH } from "@/lib/account/paths";
import { needsPasswordSetup, SET_PASSWORD_PATH } from "@/lib/account/password-setup";
import { BANNED_PATH } from "@/lib/admin/panel-gate";
import { ADMIN_PATH } from "@/lib/admin/paths";
import { isAdmin, isBanned } from "@/lib/admin/state";
import { getRequestSession } from "@/lib/auth-request";
import { getCompanyConfig, mailEnabled } from "@/lib/config";
import { listedProjects } from "@/lib/projects/listed";
import { localeHref } from "@/lib/locale/href";
import { appLocale } from "@/lib/locale/request";

/** The brand defaults, and the owner panel is private — kept out of search entirely. */
export async function generateMetadata(): Promise<Metadata> {
  return { ...rootMetadata(await appLocale()), robots: { index: false, follow: false } };
}

/**
 * Root layout of the panel and the session guard for every admin page. Layouts do not re-run on soft navigation
 * between sibling pages, so future mutating server actions must re-check the
 * session themselves.
 */
export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): Promise<React.JSX.Element> {
  // headers() must come first: it marks the route dynamic, so the build never
  // reaches the env-validating auth setup (next build runs env-less).
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  // A banned account sees only the ban page, from every panel address —
  // ahead of the admin mark, which the ban outweighs.
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  const [banned, admin] = await Promise.all([
    isBanned(session.user.id),
    isAdmin(session.user.id),
  ]);
  if (banned) redirect(BANNED_PATH);
  // An invite on a stack without mail opens only the set-password screen.
  if (await needsPasswordSetup(session.user.id)) redirect(SET_PASSWORD_PATH);
  // The header's links are marked while this JSX is built, before OwnerDocument
  // renders — the language has to be set up here already, not only there.
  const i18n = await initOwnerLingui();
  const frame = await panelFrame(session.user.id, i18n);
  const hasProjects = (await listedProjects(session.user.id)).length > 0;

  return (
    <OwnerDocument>
      <MailProvider enabled={mailEnabled()}>
      {/* Two cards on a grey ground; on a narrow screen they close up into one column. */}
      <div className="flex min-h-dvh flex-col bg-ground md:flex-row md:gap-2 md:p-2.5">
        {/* The side menu replaces the top bar. */}
        <PanelMenu
          state={{ hasProjects }}
          productName={COMPANY_PRODUCT_NAME}
          docsHref={localeHref(docsAddress())}
          extras={frame.menu}
          settingsHref={SETTINGS_PATH}
          adminHref={admin ? ADMIN_PATH : null}
          name={session.user.name}
          email={session.user.email}
          block={frame.menuBlock}
          connect={frame.connect}
        />
        {/* Clipped, not scrolled: the page itself scrolls, and "back" returns to its place. */}
        <div className="flex min-w-0 flex-1 flex-col bg-background md:overflow-clip md:rounded-xl md:border md:shadow-xs">
          {children}
        </div>
        <BanWatch />
        {frame.mounts}
      </div>
      </MailProvider>
    </OwnerDocument>
  );
}
