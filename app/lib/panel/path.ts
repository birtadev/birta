import { PANEL_PREFIX } from "@/extensions/panel-prefix";

/** The address of a panel page; every link into the panel is built here, so the prefix has one owner. */
export function panelPath(page: "" | `/${string}` = ""): string {
  return `${PANEL_PREFIX}${page}` || "/";
}
