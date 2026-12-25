"use client";

import { useLingui } from "@lingui/react/macro";

import { parseLocale } from "./locales";
import { localePath } from "./path";

/**
 * The client-side twin of `localeHref`: an internal address marked for the language
 * the component is rendering in.
 *
 * Client components read the language off the Lingui instance the root layout handed
 * down, so this is the one place that unpacks it — a link built with the language
 * spelled out by hand is a link someone will forget to mark.
 */
export function useLocaleHref(): (href: string) => string {
  const { i18n } = useLingui();
  const locale = parseLocale(i18n.locale);
  return (href: string): string => (href.startsWith("/") ? localePath(locale, href) : href);
}
