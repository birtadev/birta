"use client";

import type { PanelHelp, PanelSection } from "@/lib/extension-points/panel";

/** What the server half (extensions/panel) hands to the menu: nothing. */
export type PanelMenuExtras = null;

/** Sections after the project lists. */
export const PANEL_SECTIONS: readonly PanelSection[] = [];

/** An instance has nobody to write to from the menu. */
export function usePanelHelp(_extras: PanelMenuExtras): PanelHelp | null {
  return null;
}
