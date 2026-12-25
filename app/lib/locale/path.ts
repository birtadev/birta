/**
 * The language mark in an address.
 *
 * English, the source language, is unmarked; every other language lives under its own
 * first segment ("/de/docs").
 */

import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from "./locales";

/** Languages that carry a mark — every supported one except the unmarked default. */
export const MARKED_LOCALES: readonly Locale[] = SUPPORTED_LOCALES.filter(
  (locale) => locale !== DEFAULT_LOCALE,
);

/**
 * The address a link should carry in this language: "/docs" stays "/docs" in English
 * and becomes "/de/docs" in German.
 *
 * A query or hash rides along untouched — marking the path without splitting them off
 * would produce "/de/#setup" on some and a broken address on others.
 */
export function localePath(locale: Locale, path: string): string {
  if (locale === DEFAULT_LOCALE || !path.startsWith("/")) return path;
  const cut = path.search(/[#?]/);
  const base = cut === -1 ? path : path.slice(0, cut);
  const suffix = cut === -1 ? "" : path.slice(cut);
  const marked = base === "/" ? `/${locale}` : `/${locale}${base}`;
  return `${marked}${suffix}`;
}
