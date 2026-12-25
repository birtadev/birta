// Markup an author left broken: tags left open are closed where a
// browser would let them run on too far, and every piece of the author's markup keeps
// its place in the file, so the source an agent gets for a block stays the author's.

import type { ElementContent, Root, RootContent } from "hast";
import type { Raw } from "mdast-util-to-hast";

// Elements that hold one run of text: markup opened inside one ends with it.
const LINE_HOLDERS: ReadonlySet<string> = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "td", "th",
]);
// Tags that never take a closing tag, so are never left open.
const VOID_TAGS: ReadonlySet<string> = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);
// Block elements that end a line of text where they start: a nested list closes its item's line.
const LINE_ENDERS: ReadonlySet<string> = new Set([
  "p", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "div", "details",
]);
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;

/**
 * Close, at the end of its line of text, any tag the author opened there and never
 * closed. A browser would carry it on into every following paragraph — a bold that
 * never ends turns the rest of the document bold. Markdown's own inline elements (an
 * emphasis, a link) are lines of their own: a tag left open in one is closed inside it.
 */
export function closeWithinLines(node: Root | RootContent, inLine = false): void {
  if (!("children" in node)) return;
  const line = node.type === "element"
    && (LINE_HOLDERS.has(node.tagName) || (inLine && !LINE_ENDERS.has(node.tagName)));
  for (const child of node.children) closeWithinLines(child, line);
  if (!line) return;
  // The line ends at the first block inside; markup after it is a block's own, not this line's.
  const found = node.children.findIndex((child) => child.type === "element" && LINE_ENDERS.has(child.tagName));
  const end = found < 0 ? node.children.length : found;
  const open: string[] = [];
  for (const child of node.children.slice(0, end)) {
    if (child.type !== "raw") continue;
    for (const [, closing, name] of child.value.matchAll(TAG)) {
      // "<b/>" opens a bold all the same: only void tags close themselves.
      const tag = name.toLowerCase();
      if (VOID_TAGS.has(tag)) continue;
      if (closing === "") {
        open.push(tag);
        continue;
      }
      // Tags opened inside stay open: a browser carries them on past the author's closing tag.
      const at = open.lastIndexOf(tag);
      if (at >= 0) open.splice(at, 1);
    }
  }
  if (open.length === 0) return;
  const closers = open.reverse().map((tag) => ({ type: "raw" as const, value: `</${tag}>` }));
  node.children.splice(end, 0, ...closers);
}

// Tags a browser carries on past the element they were opened in (HTML's formatting elements).
const FORMATTING_TAGS: ReadonlySet<string> = new Set([
  "a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u",
]);
// Elements that hold their own lines, so a line holder inside one is not the outer one's sibling.
const LINE_GROUPS: ReadonlySet<string> = new Set(["ul", "ol", "table", "thead", "tbody", "tfoot", "tr"]);
const CELLS: ReadonlySet<string> = new Set(["td", "th"]);
// Line holders that go on past a nested block: their own text before it is one line.
const ITEM_LINES: ReadonlySet<string> = new Set(["li", "td", "th"]);
// Opening tags that end the line holder they appear in, without its closing tag.
const ENDED_BY: Readonly<Record<string, readonly string[]>> = {
  li: ["li"], p: [...LINE_ENDERS], td: ["td", "th"], th: ["td", "th"],
};

/**
 * The same as {@link closeWithinLines}, for line holders the author wrote in HTML: a
 * formatting tag opened in a list item, a cell or a paragraph closes where that element
 * ends, written or implied, and does not run on into its siblings and the document.
 */
function closeInsideMarkup(value: string): Array<{ at: number; closers: string }> {
  // A first reading finds the tags the author closed: those are never cut short.
  const { closed } = scanMarkup(value, null);
  return scanMarkup(value, closed).inserts;
}

/**
 * Walk the markup's tags, tracking line holders as frames. With `authorClosed` given, a
 * nested block in an item also ends the tags of the item's line the author left open;
 * without it, the walk only learns which opened tags (by position) the author closed.
 */
function scanMarkup(
  value: string,
  authorClosed: ReadonlySet<number> | null,
): { inserts: Array<{ at: number; closers: string }>; closed: Set<number> } {
  // An open tag is "spoken" once text follows it: a tag wrapping only a block is no line's markup.
  const frames: Array<{ tag: string; open: Array<{ tag: string; at: number; spoken: boolean }> }> = [];
  const inserts: Array<{ at: number; closers: string }> = [];
  const closed = new Set<number>();
  /** Close what the top frames opened, down to and including frame `index`. */
  const unwind = (index: number): string => {
    const closers = frames.splice(index).reverse().flatMap((frame) => frame.open.reverse().map((open) => `</${open.tag}>`));
    return closers.join("");
  };
  let read = 0;
  for (const match of value.matchAll(TAG)) {
    const [, closing, name] = match;
    const tag = name.toLowerCase();
    if (value.slice(read, match.index).trim() !== "") for (const open of frames.at(-1)?.open ?? []) open.spoken = true;
    read = match.index + match[0].length;
    let before = "";
    if (closing === "") {
      const ended = endedFrame(frames, tag);
      if (ended >= 0) before = unwind(ended);
      // A nested block ends the item's line of text, as in an item written in markdown;
      // a tag the author closes later, or one wrapping only the block, stays open, and so
      // does every tag around it: closing those would cut the author's tag too.
      const holder = frames.at(-1);
      const inside = (holder?.open.findLastIndex((open) => authorClosed?.has(open.at) ?? true) ?? -1) + 1;
      const first = holder?.open.findIndex((open, index) => index >= inside && open.spoken) ?? -1;
      if (holder !== undefined && first >= 0 && LINE_ENDERS.has(tag) && ITEM_LINES.has(holder.tag)) {
        before += holder.open.splice(first).reverse().map((open) => `</${open.tag}>`).join("");
      }
    }
    if (closing === "" && (LINE_HOLDERS.has(tag) || LINE_GROUPS.has(tag))) {
      frames.push({ tag, open: [] });
    } else if (closing === "/" && (LINE_HOLDERS.has(tag) || LINE_GROUPS.has(tag))) {
      // A cell's closing tag ends either kind of cell, as a browser reads it.
      const same = (frame: { tag: string }): boolean => frame.tag === tag || (CELLS.has(tag) && CELLS.has(frame.tag));
      const at = frames.findLastIndex(same);
      if (at >= 0) before = unwind(at);
    } else if (FORMATTING_TAGS.has(tag) && frames.length > 0) {
      const open = frames[frames.length - 1].open;
      const last = open.findLastIndex((entry) => entry.tag === tag);
      if (closing === "") open.push({ tag, at: match.index, spoken: false });
      else if (last >= 0) {
        // Tags opened inside stay open: a browser carries them on past the author's
        // closing tag, so they still end with the line.
        closed.add(open[last].at);
        open.splice(last, 1);
      }
    }
    if (before !== "") inserts.push({ at: match.index, closers: before });
  }
  return { inserts, closed };
}

/**
 * The frame an opening tag ends without its closing tag: a new item ends the item a
 * paragraph inside it belongs to, too. A list or a table stops the search — its own
 * items are no sibling of the ones around it.
 */
function endedFrame(frames: ReadonlyArray<{ tag: string }>, tag: string): number {
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index].tag;
    if ((ENDED_BY[frame] ?? []).includes(tag)) return index;
    if (LINE_GROUPS.has(frame)) return -1;
  }
  return -1;
}

interface Point {
  line: number;
  column: number;
  offset: number;
}

/**
 * Where each character of a piece of markup stands in the file. Markup inside a quote
 * or a list item reaches the parser without the "> " or the indent each line carries
 * in the file, so counting on from its start drifts by that width on every line.
 */
function placeInFile(node: Raw, source: string): ((index: number) => Point) | null {
  const start = node.position?.start;
  const end = node.position?.end;
  if (start?.offset === undefined || end?.offset === undefined) return null;
  const written = source.slice(start.offset, end.offset).split("\n");
  const lines = node.value.split("\n");
  // Where each written line starts in the file, and where the value's own text starts on it.
  const rows: Array<{ row: number; text: number }> = [];
  let row = start.offset;
  for (let k = 0; k < lines.length; k += 1) {
    const prefix = k === 0 ? 0 : Math.max(0, (written[k] ?? "").length - lines[k].length);
    rows.push({ row, text: row + prefix });
    row += (written[k] ?? lines[k]).length + 1;
  }
  const firstColumn = start.column;
  const firstLine = start.line;
  return (index: number): Point => {
    const before = node.value.slice(0, index).split("\n");
    const k = before.length - 1;
    const offset = rows[k].text + before[k].length;
    const column = k === 0 ? firstColumn + before[k].length : offset - rows[k].row + 1;
    return { line: firstLine + k, column, offset };
  };
}

/**
 * Split a piece of the author's markup into its lines and around the closers it needs.
 * Each part of the author's text keeps its own place in the file, and a closer ends
 * where it is inserted, so the parser's positions — and the source an agent gets for a
 * block — stay the author's.
 */
function withClosers(node: Raw, source: string): Raw[] {
  const place = placeInFile(node, source);
  if (place === null) return [node];
  const inserts = closeInsideMarkup(node.value);
  const cuts = new Set<number>(inserts.map((insert) => insert.at));
  for (let index = node.value.indexOf("\n"); index >= 0; index = node.value.indexOf("\n", index + 1)) cuts.add(index + 1);
  cuts.delete(0);
  cuts.delete(node.value.length);
  const closersAt = new Map(inserts.map((insert) => [insert.at, insert.closers]));
  const parts: Raw[] = [];
  let from = 0;
  for (const at of [...cuts].sort((a, b) => a - b).concat(node.value.length)) {
    const point = place(from);
    parts.push({ type: "raw", value: node.value.slice(from, at), position: { start: point, end: point } });
    const closers = closersAt.get(at);
    if (closers !== undefined) {
      // Counted to end exactly at the insert point: an element the next tag ends implicitly ends there.
      // The parser ignores a point whose column is not positive, so only the offset is exact.
      const here = place(at);
      const point = { line: here.line, column: Math.max(1, here.column - closers.length), offset: here.offset - closers.length };
      parts.push({ type: "raw", value: closers, position: { start: point, end: here } });
    }
    from = at;
  }
  return parts;
}

/** Apply {@link withClosers} to every piece of the author's markup. */
export function closeInsideAllMarkup(node: Root | RootContent, source: string): void {
  if (node.type !== "root" && node.type !== "element") return;
  for (const child of node.children) closeInsideAllMarkup(child, source);
  if (node.type === "root") node.children = node.children.flatMap((child): RootContent[] => (child.type === "raw" ? withClosers(child, source) : [child]));
  else node.children = node.children.flatMap((child): ElementContent[] => (child.type === "raw" ? withClosers(child, source) : [child]));
}

/**
 * Show a comment the author never closed as the text it is: parsed as markup it would
 * swallow everything after it to the end of the document.
 */
export function showUnclosedComments(node: Root | RootContent): void {
  if (!("children" in node)) return;
  node.children = node.children.map((child) => {
    if (child.type !== "raw" || !child.value.trimStart().startsWith("<!--") || child.value.includes("-->")) {
      showUnclosedComments(child);
      return child;
    }
    const text = { type: "text" as const, value: child.value, position: child.position };
    if (node.type === "element") return text;
    return { type: "element" as const, tagName: "p", properties: {}, children: [text], position: child.position };
  });
}
