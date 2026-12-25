import type { Metadata } from "next";

import { initLingui } from "@/app/i18n/initLingui";
import { RootDocument, rootMetadata } from "@/components/root-document";
import { notFoundRenders, NotFoundPage } from "@/extensions/not-found";
import { DEFAULT_LOCALE } from "@/lib/locale/locales";

/** The brand title every public page carries, and never indexed. */
export async function generateMetadata(): Promise<Metadata> {
  await notFoundRenders();
  return { ...rootMetadata(DEFAULT_LOCALE), robots: { index: false, follow: false } };
}

/** An address nothing matched — an unknown public address, or an unknown panel path. */
export default async function GlobalNotFound(): Promise<React.JSX.Element> {
  await notFoundRenders();
  await initLingui(DEFAULT_LOCALE);
  return (
    <RootDocument locale={DEFAULT_LOCALE}>
      <NotFoundPage />
    </RootDocument>
  );
}
