"use client";

// Reading and writing the remembered view in this browser. Split from
// lib/site-view.ts because these touch `document`: imported into a server component
// by accident they would not fail loudly, they would quietly report the default.

import { DEFAULT_SITE_VIEW, siteViewCookie, siteViewFrom, type SiteView } from "./site-view";

/** What this browser currently asks for; its cookie is the only source of truth. */
export function readSiteView(): SiteView {
  return siteViewFrom(document.cookie) ?? DEFAULT_SITE_VIEW;
}

/**
 * Remember the owner's choice, and say whether it stuck. A `__Host-` cookie is
 * refused outright on a panel served over plain http, and a refused assignment does
 * not throw — so the caller is told rather than left to find out on the next read.
 */
export function writeSiteView(view: SiteView): boolean {
  try {
    document.cookie = siteViewCookie(view);
  } catch {
    // Storage can be denied outright; the switch still redraws for this visit.
    return false;
  }
  // The jar itself, not `readSiteView`: a browser that refuses the cookie reads back
  // as nothing, and nothing coerced to the default would report a write of "table" as
  // having stuck.
  return siteViewFrom(document.cookie) === view;
}

/** Forget it — on signing out, and on reaching the sign-in screen by any other route. */
export function clearSiteView(): void {
  try {
    document.cookie = siteViewCookie(null);
  } catch {
    // Same as above: nothing else depends on the clear succeeding.
  }
}
