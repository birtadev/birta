"use client";

import { useEffect } from "react";

import { clearSiteView } from "@/lib/site-view-browser";

/**
 * Mounted on the sign-in screen, which nobody signed in ever sees: reaching it means
 * this browser has no owner, so the shape it was listing sites in is forgotten here. Doing
 * it here rather than in the sign-out button covers every way of ending up signed out —
 * the button, an expired session, a sign-out elsewhere — so the next owner to use this
 * browser opens on the default.
 */
export function ForgetSiteView(): null {
  useEffect(() => {
    clearSiteView();
  }, []);
  return null;
}
