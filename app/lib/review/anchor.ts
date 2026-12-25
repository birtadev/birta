// Carrying a pin along an edit of its page — the way a comment in a
// shared document moves with the text around it. Pure: two texts and the edit between
// them in, where the element went out.
//
// The element is found in the old text by its selector, and what is followed is where
// its start tag begins. An edit before it shifts that point; an edit after it or inside
// it leaves the point alone — so a heading whose words or look were changed keeps its
// thread. An edit that swallows the start tag (the agent rewrote the element whole, as
// replacing a fragment usually does) is judged by position inside the edit: the k-th
// element of that kind the edit took away is the k-th one it put in. An edit that put
// none back removed the element.
//
// Position alone is fooled by an edit that adds an element of the same kind next to
// the pinned one (a new heading written just above it), so two things outrank it: an
// element with an id is the element that still has that id, and a candidate whose
// words differ gives way to an element of the same kind, inside the stretch the old
// element became, that kept its words exactly.

import { load } from "cheerio";
import { diffArrays } from "diff";
import { isTag, type Element } from "domhandler";

import { labelOf, selectorOf, type PageDoc } from "./placement";

/** One replaced stretch of the old text: [start, end) became `text`. */
export interface Hunk {
  start: number;
  end: number;
  text: string;
}

/** Where the element went: found in the new text, gone, or not in the old markup at all. */
export type CarryOutcome =
  | { kind: "moved"; selector: string; label: string }
  | { kind: "removed" }
  // The selector finds nothing in the old static markup — a script draws the element,
  // or the page moved on without the change being seen — so the edit cannot say.
  | { kind: "unknown" };

// Below this share of the old text surviving an edit, the page was rewritten rather
// than edited, and following positions through it would pin whatever now happens to
// stand there ("rewritten almost entirely").
const MIN_KEPT_SHARE = 0.3;
// How long comparing two texts may take before it is given up as a rewrite.
const DIFF_TIMEOUT_MS = 200;

/** Parse a page keeping where each element starts in the text. */
function parseWithOffsets(html: string): PageDoc {
  return { $: load(html, { sourceCodeLocationInfo: true }) };
}

/** Where an element's start tag begins in the text it was parsed from, or null for an implied one. */
function startOf(el: Element): number | null {
  return typeof el.startIndex === "number" ? el.startIndex : null;
}

/** Elements of one kind whose start tag begins inside [from, to), in text order. */
function startingWithin(doc: PageDoc, tag: string, from: number, to: number): Element[] {
  return doc
    .$(tag)
    .toArray()
    .filter((el): el is Element => {
      if (!isTag(el)) return false;
      const at = startOf(el);
      return at !== null && at >= from && at < to;
    });
}

/** The single element a selector resolves to, or null. */
function resolveOne(doc: PageDoc, selector: string): Element | null {
  try {
    const hit = doc.$(selector).get(0);
    return hit && isTag(hit) ? hit : null;
  } catch (_error: unknown) {
    return null;
  }
}

/** The element in the new text, described the way the widget would store it. */
function movedTo(doc: PageDoc, el: Element): CarryOutcome {
  return { kind: "moved", selector: selectorOf(doc, el), label: labelOf(doc, el) };
}

/** The element's words, as compared across an edit. */
function wordsOf(doc: PageDoc, el: Element): string {
  return doc.$(el).text().replace(/\s+/g, " ").trim();
}

/**
 * Where an old offset lands in the new text. For the element's start an insertion
 * right at it lies before the element; for its end, after it. An edit across the
 * offset takes it to the start (or end) of what the edit put in.
 */
function mapOffset(sorted: Hunk[], at: number, edge: "start" | "end"): number {
  let shift = 0;
  for (const hunk of sorted) {
    const before = edge === "start" ? hunk.end <= at : hunk.end < at || (hunk.end === at && hunk.start < at);
    if (before) {
      shift += hunk.text.length - (hunk.end - hunk.start);
      continue;
    }
    if (hunk.start >= at && !(edge === "start" && hunk.start === at)) break;
    return hunk.start + shift + (edge === "end" ? hunk.text.length : 0);
  }
  return at + shift;
}

/** The position-only answer: where the start tag went, or the k-th twin inside the edit that took it. */
function positional(old: PageDoc, now: PageDoc, sorted: Hunk[], el: Element, start: number): Element | null {
  const tag = el.tagName.toLowerCase();
  let shift = 0;
  for (const hunk of sorted) {
    // Wholly before the element (an insertion right at its start included): it moves.
    if (hunk.end <= start) {
      shift += hunk.text.length - (hunk.end - hunk.start);
      continue;
    }
    // Wholly after it — or inside it, past its start: the start does not move.
    if (hunk.start > start) break;
    // The edit took the start tag with it: the k-th element of this kind it took is
    // the k-th of this kind it put back, if it put back that many.
    const k = startingWithin(old, tag, hunk.start, hunk.end).indexOf(el);
    const from = hunk.start + shift;
    const put = startingWithin(now, tag, from, from + hunk.text.length);
    return (k >= 0 ? put[k] : undefined) ?? null;
  }
  return startingWithin(now, tag, start + shift, start + shift + 1)[0] ?? null;
}

/** Follow one element of `before` through `hunks` into `after`. */
export function carry(before: string, after: string, hunks: Hunk[], selector: string): CarryOutcome {
  const old = parseWithOffsets(before);
  const el = resolveOne(old, selector);
  const start = el === null ? null : startOf(el);
  if (el === null || start === null) return { kind: "unknown" };
  const tag = el.tagName.toLowerCase();
  const now = parseWithOffsets(after);

  // An id names the element: it is wherever the id still is, and gone with the id.
  const id = el.attribs.id;
  if (id) {
    const same = now
      .$("[id]")
      .toArray()
      .find((one): one is Element => isTag(one) && one.attribs.id === id && one.tagName.toLowerCase() === tag);
    return same ? movedTo(now, same) : { kind: "removed" };
  }

  const sorted = [...hunks].sort((a, b) => a.start - b.start);
  const candidate = positional(old, now, sorted, el, start);
  const words = wordsOf(old, el);
  if (candidate !== null && wordsOf(now, candidate) === words) return movedTo(now, candidate);

  // What the old element's stretch of text became; an element of its kind in there
  // that kept its words is the one the edit left alone.
  const end = typeof el.endIndex === "number" ? el.endIndex + 1 : start + 1;
  const from = mapOffset(sorted, start, "start");
  const to = Math.max(from + 1, mapOffset(sorted, end, "end"));
  const kept = words === "" ? undefined : startingWithin(now, tag, from, to).find((one) => wordsOf(now, one) === words);
  if (kept) return movedTo(now, kept);
  return candidate ? movedTo(now, candidate) : { kind: "removed" };
}

/** Split markup into tags and the text between them — the units an edit is read in. */
function tokens(html: string): string[] {
  return html.split(/(<[^>]*>)/).filter((part) => part !== "");
}

/**
 * The edit that turns one text into the other, when it is an edit at all: null when
 * too little of the old text survived, or comparing took too long, and the page counts
 * as rewritten. Read in tags and text runs rather than lines, so a page built onto one
 * line is compared as finely as one written by hand.
 */
export function hunksBetween(before: string, after: string): Hunk[] | null {
  if (before === after) return [];
  const changes = diffArrays(tokens(before), tokens(after), { timeout: DIFF_TIMEOUT_MS });
  if (changes === undefined) return null;
  const hunks: Hunk[] = [];
  let at = 0;
  let kept = 0;
  let open: Hunk | null = null;
  for (const change of changes) {
    const text = change.value.join("");
    if (!change.added && !change.removed) {
      if (open) hunks.push(open);
      open = null;
      at += text.length;
      kept += text.length;
      continue;
    }
    open ??= { start: at, end: at, text: "" };
    if (change.removed) {
      at += text.length;
      open.end = at;
    } else {
      open.text += text;
    }
  }
  if (open) hunks.push(open);
  if (before.length > 0 && kept / before.length < MIN_KEPT_SHARE) return null;
  return hunks;
}
