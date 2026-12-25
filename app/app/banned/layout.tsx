import type { Metadata } from "next";

import { OwnerDocument } from "@/components/owner-document";
import { rootMetadata } from "@/components/root-document";
import { appLocale } from "@/lib/locale/request";

/** Default title/description in the account's language; never indexed. */
export async function generateMetadata(): Promise<Metadata> {
  return { ...rootMetadata(await appLocale()), robots: { index: false, follow: false } };
}

/**
 * Root layout of the ban page: its own document, apart from the panel's, so that a
 * panel page sending a banned person here is a full navigation.
 */
export default async function BannedLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): Promise<React.JSX.Element> {
  return <OwnerDocument>{children}</OwnerDocument>;
}
