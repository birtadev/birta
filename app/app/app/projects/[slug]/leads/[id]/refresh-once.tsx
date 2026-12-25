"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Refresh the tree once, right after opening a lead marked it as seen.
 * A soft navigation re-renders the page but not the layout above it, so without this
 * the tab's "new" badge would keep showing a lead the owner is looking at. Rendered
 * only on the render that did the marking, so a second visit refreshes nothing.
 */
export function RefreshOnce(): null {
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    router.refresh();
  }, [router]);

  return null;
}
