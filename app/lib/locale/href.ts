import "server-only";

import { localePath } from "./path";
import { renderedLocale } from "./server";

/**
 * One of our own addresses, marked for the language this tree is rendering in — the single
 * way a Server Component should build an internal link.
 *
 * Every link that forgets the mark drops a reader onto a page in another language they
 * cannot get back from, there being no switcher anywhere: that is one failure with
 * one cause, so it gets one helper rather than a `localePath(renderedLocale(), …)`
 * spelled out at each link site.
 *
 * The panel is included on purpose: it takes its language from the account, and
 * `renderedLocale()` is that language there, so a panel link out to the docs lands in
 * the language the owner is working in.
 *
 * Anything that is not one of our own paths travels untouched: another site, an
 * anchor within the page, a mailto.
 */
export function localeHref(href: string): string {
  if (!href.startsWith("/")) return href;
  return localePath(renderedLocale(), href);
}
