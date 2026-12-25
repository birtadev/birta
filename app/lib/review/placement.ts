// Where a thread's element is on a version's files — the
// pure half: no storage, no database, only markup in and a place out.
// lib/review/relocate.ts reads the files and writes what this decides; following a
// pin along an edit is lib/review/anchor.ts, and this search is what is left when an
// edit cannot say.
//
// The widget addresses an element by a selector and titles it with a label, both
// computed in the reviewer's browser (lib/review/selector.js). This reproduces the
// two on the server over the static markup, parsed the way a browser parses it, so a
// thread can be looked for on a draft whose files have changed since it was written.
//
// "The same element" is a judgement, not a fact. The
// order below prefers keeping a thread where it is: a heading whose text was fixed
// in answer to the remark keeps its thread, which is the whole point of a review
// round. Where the static markup cannot say anything — a script draws the page — the
// element is taken as where it was rather than declared lost.

import { load, type CheerioAPI } from "cheerio";
import { isTag, type AnyNode, type Element } from "domhandler";

import { DOC_SELECTOR_ROOT, type DocumentBlock } from "@/lib/documents/blocks";
import { markdownEntryFor } from "@/lib/documents/paths";

// Mirrors lib/review/selector.js: what the widget stores has to be what this reads.
const SHADOW_STEP = " >>> ";
const LABEL_CHARS = 60;
const LABEL_ATTRS = ["alt", "aria-label", "placeholder", "title", "value"];
// Below this much readable text, a page carrying scripts is taken to be drawn by
// them: its static markup is a shell and cannot tell a removed element from one a
// script has not drawn yet.
const SHELL_TEXT_CHARS = 40;

/** An element of a version: its page, how it is found there, and what it is called. */
export interface ElementPlace {
  page: string;
  selector: string;
  label: string;
}

/** One parsed page. */
export interface PageDoc {
  $: CheerioAPI;
}

/** The HTML pages of one version, by served path ("index.html", "about/index.html"). */
export type SiteDocs = Map<string, PageDoc>;

/** The blocks of one version's markdown documents, by stored path ("notes/plan.md"). */
export type SiteDocuments = Map<string, DocumentBlock[]>;

/** What a search knows besides the sought place itself. */
export interface SearchOptions {
  // False skips the position steps, for an element known to be gone from there.
  inPlace?: boolean;
  // The version's markdown documents; without them a document block is taken as found.
  documents?: SiteDocuments;
  // The block's text in the source when the thread was opened on a document page.
  block?: string | null;
}

// Below this many characters a piece of source is too common to say two blocks are one.
const CONTAINED_MIN_CHARS = 16;

/** Whether a served path is a page the widget can run on. */
export function isPagePath(path: string): boolean {
  return /\.html?$/i.test(path);
}

/** Parse one page. */
export function parsePage(html: string): PageDoc {
  return { $: load(html) };
}

/**
 * The served file a page key names: the key is pathname + search as the browser
 * showed it (lib/review/gate.ts safeVersionPath), and a directory is its index page —
 * the same rewrite the edge makes on the way in.
 */
export function fileOfPage(page: string): string {
  const path = page.split(/[?#]/, 1)[0] ?? "/";
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch (_error: unknown) {
    // A malformed escape names no file we could have stored; keep the raw spelling.
  }
  const withIndex = decoded.endsWith("/") ? `${decoded}index.html` : decoded;
  return withIndex.replace(/^\/+/, "");
}

/** The page key a served file is reviewed at — the inverse of fileOfPage. */
export function pageOfFile(file: string): string {
  const trimmed = file.replace(/(^|\/)index\.html$/i, "$1");
  return `/${trimmed}`;
}

/** Escape an identifier the way CSS.escape does, so the selector reads back in a browser. */
function cssEscape(value: string): string {
  let out = "";
  const chars = Array.from(value);
  chars.forEach((ch, i) => {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0) out += "\uFFFD";
    else if ((code >= 0x1 && code <= 0x1f) || code === 0x7f) out += `\\${code.toString(16)} `;
    else if (i === 0 && code >= 0x30 && code <= 0x39) out += `\\${code.toString(16)} `;
    else if (i === 1 && code >= 0x30 && code <= 0x39 && chars[0] === "-") {
      out += `\\${code.toString(16)} `;
    } else if (i === 0 && ch === "-" && chars.length === 1) out += "\\-";
    else if (code >= 0x80 || ch === "-" || ch === "_" || /[0-9A-Za-z]/.test(ch)) out += ch;
    else out += `\\${ch}`;
  });
  return out;
}

/** The element children of a node, in document order. */
function elementChildren(node: AnyNode | null): Element[] {
  if (!node || !("children" in node)) return [];
  return node.children.filter(isTag);
}

/** Whether a selector picks out exactly one element of the page. */
function isUnique(doc: PageDoc, selector: string): boolean {
  try {
    return doc.$(selector).length === 1;
  } catch (_error: unknown) {
    return false;
  }
}

/** The selector the widget would have stored for this element (selector.js pathIn). */
export function selectorOf(doc: PageDoc, el: Element): string {
  const id = el.attribs.id;
  if (id && isUnique(doc, `#${cssEscape(id)}`)) return `#${cssEscape(id)}`;
  const testId = el.attribs["data-testid"];
  if (testId) {
    const attr = `[data-testid="${testId.replace(/["\\]/g, "\\$&")}"]`;
    if (isUnique(doc, attr)) return attr;
  }
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur) {
    const tag = cur.tagName.toLowerCase();
    const siblings = elementChildren(cur.parent);
    const twins = siblings.filter((c) => c.tagName === cur?.tagName);
    parts.unshift(twins.length > 1 ? `${tag}:nth-of-type(${twins.indexOf(cur) + 1})` : tag);
    const parent: AnyNode | null = cur.parent;
    cur = parent && isTag(parent) ? parent : null;
  }
  return parts.join(" > ");
}

/** Collapse whitespace and cut to length the way the widget does (selector.js clip). */
function clip(value: string, max: number): string {
  const text = value.slice(0, max * 8).replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${Array.from(text).slice(0, max).join("")}…`;
}

/**
 * The label the widget would have titled this element with (selector.js labelOf). A
 * document page's blocks, which the widget titles its own way (doc-page.js labelText),
 * never come here: they are looked for by their source.
 */
export function labelOf(doc: PageDoc, el: Element): string {
  const tag = el.tagName.toLowerCase();
  const text = clip(doc.$(el).text(), LABEL_CHARS);
  if (text) return `${tag} · «${text}»`;
  for (const name of LABEL_ATTRS) {
    const value = el.attribs[name];
    if (value) return `${tag} · «${clip(value, LABEL_CHARS)}»`;
  }
  return tag;
}

/** The tag a label names — the part before its separator. */
function tagOfLabel(label: string): string {
  return label.split(" · ", 1)[0]?.toLowerCase() ?? "";
}

/** The element a stored selector points at on a page, or null. */
function resolve(doc: PageDoc | undefined, selector: string): Element | null {
  if (!doc) return null;
  try {
    const hit = doc.$(selector).get(0);
    return hit && isTag(hit) ? hit : null;
  } catch (_error: unknown) {
    return null;
  }
}

/** The first element of a page titled exactly this, or null. */
function byLabel(doc: PageDoc | undefined, label: string): Element | null {
  if (!doc) return null;
  const tag = tagOfLabel(label);
  if (tag === "" || !/^[a-z][a-z0-9-]*$/.test(tag)) return null;
  for (const el of doc.$(tag).toArray()) {
    if (isTag(el) && labelOf(doc, el) === label) return el;
  }
  return null;
}

/**
 * Whether a page is drawn by its scripts: next to no readable text in the markup, and
 * at least one script to put it there. Such a page cannot say an element is gone.
 */
export function isShell(doc: PageDoc): boolean {
  const { $ } = doc;
  if ($("script").length === 0) return false;
  const body = $("body").clone();
  body.find("script, style, noscript, template").remove();
  return body.text().replace(/\s+/g, "").length < SHELL_TEXT_CHARS;
}

/** The place of this element of this file. */
function placeAt(doc: PageDoc, file: string, el: Element, samePage: string | null): ElementPlace {
  return { page: samePage ?? pageOfFile(file), selector: selectorOf(doc, el), label: labelOf(doc, el) };
}

/** Look for the label on every page but one, in a stable order. */
function elsewhere(site: SiteDocs, label: string, skip: string): ElementPlace | null {
  const files = [...site.keys()].filter((f) => f !== skip).sort((a, b) => a.localeCompare(b));
  for (const file of files) {
    const doc = site.get(file);
    const el = byLabel(doc, label);
    if (doc && el) return placeAt(doc, file, el, null);
  }
  return null;
}

/**
 * Look for the element a thread is after on a version's pages: on its
 * own page first — where it was, by what it was called, or rewritten in place — then on
 * the others by what it was called. Null when it is on none of them.
 *
 * What the static markup cannot judge is taken as found where it was: an element
 * reached through a shadow root, a page its scripts draw, or a block of a markdown
 * document (drawn from its source when served) has no markup here to be
 * missing from, and the widget finds it in the browser by the same selector.
 * `inPlace: false` skips the position steps, for an element known to be gone from there.
 */
export function search(sought: ElementPlace, site: SiteDocs, options: SearchOptions = {}): ElementPlace | null {
  const inPlace = options.inPlace ?? true;
  if (sought.selector.startsWith(`${DOC_SELECTOR_ROOT} > `)) return searchDocument(sought, options, inPlace);
  const file = fileOfPage(sought.page);
  const now = site.get(file);
  if (now && (sought.selector.includes(SHADOW_STEP) || isShell(now))) return sought;
  const at = inPlace ? resolve(now, sought.selector) : null;
  // Where it was, as it was.
  if (now && at && labelOf(now, at) === sought.label) return { ...sought };
  // Moved within the page: same text somewhere else on it.
  const moved = byLabel(now, sought.label);
  if (now && moved) return placeAt(now, file, moved, sought.page);
  // Rewritten in place: same position, same kind of element, new text or look.
  if (now && at && at.tagName.toLowerCase() === tagOfLabel(sought.label)) {
    return placeAt(now, file, at, sought.page);
  }
  // Moved to another page.
  return elsewhere(site, sought.label, file);
}

/** The tag a document block address ends on. */
function lastTag(selector: string): string {
  return /([a-z][a-z0-9]*):nth-of-type\(\d+\)$/.exec(selector)?.[1] ?? "";
}

/** Whether one piece of source holds the other, when the smaller one is telling enough. */
function contains(outer: string, inner: string): boolean {
  const piece = inner.trim();
  return piece.length >= CONTAINED_MIN_CHARS && outer.includes(piece);
}

// Blocks that hold no other block. Only such a block may be followed into a block whose
// source holds its own or is held by it: a container handing its remark to a block it
// holds would move it off the element that was rewritten.
const LEAF_BLOCK_TAGS: ReadonlySet<string> = new Set(["p", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "img"]);

/** The steps of an address, outermost first. */
function stepsOf(selector: string): string[] {
  return selector.split(" > ");
}

/**
 * Of blocks sharing one source — the blocks of one insertion all carry the whole
 * insertion — the one whose address ends the most like the sought one: the same place
 * inside the insertion, wherever the insertion now stands.
 */
function likest(candidates: DocumentBlock[], selector: string): DocumentBlock | undefined {
  const sought = stepsOf(selector);
  let best: DocumentBlock | undefined;
  let bestShared = -1;
  for (const candidate of candidates) {
    const steps = stepsOf(candidate.selector);
    let shared = 0;
    while (shared < steps.length && shared < sought.length && steps[steps.length - 1 - shared] === sought[sought.length - 1 - shared]) {
      shared += 1;
    }
    if (shared > bestShared) {
      best = candidate;
      bestShared = shared;
    }
  }
  return best;
}

/**
 * The same block of a markdown document on this version: where it was with the same source, the same source elsewhere in the
 * document, then — for a block that holds no other — a block whose source holds the old
 * one or is held by it (a diagram's code block, now the diagram), and the same kind of
 * block in its place, rewritten; a container is looked for in its place before that.
 * Null when none of these is there. Without the document or the old source there is
 * nothing to compare, and the block is taken as where it was.
 */
function searchDocument(sought: ElementPlace, options: SearchOptions, inPlace: boolean): ElementPlace | null {
  const block = options.block;
  const documents = options.documents;
  if (block === undefined || block === null || documents === undefined) return sought;
  const file = fileOfPage(sought.page);
  const entry = markdownEntryFor(file);
  const blocks = documents.get(file) ?? (entry === null ? undefined : documents.get(entry));
  if (blocks === undefined) return sought;
  const placed = (found: DocumentBlock): ElementPlace => ({ ...sought, selector: found.selector });
  const tag = lastTag(sought.selector);
  const at = inPlace ? blocks.find((b) => b.selector === sought.selector) : undefined;
  if (at && at.source === block) return { ...sought };
  const moved = likest(
    blocks.filter((b) => b.source === block),
    sought.selector,
  );
  if (moved) return placed(moved);
  const rewritten = at !== undefined && at.tag === tag;
  if (rewritten && !LEAF_BLOCK_TAGS.has(tag)) return { ...sought };
  const kin = likest(
    blocks.filter((b) => contains(block, b.source) || contains(b.source, block)),
    sought.selector,
  );
  if (kin && LEAF_BLOCK_TAGS.has(tag)) return placed(kin);
  if (rewritten) return { ...sought };
  return null;
}
