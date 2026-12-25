// Markup an author wrote into a markdown document: drawn in place,
// with everything that would run, frame another page or restyle ours taken out first.
//
// The parser hands written markup over as raw strings; they are parsed into the tree
// the way a browser parses them — an insertion runs from its opening tag to the matching
// closing one, blank lines and markdown in between included, as on GitHub. What came
// from the author's markup and what came from markdown look alike afterwards, so every
// element markdown produced is tagged first with a mark nobody can write: a name made
// up fresh for each drawing.

import type { Element, ElementContent, Root, RootContent } from "hast";
import { raw } from "hast-util-raw";
import { VFile } from "vfile";

import { closeInsideAllMarkup, closeWithinLines, showUnclosedComments } from "./closing";
import { BLOCK_ATTRIBUTE, BLOCK_TAGS } from "./marks";

// What the author may write, by tag, with the attributes each keeps.
// Attributes in GLOBAL_ATTRIBUTES are kept on every one of them.
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  // Text markup.
  em: [], i: [], strong: [], b: [], u: [], ins: [], s: [], del: [], strike: [],
  sup: [], sub: [], kbd: [], abbr: [], mark: [], br: [], hr: [], small: [], q: [],
  cite: [], var: [], samp: [], dfn: [], code: [], bdi: [], bdo: [], wbr: [],
  time: ["dateTime"],
  // Text structure, groups and wrappers with no meaning of their own.
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], p: [], blockquote: [], pre: [],
  ul: [], ol: ["start", "type", "reversed"], li: ["value"], dl: [], dt: [], dd: [],
  div: [], span: [], section: [], article: [], aside: [], header: [], footer: [],
  center: [],
  // The collapsible block.
  details: ["open"], summary: [],
  // Tables, merged cells and alignment included.
  table: [], caption: [], colgroup: ["span"], col: ["span"], thead: [], tbody: [],
  tfoot: [], tr: [], th: ["colSpan", "rowSpan", "align", "vAlign"],
  td: ["colSpan", "rowSpan", "align", "vAlign"],
  // Pictures and links.
  img: ["src", "alt", "width", "height"], figure: [], figcaption: [],
  a: ["href", "target", "name"],
};
const GLOBAL_ATTRIBUTES: readonly string[] = ["style", "title", "id", "lang", "dir", "align"];

// Markup that stands inside a line of text: it never makes a block of its own.
const INLINE_TAGS: ReadonlySet<string> = new Set([
  "a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "del", "dfn", "em", "i", "ins",
  "kbd", "mark", "q", "s", "samp", "small", "span", "strike", "strong", "sub", "sup",
  "time", "u", "var", "wbr",
]);

// Taken out whole, with everything inside: what runs, frames another
// page, restyles ours, takes input, or belongs to the page's head.
const REMOVED: ReadonlySet<string> = new Set([
  "script", "iframe", "frame", "frameset", "object", "embed", "applet", "portal",
  "style", "link", "form", "input", "button", "select", "textarea", "option",
  "optgroup", "datalist", "output", "meta", "head", "title", "base", "template",
  "noscript", "dialog",
]);

// A link or picture may point only at the version's own files or at an ordinary web
// address. Anything else (a script scheme above all) loses the attribute: the page is
// ours to show, and a document is text, not a program.
const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:", "tel:"]);

// Style properties that take content out of its place in the document:
// pinned to the screen, positioned freely, stacked, shifted. Without them nothing a
// document holds can cover the review bubble or the branding.
const KEPT_POSITIONS = /^(static|relative)$/i;
const SHIFTING_PROPERTIES = /^(top|left|right|bottom|inset(-.*)?|z-index|transform|translate|rotate|scale|offset(-.*)?|zoom)$/;
// A margin must be a plain non-negative length: anything computed could come out negative.
const NEGATIVE = /(^|[\s(,])-(\d|\.\d)|\(/;
const UNSAFE_STYLE_VALUE = /javascript:|vbscript:|expression\s*\(|-moz-binding|behavior\s*:/i;
// Escapes, comments and variables let a declaration read as something other than its
// text, so the checks above could be talked around; such a declaration goes whole.
const OPAQUE_STYLE = /\\|\/\*|\*\/|var\s*\(|@|!/;
// A property name as CSS spells it — letters, digits and hyphens only. A vendor-prefixed
// name is a second spelling of a property the checks above would have stopped
// (-webkit-transform), so prefixed names are not kept at all.
const PROPERTY_NAME = /^[a-z][a-z0-9-]*$/;
// Content held at least this wide could push the text column past the screen.
const WIDENING_PROPERTIES = /^min-(width|inline-size)$/;

/** Whether an address may stay on a link or a picture. */
export function safeUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    return SAFE_PROTOCOLS.has(new URL(value, "https://document.invalid/").protocol);
  } catch {
    return false;
  }
}

/** The declarations of an inline style that keep content in its place, or null when none do. */
export function keptStyle(style: string): string | null {
  const kept: string[] = [];
  for (const declaration of style.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (!PROPERTY_NAME.test(name) || value === "" || UNSAFE_STYLE_VALUE.test(value)) continue;
    if (OPAQUE_STYLE.test(name) || OPAQUE_STYLE.test(value)) continue;
    if (name === "position" && !KEPT_POSITIONS.test(value)) continue;
    if (SHIFTING_PROPERTIES.test(name) || WIDENING_PROPERTIES.test(name)) continue;
    if (name.startsWith("margin") && NEGATIVE.test(value)) continue;
    kept.push(`${name}:${value}`);
  }
  return kept.length === 0 ? null : kept.join(";");
}

/** A mark for this one drawing, under the attribute-name rules the parser accepts. */
function freshMark(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `dataBirtaMd${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Tag every element markdown produced, so the author's own markup can be told apart. */
function markMarkdown(node: Root | RootContent, mark: string): void {
  if (node.type === "element") node.properties[mark] = "";
  if ("children" in node) for (const child of node.children) markMarkdown(child, mark);
}

/** Keep only what the author may set on this tag, and make the rest safe. */
function cleanAttributes(el: Element): void {
  const allowed = ALLOWED[el.tagName] ?? [];
  const kept: Element["properties"] = {};
  for (const [name, value] of Object.entries(el.properties)) {
    if (!allowed.includes(name) && !GLOBAL_ATTRIBUTES.includes(name)) continue;
    if (name === "style") {
      const style = typeof value === "string" ? keptStyle(value) : null;
      if (style !== null) kept.style = style;
      continue;
    }
    if ((name === "href" || name === "src") && !safeUrl(value)) continue;
    kept[name] = value;
  }
  // A link opening a new tab gets no hold on the page it was opened from.
  if (el.tagName === "a" && kept.target !== undefined) kept.rel = ["noopener", "noreferrer"];
  if (el.tagName === "img") sizeImage(kept);
  el.properties = kept;
}

/**
 * Hold a picture to the size its author gave. The page scales pictures down to the
 * text column with an automatic height, which would otherwise override a given height;
 * with both sides given the proportion the author chose survives the scaling.
 */
function sizeImage(properties: Element["properties"]): void {
  const width = Number(properties.width);
  const height = Number(properties.height);
  if (!(height > 0)) return;
  const sized = width > 0 ? `aspect-ratio:${width}/${height}` : `height:${height}px`;
  const style = typeof properties.style === "string" ? `${properties.style};` : "";
  properties.style = `${style}${sized}`;
}

/**
 * Clean one level of children: the author's elements are filtered, unknown ones give
 * up their tags and keep their text, comments go. Markdown's own elements are left as
 * they are — they were never the author's to shape.
 */
function cleanChildren(children: Array<RootContent | ElementContent>, mark: string): Array<RootContent | ElementContent> {
  const out: Array<RootContent | ElementContent> = [];
  for (const child of children) {
    if (child.type === "comment" || child.type === "doctype") continue;
    if (child.type !== "element") {
      out.push(child);
      continue;
    }
    if (mark in child.properties) {
      child.children = cleanElementChildren(child.children, mark);
      // A paragraph whose whole line was removed markup is no block to remark on.
      if (child.tagName === "p" && isBlank(child.children)) continue;
      out.push(child);
      continue;
    }
    if (REMOVED.has(child.tagName)) continue;
    child.children = cleanElementChildren(child.children, mark);
    if (ALLOWED[child.tagName] === undefined) {
      out.push(...child.children);
      continue;
    }
    cleanAttributes(child);
    // A picture whose address was not safe is not shown at all, not as a broken frame.
    if (child.tagName === "img" && child.properties.src === undefined) continue;
    out.push(child);
  }
  return out;
}

/** Whether nothing is left to show: no elements and no text but spacing (a no-break space is content). */
function isBlank(children: ElementContent[]): boolean {
  return children.every((child) => child.type === "comment" || (child.type === "text" && /^[ \t\r\n\f]*$/.test(child.value)));
}

/** {@link cleanChildren} for an element, whose children never include a doctype. */
function cleanElementChildren(children: ElementContent[], mark: string): ElementContent[] {
  return cleanChildren(children, mark).filter((child): child is ElementContent => child.type !== "doctype");
}

/**
 * Parse the markup written into a body drawn from markdown and keep what the page may
 * show. `source` is the text the body's positions point into: positions of the author's
 * elements are worked out against it, so a block of markup is a block a remark can sit on.
 */
export function drawMarkup(body: Root, source: string): Root {
  const mark = freshMark();
  showUnclosedComments(body);
  closeWithinLines(body);
  closeInsideAllMarkup(body, source);
  markMarkdown(body, mark);
  const parsed = raw(body, { file: new VFile(source) });
  const root: Root = parsed.type === "root" ? parsed : { type: "root", children: [parsed] };
  root.children = cleanChildren(root.children, mark).filter(
    (child): child is RootContent => child.type !== "doctype",
  );
  for (const child of root.children) placeAuthored(child, mark, null, false);
  unmark(root, mark);
  return root;
}

/** Whether an element came from the author's markup rather than from markdown. */
function authored(el: Element, mark: string): boolean {
  return !(mark in el.properties);
}

/**
 * Give the author's blocks their place in the source. A block
 * written as markup is the whole insertion it stands in — the agent gets the markup
 * around it, which is where it has to edit. Text of an insertion that no block holds
 * makes its nearest enclosing piece of markup a block of its own; the heading row of a
 * collapsible block is the exception — it is a control, not a block.
 */
function placeAuthored(
  node: ElementContent | RootContent,
  mark: string,
  insertion: Element | null,
  inBlock: boolean,
): void {
  if (node.type !== "element") return;
  const own = authored(node, mark);
  const outer = own ? (insertion ?? node) : null;
  const block = BLOCK_TAGS.has(node.tagName);
  if (own && block && outer?.position !== undefined) {
    node.position = structuredClone(outer.position);
  }
  // Text inside a listed block belongs to that block, wherever the markup around it came from.
  if (own && outer !== null && !block && !inBlock && holdsLooseText(node, mark)) {
    node.properties[BLOCK_ATTRIBUTE] = "";
    if (outer.position !== undefined) node.position = structuredClone(outer.position);
  }
  for (const child of node.children) placeAuthored(child, mark, outer, inBlock || block);
}

/**
 * Whether text sits in this element outside any block and any other piece of the
 * author's structure — directly, or inside inline markup such as emphasis.
 */
function holdsLooseText(el: Element, mark: string): boolean {
  if (el.tagName === "summary" || INLINE_TAGS.has(el.tagName)) return false;
  const loose = (node: ElementContent): boolean => {
    if (node.type === "text") return node.value.trim() !== "";
    if (node.type !== "element") return false;
    if (!INLINE_TAGS.has(node.tagName) || !authored(node, mark)) return false;
    return node.children.some(loose);
  };
  return el.children.some(loose);
}

/** Take the drawing's mark off every element once it has done its job. */
function unmark(node: Root | RootContent, mark: string): void {
  if (node.type === "element") delete node.properties[mark];
  if ("children" in node) for (const child of node.children) unmark(child, mark);
}
