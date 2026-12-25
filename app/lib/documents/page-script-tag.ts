// How a document page asks for its diagram script. Kept apart from
// page-script.ts, which reads the script from disk: the page itself is also drawn in
// the browser, by the HTML viewer, and a client bundle cannot take node:fs.

import { getPublicBaseUrl } from "@/lib/config";

/** The path the script is served at, under the product's address. */
export const DIAGRAM_SCRIPT_PATH = "/api/document-page/diagrams.js";

/**
 * The tag a page with a diagram loads the script with, from the product's own address.
 * In the browser that address is the one the viewer is open on: the server's
 * environment is not there to read.
 */
export function diagramScriptTag(): string {
  const base = typeof window === "undefined" ? getPublicBaseUrl() : window.location.origin;
  return `<script src="${base}${DIAGRAM_SCRIPT_PATH}" defer></script>`;
}
