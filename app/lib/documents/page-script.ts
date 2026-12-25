// The script that draws a document page's diagrams, as it is served.
//
// One file from the product's own address: the drawing library first, then the page's
// own script (page-script.js) wrapped in a closure with its settings in front. A page
// asks for it only when it holds a diagram, so a document without one loads nothing.
// Both are carried as text, never run here: they run in a published page, not in the app.

import { readFileSync } from "node:fs";
import path from "node:path";

import { toHtml } from "hast-util-to-html";
import mermaidBundle from "mermaid/dist/mermaid.min.js" with { type: "text" };

import { isProductionRuntime } from "@/lib/config";

import { icon, type IconName } from "./icons";

// The zoom steps of the diagram window and the drawing limit.
const DRAW_LIMIT_MS = 10_000;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3];
const LABELS = { fit: "Fit", zoomOut: "Zoom out", zoomIn: "Zoom in", close: "Close" };

// Settings a diagram's own source may not change: the safety of the drawing, and the
// look of the page — the author colours a node or a link, never the whole picture.
const SECURE_KEYS = [
  "secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "theme",
  "themeVariables", "themeCSS", "look", "handDrawnSeed", "darkMode", "fontFamily",
  "altFontFamily", "fontSize", "dompurifyConfig", "htmlLabels", "arrowMarkerAbsolute",
  "suppressErrorRendering", "logLevel", "deterministicIds", "deterministicIDSeed", "layout",
];

let cached: string | undefined;

/** An icon as markup, for the buttons the page's script builds in the browser. */
function iconMarkup(name: IconName): string {
  return toHtml(icon(name, "dg-icon"));
}

/** Put the parts together in the order they depend on each other. */
function assemble(): string {
  const settings = {
    drawLimitMs: DRAW_LIMIT_MS,
    zoomSteps: ZOOM_STEPS,
    labels: LABELS,
    secureKeys: SECURE_KEYS,
    icons: { minus: iconMarkup("minus"), plus: iconMarkup("plus"), close: iconMarkup("close") },
  };
  return [
    mermaidBundle,
    ';(function () {\n"use strict";',
    `const SETTINGS = ${JSON.stringify(settings)};`,
    readFileSync(path.join(process.cwd(), "lib", "documents", "page-script.js"), "utf8"),
    "})();",
  ].join("\n");
}

/**
 * The script, assembled once per process in production. In development every request
 * reads it afresh, so an edit to page-script.js shows on the next load.
 */
export function diagramScriptSource(): string {
  if (!isProductionRuntime()) return assemble();
  cached ??= assemble();
  return cached;
}
