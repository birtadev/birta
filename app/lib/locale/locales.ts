import { LOCALES } from "@/extensions/locales";

/**
 * The languages the product ships catalogs for, and the one language everything
 * falls back to.
 *
 * Deliberately apart from the environment config: a language is a
 * property of the request — of its path, its browser, or its account — never of the
 * deployment. One deploy serves every language, so nothing here reads the env.
 */
export const SUPPORTED_LOCALES = LOCALES;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

/**
 * Source language of every string, and what any missing or unrecognised signal
 * reads as: an unmarked address, an unknown Accept-Language, an account that has
 * never signed in since the column existed.
 */
export const DEFAULT_LOCALE: Locale = "en";

// Widened once so membership can be tested against an arbitrary string without an
// assertion; the narrow tuple above stays the source of the Locale type.
const KNOWN: readonly string[] = SUPPORTED_LOCALES;

/** Whether a value is one of the languages this codebase carries a catalog for. */
export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && KNOWN.includes(value);
}

/**
 * A stored or transmitted language value as a locale. Anything unrecognised reads
 * as English rather than throwing: every caller sits on a request path where a
 * malformed header or a stale column must still render a page.
 */
export function parseLocale(value: string | null | undefined): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}
