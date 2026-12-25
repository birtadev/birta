// The metadata block at the top of a document as a property table.
//
// The table opens collapsed into one row of values and expands into a row per field —
// a native collapsible element, so it opens and closes with no script of ours. How a
// value looks follows from the value alone: how it is written decides its kind, never
// the name of its field. Each expanded row is a block a remark can sit on, placed on
// the field's lines in the stored file.

import type { Element, ElementContent, Text } from "hast";
import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument, Scalar, type Node as YamlNode, type Pair } from "yaml";

import { icon, type IconName } from "./icons";
import { BLOCK_ATTRIBUTE } from "./marks";

/** Where the metadata block sits in a file: its delimiters and the lines between them. */
export interface MetadataRange {
  // Offset of the first line after the opening delimiter.
  contentStart: number;
  // Offset just past the last line before the closing delimiter.
  contentEnd: number;
  // Offset just past the closing delimiter.
  end: number;
}

// A line of three hyphens on the very first line, and the next such line.
const OPENING = /^---[ \t]*\r?\n/;
const CLOSING = /^---[ \t]*$/m;

/** The metadata block at the very top of a file, or null when there is none (or it never closes). */
export function metadataRange(source: string): MetadataRange | null {
  const open = OPENING.exec(source);
  if (open === null) return null;
  const rest = source.slice(open[0].length);
  const found = CLOSING.exec(rest);
  if (found === null) return null;
  const contentStart = open[0].length;
  return { contentStart, contentEnd: contentStart + found.index, end: contentStart + found.index + found[0].length };
}

type Kind = "bool" | "number" | "date" | "link" | "text" | "empty" | "list" | "nested";

// The value kinds of scenario 1's set, as the icon each carries.
const KIND_ICON: Record<Kind, IconName> = {
  bool: "check",
  number: "hash",
  date: "calendar",
  link: "clip",
  text: "text",
  empty: "text",
  list: "tag",
  nested: "tree",
};

// A date written year-month-day, with a time or without.
const DATE = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*(?:Z|[+-]\d{2}(?::?\d{2})?))?)?$/;
const WEB_ADDRESS = /^https?:\/\//i;

/** One element with plain properties — the table is built by hand, never parsed from text. */
function h(tagName: string, properties: Element["properties"], children: ElementContent[] = []): Element {
  return { type: "element", tagName, properties, children };
}

/** A text node. */
function t(value: string): Text {
  return { type: "text", value };
}

/** Whether a scalar was written in quotes or as a block of lines: such a value is always text. */
function writtenAsText(node: Scalar): boolean {
  return node.type !== undefined && node.type !== Scalar.PLAIN;
}

/** A scalar as it is written: quotes and block markers off, the rest exactly as typed. */
function written(node: Scalar, source: string): string {
  if (writtenAsText(node)) return String(node.value ?? "").replace(/\n$/, "");
  const range = node.range;
  return range ? source.slice(range[0], range[1]) : String(node.value ?? "");
}

/** What kind of value a node holds, by how it is written. */
function kindOf(node: unknown, source: string): Kind {
  if (node === null || node === undefined) return "empty";
  if (isScalar(node)) {
    if (node.value === null) return "empty";
    if (writtenAsText(node)) return node.value === "" ? "empty" : "text";
    if (typeof node.value === "boolean") return "bool";
    if (typeof node.value === "number") return "number";
    const text = written(node, source);
    if (text === "") return "empty";
    if (DATE.test(text)) return "date";
    if (WEB_ADDRESS.test(text)) return "link";
    return "text";
  }
  if (isSeq(node)) {
    if (node.items.length === 0) return "empty";
    const simple = node.items.every((item) => isScalar(item) && kindOf(item, source) !== "empty");
    return simple ? "list" : "nested";
  }
  if (isMap(node)) return node.items.length === 0 ? "empty" : "nested";
  return "nested";
}

/** A web address as the collapsed row shows it — without the scheme. */
function bareAddress(address: string): string {
  return address.replace(WEB_ADDRESS, "");
}

/** A simple value in one line, as the collapsed row shows it. */
function oneLine(node: Scalar, source: string): string {
  const text = written(node, source);
  return kindOf(node, source) === "link" ? bareAddress(text) : text.replace(/\s*\r?\n\s*/g, " ");
}

/** The items of a list of simple values, joined the way the collapsed row reads them. */
function joined(node: YamlNode, source: string): string {
  if (!isSeq(node)) return "";
  return node.items.filter(isScalar).map((item) => oneLine(item, source)).join(", ");
}

/** A value written in a nested structure, as its own source lines, indentation kept. */
function sourceOf(node: YamlNode, source: string): string {
  const range = node.range;
  if (!range) return "";
  const lineStart = source.lastIndexOf("\n", range[0] - 1) + 1;
  const block = source.slice(lineStart, range[0]).trim() === "";
  const lines = source.slice(block ? lineStart : range[0], range[1]).replace(/\s+$/, "").split(/\r?\n/);
  const indent = Math.min(...lines.filter((line) => line.trim() !== "").map((line) => /^ */.exec(line)?.[0].length ?? 0));
  return lines.map((line) => line.slice(Math.min(indent, line.length))).join("\n");
}

/** A key as its field name. */
function keyName(pair: Pair, source: string): string {
  const key = pair.key;
  if (isScalar(key)) return written(key, source);
  return String(key);
}

/** A link of the page, opening where every external link of a document opens. */
function link(address: string, text: string): Element {
  return h("a", { href: address }, [t(text)]);
}

/** A value inside a nested table or pair. */
function cellContent(node: unknown, source: string): ElementContent[] {
  const kind = kindOf(node, source);
  if (kind === "empty") return [];
  if (isScalar(node)) {
    const text = written(node, source);
    return kind === "link" ? [link(text, bareAddress(text))] : [t(kind === "text" ? text : oneLine(node, source))];
  }
  if (kind === "list" && isSeq(node)) return [t(joined(node, source))];
  return isAlias(node) || isSeq(node) || isMap(node) ? [h("code", { className: ["prop-source"] }, [t(sourceOf(node, source))])] : [];
}

// The most cells a nested table is drawn with.
const MAX_TABLE_CELLS = 2000;

/** A nested value in the expanded table: a table, pairs, or its source. */
function nestedContent(node: unknown, source: string): ElementContent[] {
  if (isSeq(node) && node.items.every((item) => isMap(item))) {
    const columns: string[] = [];
    for (const item of node.items) {
      if (!isMap(item)) continue;
      for (const pair of item.items) {
        const name = keyName(pair, source);
        if (!columns.includes(name)) columns.push(name);
      }
    }
    // Rows that share no keys make a table of rows × columns cells, nearly all empty:
    // a few kilobytes of such a list would draw tens of megabytes. Shown as written.
    if (columns.length * node.items.length > MAX_TABLE_CELLS) {
      return [h("code", { className: ["prop-source"] }, [t(sourceOf(node, source))])];
    }
    const head = h("thead", {}, [h("tr", {}, columns.map((name) => h("th", {}, [t(name)])))]);
    const rows = node.items.map((item) => {
      const cells = columns.map((name) => {
        const pair = isMap(item) ? item.items.find((p) => keyName(p, source) === name) : undefined;
        return h("td", {}, pair === undefined ? [] : cellContent(pair.value, source));
      });
      return h("tr", {}, cells);
    });
    return [h("div", { className: ["prop-nested"] }, [h("table", {}, [head, h("tbody", {}, rows)])])];
  }
  if (isMap(node)) {
    const pairs = node.items.flatMap((pair) => [
      h("dt", {}, [t(keyName(pair, source))]),
      h("dd", {}, cellContent(pair.value, source)),
    ]);
    return [h("dl", { className: ["prop-pairs"] }, pairs)];
  }
  return isAlias(node) || isSeq(node) ? [h("code", { className: ["prop-source"] }, [t(sourceOf(node, source))])] : [];
}

/** A field's value in its expanded row. */
function valueContent(node: unknown, kind: Kind, source: string): ElementContent[] {
  if (kind === "empty") return [];
  if (kind === "nested") return nestedContent(node, source);
  if (kind === "list" && isSeq(node)) {
    return node.items.filter(isScalar).map((item) => h("span", { className: ["prop-pill"] }, [t(written(item, source))]));
  }
  if (!isScalar(node)) return [];
  const text = written(node, source);
  if (kind === "link") return [link(text, text)];
  if (kind === "bool") {
    return [h("span", { className: node.value === true ? ["prop-check", "on"] : ["prop-check"] }), t(text)];
  }
  return [t(text)];
}

/** A field in the collapsed row, or null when the row leaves it out. */
function peekLabel(name: string, node: unknown, kind: Kind, source: string): string | null {
  if (kind === "empty") return null;
  if (kind === "bool") return isScalar(node) && node.value === true ? name : null;
  if (kind === "nested") return name;
  if (kind === "list" && isSeq(node)) return joined(node, source);
  return isScalar(node) ? oneLine(node, source) : null;
}

/** A chip of the collapsed row. */
function chip(kind: Kind, label: string): Element {
  return h("span", { className: ["prop-chip"] }, [icon(KIND_ICON[kind], "prop-icon"), h("span", {}, [t(label)])]);
}

/** The lines a field takes in the file, as a position: its own line and its value's. */
function fieldPosition(pair: Pair, base: number, content: string): Element["position"] {
  const key = pair.key;
  if (!isScalar(key) || !key.range) return undefined;
  const value = pair.value;
  const valueEnd = isNode(value) && value.range ? value.range[1] : key.range[1];
  const start = content.lastIndexOf("\n", key.range[0] - 1) + 1;
  let end = valueEnd;
  while (end > start && /\s/.test(content[end - 1] ?? "")) end -= 1;
  const newline = content.indexOf("\n", end);
  end = newline < 0 ? content.length : newline;
  if (content[end - 1] === "\r") end -= 1;
  return { start: { line: 1, column: 1, offset: base + start }, end: { line: 1, column: 1, offset: base + end } };
}

/** The block of a metadata block that does not read as fields: its lines as code. */
function unreadable(content: string, range: MetadataRange): Element {
  const text = content.replace(/\r?\n$/, "");
  const pre = h("pre", { className: ["props-raw"] }, [h("code", {}, [t(text)])]);
  pre.position = {
    start: { line: 1, column: 1, offset: range.contentStart },
    end: { line: 1, column: 1, offset: range.contentStart + text.length },
  };
  return pre;
}

/**
 * What the metadata block at the top of a file shows above the document: the property
 * table, a block of code when the lines are not fields, or nothing at all when there
 * are no fields.
 */
export function propertyTable(source: string, range: MetadataRange): Element | null {
  const content = source.slice(range.contentStart, range.contentEnd);
  const doc = parseDocument(content, { uniqueKeys: true, keepSourceTokens: false });
  if (doc.errors.length > 0) return unreadable(content, range);
  const top = doc.contents;
  if (top === null) return null;
  if (!isMap(top) || top.items.some((pair) => !isScalar(pair.key))) return unreadable(content, range);
  if (top.items.length === 0) return null;

  const chips: Element[] = [];
  const names: Element[] = [];
  const rows: Element[] = [];
  for (const pair of top.items) {
    const name = keyName(pair, content);
    const kind = kindOf(pair.value, content);
    const label = peekLabel(name, pair.value, kind, content);
    if (label !== null) chips.push(chip(kind, label));
    names.push(chip(kind, name));
    const row = h("tr", { [BLOCK_ATTRIBUTE]: "", dataBirtaPropKind: kind }, [
      h("td", { className: ["prop-kind"] }, [icon(KIND_ICON[kind], "prop-icon")]),
      h("th", { scope: "row" }, [t(name)]),
      h("td", { dataBirtaPropValue: "" }, valueContent(pair.value, kind, content)),
    ]);
    row.position = fieldPosition(pair, range.contentStart, content);
    rows.push(row);
  }
  // A row with nothing left to show names every field instead of standing empty.
  const peek = h("span", { className: ["props-peek"] }, chips.length > 0 ? chips : names);
  const summary = h("summary", {}, [peek, icon("chevron", "props-sign")]);
  return h("details", { className: ["props"] }, [summary, h("table", {}, [h("tbody", {}, rows)])]);
}
