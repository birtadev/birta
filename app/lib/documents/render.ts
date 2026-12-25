// A markdown document as a page. The stored file is the source exactly
// as the agent wrote it; this turns it into the one readable page the product shows,
// on every address a version is reachable at, at the moment it is asked for — so a
// draft edited a second ago reads new on the next open, with nothing to rebuild.
//
// What the page is made of is decided here and nowhere else: the owner brings no
// styles, markup written inside the document is drawn without anything that runs or
// restyles the page (markup.ts), a Mermaid block becomes a diagram (diagrams.ts) and the
// metadata block at the top becomes a property table (properties.ts). Nothing
// a document can contain makes it refuse to render — at worst it reads as plain
// paragraphs, with the metadata hidden and markup and diagrams as text.

import type { Element, Root as HastRoot, RootContent as HastContent } from "hast";
import { toHtml } from "hast-util-to-html";
import type { Paragraph, Root as MdastRoot } from "mdast";
import { toHast } from "mdast-util-to-hast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { anchorAllocator } from "./anchor";
import { filledTableCells, tooTangledToParse } from "./complexity";
import { withElementBudget } from "./element-budget";
import { DIAGRAM_ATTRIBUTE, diagramHandler } from "./diagrams";
import { drawMarkup, safeUrl } from "./markup";
import { BLOCK_ATTRIBUTE, BLOCK_TAGS, DOC_ATTRIBUTE } from "./marks";
import { diagramScriptTag } from "./page-script-tag";
import { PAGE_STYLE } from "./page-style";
import { RICH_STYLE } from "./page-style-rich";
import { metadataRange, propertyTable } from "./properties";

export { BLOCK_ATTRIBUTE, DOC_ATTRIBUTE } from "./marks";
const HEADING_TAGS: ReadonlySet<string> = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

// The largest document parsed as markdown. A page is drawn on the first open of every
// written text, and the parser's cost grows faster than the file (about half a second at this size), so a
// larger file reads as plain paragraphs rather than holding the server up.
export const MAX_PARSED_BYTES = 128 * 1024;

/** One document, parsed: the text its offsets refer to, the page body and its title. */
export interface DocumentTree {
  // The decoded file, exactly as stored — block positions are offsets into this.
  source: string;
  // The document's body, with block marks and heading anchors in place.
  body: HastRoot;
  // The body as printed onto the page — from this very tree, so a block address picked
  // on the page resolves against what the page shows.
  html: string;
  title: string;
}

/**
 * The metadata block at the very top of a file — a line of three hyphens, anything,
 * and another such line — blanked to spaces of the same length. Blanked rather than
 * cut, so every offset after it still points at the same character of the stored file;
 * a block that is never closed hides nothing.
 */
function blankMetadata(source: string): string {
  const range = metadataRange(source);
  if (range === null) return source;
  return source.slice(0, range.end).replace(/[^\r\n]/g, " ") + source.slice(range.end);
}

/**
 * Plain paragraphs split on blank lines, each with its position in the source — the
 * page every text can be, used when a file is too large to parse on every request or
 * the parser gives up. One pass over the lines: whatever the file holds, the cost stays
 * proportional to its size.
 */
function plainParagraphs(source: string): MdastRoot {
  const children: Paragraph[] = [];
  let start = -1;
  let end = -1;
  /** Close the paragraph being collected, if any. */
  const flush = (): void => {
    if (start < 0) return;
    children.push({
      type: "paragraph",
      children: [{ type: "text", value: source.slice(start, end) }],
      position: { start: { line: 1, column: 1, offset: start }, end: { line: 1, column: 1, offset: end } },
    });
    start = -1;
  };
  let lineStart = 0;
  while (lineStart <= source.length) {
    const newline = source.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? source.length : newline;
    if (/\S/.test(source.slice(lineStart, lineEnd))) {
      if (start < 0) start = lineStart;
      end = lineEnd;
    } else {
      flush();
    }
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  flush();
  return { type: "root", children };
}

/**
 * The text of the first `#` heading line, for the title of a page drawn as plain
 * paragraphs: the tab still names the document the way its author headed it.
 */
function firstHeadingLine(source: string): string | null {
  let lineStart = 0;
  while (lineStart < source.length) {
    const newline = source.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? source.length : newline;
    const line = source.slice(lineStart, lineEnd);
    const opener = /^ {0,3}#{1,6}(?:[ \t]|$)/.exec(line);
    if (opener !== null) {
      // Trailing closing hashes are dropped by hand: a pattern for them backtracks on
      // long runs of spaces.
      let text = line.slice(opener[0].length).trimEnd();
      let cut = text.length;
      while (cut > 0 && text[cut - 1] === "#") cut -= 1;
      if (cut === 0) text = "";
      else if (cut < text.length && (text[cut - 1] === " " || text[cut - 1] === "\t")) text = text.slice(0, cut);
      text = text.trim();
      if (text !== "") return text;
    }
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  return null;
}

/** Markdown parsed with the usual extensions (tables, task lists, strikethrough, autolinks). */
function parse(source: string): MdastRoot {
  const processor = unified().use(remarkParse).use(remarkGfm);
  const tree = processor.runSync(processor.parse(source));
  if (!isMdastRoot(tree)) throw new Error("Markdown parser returned no document");
  return tree;
}

/** Narrow the parser's generic node to the document root it always returns. */
function isMdastRoot(node: { type: string }): node is MdastRoot {
  return node.type === "root" && "children" in node;
}

/** The flat text of a rendered element, the way a reader sees it. */
export function textOf(node: HastContent | HastRoot): string {
  if (node.type === "text") return node.value;
  if ("children" in node) return node.children.map((child) => textOf(child)).join("");
  return "";
}

/**
 * Whether a list item is nothing but one paragraph — a one-line item of a loose list.
 * Such an item is itself the block, not the paragraph the renderer wraps
 * its text in.
 */
function isSoleParagraphItem(el: Element): boolean {
  if (el.tagName !== "li") return false;
  const content = el.children.filter((child) => child.type !== "text" || child.value.trim() !== "");
  const [only] = content;
  return content.length === 1 && only?.type === "element" && only.tagName === "p";
}

/** Mark blocks, anchor headings and drop unsafe addresses, in document order. */
function decorate(root: HastRoot): string | null {
  const anchor = anchorAllocator();
  let firstHeading: string | null = null;
  const visit = (node: HastRoot | HastContent, parent: HastRoot | HastContent): void => {
    if (node.type === "element") {
      const el: Element = node;
      // A mark set before the markup was parsed comes back under its property name.
      if ("dataBirtaBlock" in el.properties) {
        delete el.properties.dataBirtaBlock;
        el.properties[BLOCK_ATTRIBUTE] = "";
      }
      const wrapped = el.tagName === "p" && parent.type === "element" && isSoleParagraphItem(parent);
      if (BLOCK_TAGS.has(el.tagName) && el.position?.start.offset !== undefined && !wrapped) {
        el.properties[BLOCK_ATTRIBUTE] = "";
      }
      // Headings the document wrote, not the ones the renderer adds (the footnotes'
      // own title carries no position and keeps the id it was given).
      if (HEADING_TAGS.has(el.tagName) && el.position !== undefined) {
        const text = textOf(el).trim();
        firstHeading ??= text;
        // Markdown gives a heading no id; one that has it was written as markup, and the
        // name its author chose is the one the author's own links point at.
        const given = el.properties.id;
        const id = typeof given === "string" && given !== "" ? given : anchor(text);
        if (id === "") delete el.properties.id;
        else el.properties.id = id;
      }
      if (el.tagName === "a" && !safeUrl(el.properties.href)) delete el.properties.href;
      if (el.tagName === "img" && !safeUrl(el.properties.src)) delete el.properties.src;
    }
    if ("children" in node) for (const child of node.children) visit(child, node);
  };
  visit(root, root);
  return firstHeading;
}

/** The file's name without folders or its extension — the title of a page with no heading. */
function nameOf(path: string): string {
  const base = path.split("/").pop() ?? path;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/**
 * The page body drawn from parsed markdown: the property table on top, the author's
 * markup drawn, marked, anchored, and its first heading. `source` is the stored file and
 * `text` the same with its metadata blanked, so positions point into both alike.
 */
function parsedBody(source: string, text: string): { body: HastRoot; heading: string | null } {
  const hast = toHast(parse(text), { allowDangerousHtml: true, handlers: { code: diagramHandler(text) } });
  const drawn = drawMarkup(hast.type === "root" ? hast : { type: "root", children: [hast] }, text);
  const range = metadataRange(source);
  const table = range === null ? null : propertyTable(source, range);
  const body: HastRoot = { type: "root", children: table === null ? drawn.children : [table, ...drawn.children] };
  return { body, heading: decorate(body) };
}

/** The page body as plain paragraphs, titled by the first heading line. */
function plainBody(text: string): { body: HastRoot; heading: string | null } {
  const hast = toHast(plainParagraphs(text));
  const body: HastRoot = hast.type === "root" ? hast : { type: "root", children: [hast] };
  decorate(body);
  return { body, heading: firstHeadingLine(text) };
}

/** Print a body, or null when the tree is too deep to print. */
function printed(body: HastRoot): string | null {
  try {
    return toHtml(body);
  } catch {
    return null;
  }
}

// Elements a document may make the parser create. Honest markup needs two or three
// characters for each, so half its length is not reached — except by a table whose rows
// leave cells out, which are filled in; those are added. The ceiling keeps the largest
// document within what one request should cost: a full-size list of three-character
// items still fits under it, one of single characters reads as plain text.
const MAX_ELEMENTS = 40_000;

/** How many elements the parser may create for this text. */
function elementBudget(text: string): number {
  return Math.min(MAX_ELEMENTS, 2000 + Math.floor(text.length / 2) + filledTableCells(text));
}

/** Parse one stored document into the tree its page is drawn from. */
export function documentTree(bytes: Uint8Array, path: string): DocumentTree {
  const source = new TextDecoder("utf-8").decode(bytes);
  const text = blankMetadata(source);
  let drawn: { body: HastRoot; heading: string | null; html: string } | null = null;
  if (bytes.byteLength <= MAX_PARSED_BYTES && !tooTangledToParse(text)) {
    // Any failure on the way to a page — the parser, or a tree too deep to walk or
    // print — falls back to plain paragraphs: a document never fails to read.
    try {
      const parsed = withElementBudget(elementBudget(text), () => parsedBody(source, text));
      const html = printed(parsed.body);
      drawn = html === null ? null : { ...parsed, html };
    } catch {
      drawn = null;
    }
  }
  if (drawn === null) {
    const plain = plainBody(text);
    drawn = { ...plain, html: toHtml(plain.body) };
  }
  const { body, heading, html } = drawn;
  return { source, body, html, title: heading !== null && heading !== "" ? heading : nameOf(path) };
}

/** Escape text for an HTML text node. */
function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Escape text for a double-quoted HTML attribute. */
function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

/** The attribute naming the page address a document's remarks are filed under. */
export const PAGE_ATTRIBUTE = "data-birta-page";

// Drawn pages, by the stored object they were drawn from. Anyone may open a page as
// often as they like; the object changes only when its author writes it, so a page is
// drawn once per write rather than once per visit — and a page already drawn costs a
// storage lookup, not a read of the whole file.
const DRAWN_LIMIT_CHARS = 32 * 1024 * 1024;
const drawn = new Map<string, { title: string; html: string }>();
let drawnChars = 0;

/**
 * One stored document as the cache knows it: `identity` changes whenever its content
 * does (the storage key with the object's entity tag), and `read` fetches the bytes.
 */
export interface StoredDocument {
  identity: string;
  path: string;
  read: () => Promise<Uint8Array>;
}

/** The title and printed body of a document, drawn once per stored object. */
async function drawnDocument(stored: StoredDocument): Promise<{ title: string; html: string }> {
  const key = `${stored.identity}:${stored.path}`;
  const kept = drawn.get(key);
  if (kept !== undefined) {
    // Most recently used goes last; the oldest is dropped first.
    drawn.delete(key);
    drawn.set(key, kept);
    return kept;
  }
  const { title, html } = documentTree(await stored.read(), stored.path);
  const entry = { title, html };
  // A page larger than the whole store would push everything else out and stay.
  if (title.length + html.length > DRAWN_LIMIT_CHARS) return entry;
  drawn.set(key, entry);
  drawnChars += title.length + html.length;
  for (const [oldest, value] of drawn) {
    if (drawnChars <= DRAWN_LIMIT_CHARS || oldest === key) break;
    drawn.delete(oldest);
    drawnChars -= value.title.length + value.html.length;
  }
  return entry;
}

/** The page around a drawn document; `page` as for {@link renderStoredDocument}. */
function pageAround(title: string, html: string, page: string | undefined): string {
  const pageMark = page === undefined ? "" : ` ${PAGE_ATTRIBUTE}="${escapeAttribute(page)}"`;
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${escapeText(title)}</title><style>${PAGE_STYLE}\n${RICH_STYLE}</style>` +
    // Only a page with a diagram still to draw loads the script that draws one: one
    // already marked as failed (too long) needs nothing from it.
    (html.includes(`${DIAGRAM_ATTRIBUTE}=""`) ? diagramScriptTag() : "") +
    `</head>` +
    `<body><main><article ${DOC_ATTRIBUTE}${pageMark}>${html}</article></main></body></html>`
  );
}

/** Whether a picture's address is absolute, so it does not depend on files next to the document. */
function absoluteUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Pictures that point at a file next to the document give way to their caption, or to
 * nothing when they have none: a document opened on its own has no files
 * beside it, and a broken picture says less than its words.
 */
function detachImages(root: HastRoot): void {
  const visit = (node: HastRoot | Element): void => {
    node.children = node.children.flatMap((child): HastContent[] => {
      if (child.type !== "element") return [child];
      if (child.tagName === "img" && !absoluteUrl(child.properties.src)) {
        const alt = typeof child.properties.alt === "string" ? child.properties.alt : "";
        return alt === "" ? [] : [{ type: "text", value: alt }];
      }
      visit(child);
      return [child];
    });
  };
  visit(root);
}

/**
 * The page for one document opened on its own, with nothing next to it:
 * the document page exactly, except that pictures from neighbouring files give way to
 * their captions. Drawn in the visitor's browser by the markdown view page.
 */
export function renderDetachedDocumentPage(bytes: Uint8Array, path: string): string {
  const { title, body } = documentTree(bytes, path);
  detachImages(body);
  return pageAround(title, printed(body) ?? "", undefined);
}

/** The whole page for document bytes, drawn afresh — for callers that hold no stored object. */
export function renderDocumentPage(bytes: Uint8Array, path: string, page?: string): string {
  const { title, html } = documentTree(bytes, path);
  return pageAround(title, html, page);
}

/**
 * The whole page for one stored document, kept once drawn. `page`, when given, is the
 * address its remarks are filed under when that differs from the one in the address
 * bar (a folder's start document opened at ".../index.md").
 */
export async function renderStoredDocument(stored: StoredDocument, page?: string): Promise<string> {
  const { title, html } = await drawnDocument(stored);
  return pageAround(title, html, page);
}
