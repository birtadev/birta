// What the panel's side menu offers and where the panel root lands.
// Pure, so the server layout, the pages that redirect and the tests share one answer.

import { EMPTY_PANEL_PAGE } from "@/extensions/panel-prefix";
import { panelPath } from "@/lib/panel/path";

// "Home": every project of the person; under it, their own ones and the shared ones.
export const FILES_PATH = panelPath("/files");
export const OWN_FILES_PATH = panelPath("/files/mine");
export const SHARED_FILES_PATH = panelPath("/files/shared");
export const NEW_PROJECT_PATH = panelPath("/projects/new");

export interface MenuState {
  // The person has a live project, their own or shared with them.
  hasProjects: boolean;
}

/** Where the panel root, and any section the person lacks, sends them. */
export function landingPath({ hasProjects }: MenuState): string {
  return hasProjects ? FILES_PATH : panelPath(EMPTY_PANEL_PAGE);
}

/** Whether the project lists are there: with a project of any kind, or as the page a person starts from. */
export function showsFiles(state: MenuState): boolean {
  return landingPath(state) === FILES_PATH;
}

/** Whether a panel path belongs to "Home": the list itself and every project page. */
export function inFiles(pathname: string): boolean {
  return pathname === FILES_PATH || pathname.startsWith(panelPath("/projects"));
}

/** Whether a panel path is this section's page or one under it. */
export function inSection(pathname: string, section: string): boolean {
  return pathname === section || pathname.startsWith(`${section}/`);
}
