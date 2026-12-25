import type { Metadata } from "next";
import {
  Geist_Mono,
  Inter,
  JetBrains_Mono,
  Manrope,
  Space_Grotesk,
} from "next/font/google";

import "@/app/globals.css";
import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { LinguiClientProvider } from "@/app/i18n/LinguiClientProvider";
import { documentExtension } from "@/extensions/document";
import { getCompanyConfig } from "@/lib/config";
import type { Locale } from "@/lib/locale/locales";
import { cn } from "@/lib/utils";

// Preload decides only what is fetched ahead of the CSS: every subset's @font-face
// still ships, so Cyrillic text gets Inter's Cyrillic through unicode-range — just
// without forcing that file onto pages that never draw a Cyrillic glyph.
// Only the two faces the first screen paints with are preloaded (this and the display
// face below); the rest load when a page actually uses them.
const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

// Display face for headings — a crisp, technical grotesk, wired to the theme's
// --font-display token (see globals.css) so every heading picks it up.
const spaceGrotesk = Space_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
  display: "swap",
});

// Space Grotesk and Geist Mono carry no Cyrillic at all, so each gets a companion
// next in its stack (see the font tokens in globals.css): Latin glyphs stay with
// the primary face, Cyrillic falls through to the closest-looking one that has it.
const manrope = Manrope({
  variable: "--font-display-cyrillic",
  subsets: ["cyrillic"],
  display: "swap",
  preload: false,
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono-cyrillic",
  subsets: ["cyrillic"],
  display: "swap",
  preload: false,
});

/**
 * Default title/description for pages without their own — the product's brand.
 * Shared by both root layouts: the public one passes its segment's language, the
 * owner surfaces the account's.
 */
export function rootMetadata(locale: Locale): Metadata {
  return { title: getCompanyConfig().COMPANY_PRODUCT_NAME, ...documentExtension.metadata(locale) };
}

/**
 * The html document every page is drawn in. A root layout hands its
 * language here, so the fonts, catalogs and page-wide mounts stay one piece.
 */
export function RootDocument({
  locale,
  children,
}: Readonly<{ locale: Locale; children: React.ReactNode }>): React.JSX.Element {
  const i18n = getI18nInstance(locale);

  return (
    <html
      lang={locale}
      className={cn(
        "h-full",
        "antialiased",
        geistMono.variable,
        inter.variable,
        spaceGrotesk.variable,
        manrope.variable,
        jetbrainsMono.variable,
        "font-sans",
      )}
    >
      <body className="min-h-full flex flex-col">
        <LinguiClientProvider initialLocale={locale} initialMessages={i18n.messages}>
          {children}
          {documentExtension.translatedMounts()}
        </LinguiClientProvider>
        {documentExtension.mounts()}
      </body>
    </html>
  );
}
