// The review widget as it is served. It is a plain browser script, not a
// module of the app: it runs inside a published page, so it is authored as its own
// files and read from disk rather than bundled.
//
// The sources, assembled here in one closure: the stylesheet (editable as CSS), the
// element addressing (its own file because it is what a pin's survival depends on,
// and it is tested on its own), the panels, the messages in them, the Birta menu and
// its access window, the
// thread hint beside a pin, the element change and the tabs that make one,
// what differs on a document page, the widget that drives them, the closing rules with the
// keyboard that asks for them, a draft's live update with the way it applies a change, and
// the boot that starts it. Nothing leaks to the page's global scope.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { MARK_BY_HANDLE } from "@/lib/brand/agent-marks";
import { MARK_MASS, markHairHeight, markSlotPath } from "@/lib/brand/mark";
import { isProductionRuntime } from "@/lib/config";
import { injectBeforeBody } from "@/lib/html-inject";

import { REVIEW_PREFIX } from "./access";
import { STYLE_NAMES, STYLE_PRESETS } from "./change";
import { GUEST_HANDOFF_PARAM } from "./gate";

// Written by the list of all threads, read on the page it opens.
export const THREAD_HASH = "_rt=";

// The standalone server chdir's to its own directory, so the sources sit next to it
// exactly as they do in the repo (see outputFileTracingIncludes in next.config.ts).
const WIDGET_DIR = path.join(process.cwd(), "lib", "review");

let cached: string | undefined;

/**
 * Assemble the widget once per process. Only in production: nothing rebuilds a file
 * read with readFileSync, so caching it in development would make every edit to the
 * widget look like it had no effect until a full restart.
 */
export function reviewWidgetSource(): string {
  if (!isProductionRuntime()) return assemble();
  cached ??= assemble();
  return cached;
}

/** Read one of the widget's own sources. */
function read(name: string): string {
  return readFileSync(path.join(WIDGET_DIR, name), "utf8");
}

/** The values of each list field of the Style tab, without their words. */
function presetValues(): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(STYLE_PRESETS).map(([name, presets]) => [name, (presets ?? []).map((preset) => preset.value)]),
  );
}

/** Wrap the parts in one closure, in the order they depend on each other. */
function assemble(): string {
  return [
    ';(function () {\n"use strict";',
    `const STYLE = ${JSON.stringify(read("widget.css") + read("widget-edit.css") + read("widget-menu.css"))};`,
    `const REVIEW_PREFIX = ${JSON.stringify(REVIEW_PREFIX)};`,
    // Handed in rather than written into boot.js: the server puts this mark on the
    // address and the widget takes it off again, and the two must never disagree.
    `const HANDOFF_PARAM = ${JSON.stringify(GUEST_HANDOFF_PARAM)};`,
    // The address fragment that opens a thread on arrival from another page.
    `const THREAD_HASH = ${JSON.stringify(THREAD_HASH)};`,
    // The tag around the page's digest, split where the digest goes: live update reads
    // the digest out of exactly this in a fetched page.
    // On an instance of one address the tag also names the root the page sits under; the
    // widget picks the form that matches its own tag.
    `const WIDGET_TAG_PLAIN = ${JSON.stringify(widgetTag("", "\u0000").split("\u0000"))};`,
    `const WIDGET_TAG_ROOTED = ${JSON.stringify(widgetTag("\u0001", "\u0000"))};`,
    // Birta's mark for the menu, from the one geometry the panel and the badge draw
    // (lib/brand/mark.ts), so the brand has no hand-copied second shape.
    `const LOGO_MARK = ${JSON.stringify({ mass: MARK_MASS + markSlotPath(true), hair: markHairHeight(true) })};`,
    // The agents' own marks for the avatars of the "@" list, by short name, from the table
    // the connect screens draw from (lib/brand/agent-marks.ts).
    `const AGENT_MARKS = ${JSON.stringify(MARK_BY_HANDLE)};`,
    // The style properties and list values a change may name, from the
    // one list the server checks a change against.
    `const STYLE_NAMES = ${JSON.stringify(STYLE_NAMES)};`,
    `const STYLE_PRESET_VALUES = ${JSON.stringify(presetValues())};`,
    read("selector.js"),
    read("panels.js"),
    read("mention.js"),
    read("messages.js"),
    read("menu.js"),
    read("access-window.js"),
    read("access-controls.js"),
    read("peek.js"),
    read("change.js"),
    read("edit-text.js"),
    read("edit-style.js"),
    read("tabs.js"),
    read("doc-page.js"),
    read("host.js"),
    read("widget.js"),
    read("closing.js"),
    read("live.js"),
    read("live-apply.js"),
    // Last, and the order above is not a preference either. Function declarations
    // hoist, so the fragments may call each other freely — but `const`/`let` at the
    // top level of a fragment do not: widget.js and closing.js both open with some,
    // and reading one before its line has run is a ReferenceError on the first
    // keystroke, in the assembled script only. boot.js goes last on top of that,
    // because its top-level statement is the one that starts the widget.
    read("boot.js"),
    "})();",
  ].join("\n");
}

/**
 * Put the widget on a version's page, just before the closing body tag (the splice
 * itself, and its known CSP limit, live in lib/html-inject.ts — the live site's mark
 * is put on a page the same way).
 */
export function injectReviewWidget(page: Uint8Array, root = ""): Uint8Array<ArrayBuffer> {
  // The value lands inside an attribute, so it must not be able to leave one. The root
  // is derived (a site's label and its viewer key), so it is checked here.
  if (/[^A-Za-z0-9._~/-]/.test(root)) {
    throw new Error(`Widget root must be a bare URL path: ${root}`);
  }
  return injectBeforeBody(page, widgetTag(root, pageDigest(page)));
}

/**
 * The tag the widget is put on a page with. It carries a digest of the page as stored,
 * so live update can tell whether the page changed since it was opened
 * without the server remembering anything: the widget reads the digest off this very
 * tag in a freshly fetched copy, so bytes a proxy adds on the way never count.
 */
export function widgetTag(root: string, digest: string): string {
  // A site on its own host has no root, and its tag is exactly what it always was.
  const rooted = root === "" ? "" : ` data-birta-root="${root}"`;
  return `<script src="${root}/${REVIEW_PREFIX}/widget.js" data-birta-page="${digest}"${rooted} defer></script>`;
}

/** SHA-256 of the page as stored, in the alphabet that is safe inside an attribute. */
function pageDigest(page: Uint8Array): string {
  return createHash("sha256").update(page).digest("base64url");
}
