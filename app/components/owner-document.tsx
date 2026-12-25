import { initLingui } from "@/app/i18n/initLingui";
import { RootDocument } from "@/components/root-document";
import { appLocale } from "@/lib/locale/request";

/**
 * Root document of the surfaces shown to one owner — the panel, sign-in and the
 * agent connection. They are rendered per request and speak the account's language
 * (the browser's before there is an account), unlike the public pages, which are
 * prepared by the release under their language segment.
 */
export async function OwnerDocument({
  children,
}: Readonly<{ children: React.ReactNode }>): Promise<React.JSX.Element> {
  const locale = await appLocale();
  await initLingui(locale);
  return <RootDocument locale={locale}>{children}</RootDocument>;
}
