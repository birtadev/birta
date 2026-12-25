import "server-only";

import { setupI18n } from "@lingui/core";
import { cache } from "react";

import { messages as enMessages } from "../locales/en/messages";
import { messagesExtension } from "@/extensions/messages";

// One compiled catalog per supported language; all ship in the image and the one
// a request gets is decided per surface (lib/locale). English is the fallback.
const catalogs: Record<string, typeof enMessages> = {
  ...messagesExtension,
  en: { ...enMessages, ...messagesExtension.en },
};

/**
 * Per-request i18n instance for Server Components (memoized by React cache),
 * since server components have no React context to read the active locale from.
 */
export const getI18nInstance = cache((locale: string): ReturnType<typeof setupI18n> =>
  setupI18n({
    locale,
    messages: { [locale]: catalogs[locale] ?? catalogs.en },
  }),
);
