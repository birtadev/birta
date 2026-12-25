import type { Locale } from "@/lib/locale/locales";

/** The two word lists a guest's name is drawn from; any first word goes with any second. */
export interface WordPair {
  first: readonly string[];
  second: readonly string[];
}

/** Word lists of the languages a version adds; the English one is the core's. */
export type NicknamesExtension = Record<Exclude<Locale, "en">, WordPair>;
