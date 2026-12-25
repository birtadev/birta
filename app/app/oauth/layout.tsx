import type { Metadata } from "next";

import { OwnerDocument } from "@/components/owner-document";
import { rootMetadata } from "@/components/root-document";
import { appLocale } from "@/lib/locale/request";

/** Default title/description in the language this owner surface speaks. */
export async function generateMetadata(): Promise<Metadata> {
  return rootMetadata(await appLocale());
}

/** Root layout of this owner surface: its own document, in the account's language. */
export default async function OwnerSurfaceLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): Promise<React.JSX.Element> {
  return <OwnerDocument>{children}</OwnerDocument>;
}
