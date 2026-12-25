import "server-only";

import { getI18n } from "@lingui/react/server";

import { type Locale, parseLocale } from "./locales";

/**
 * The language the current Server Component tree is rendering in.
 *
 * Read off the Lingui instance the page already set up (initLingui) rather than
 * re-deriving it from the request: a component that renders translated text and a
 * link built beside it must agree, and this way they cannot drift. Synchronous, so
 * shared pieces like the header and footer keep their links marked without every
 * caller having to hand the language down.
 *
 * English when no instance is set — the same fallback every other reader takes.
 */
export function renderedLocale(): Locale {
  return parseLocale(getI18n()?.i18n.locale);
}
