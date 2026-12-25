// The review widget on a document page with its richer parts: the page's own
// controls stay pressable, a thread folded away in a collapsed block shows on
// its heading row, the Text tab of a property row rewrites its value,
// and every new block's address leads back to its source.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";

import { blockSource } from "@/lib/documents/blocks";
import { documentTree } from "@/lib/documents/render";
import { reviewWidgetSource } from "@/lib/review/asset";

import { borrowDom } from "./helpers/dom";

const releaseDom = borrowDom("https://version.pages.example/");
afterAll(() => releaseDom());

interface DocPageParts {
  shownPlace: (el: Element) => Element;
  unfoldAround: (el: Element) => void;
  pageControl: (el: Element) => Element | null;
  textTarget: (el: Element) => Element | null;
  selectorOf: (el: Element) => string;
  elementFor: (selector: string) => Element | null;
  pickable: (el: Element) => Element | null;
  labelOf: (el: Element) => string;
}

/** Whether the assembled widget handed out every function these tests drive. */
function isDocPageParts(value: unknown): value is DocPageParts {
  if (typeof value !== "object" || value === null) return false;
  const names = ["shownPlace", "unfoldAround", "pageControl", "textTarget", "selectorOf", "elementFor", "pickable", "labelOf"];
  return names.every((name) => name in value && typeof Reflect.get(value, name) === "function");
}

/** The widget's functions, evaluated inside one closure exactly as the browser gets them. */
function docPageParts(): DocPageParts {
  const source = reviewWidgetSource();
  const body = source.slice(source.indexOf("\n"), source.lastIndexOf("})();"));
  const loaded: unknown = new Function(
    `${body}\nreturn { shownPlace, unfoldAround, pageControl, textTarget, selectorOf, elementFor, pickable, labelOf };`,
  )();
  if (!isDocPageParts(loaded)) throw new Error("the widget no longer exposes its document page parts");
  return loaded;
}

const MD = [
  "---",
  "title: Billing move",
  "draft: true",
  "tags: [billing, q4]",
  "owner:",
  "  team: platform",
  "---",
  "# Plan",
  "",
  "<details>",
  "<summary>Outer</summary>",
  "",
  "<details>",
  "<summary>Inner</summary>",
  "",
  "Deep paragraph.",
  "",
  "</details>",
  "",
  "</details>",
  "",
  '<div align="center">Centered <b>text</b></div>',
  "",
  "```mermaid",
  "graph TD",
  "  A-->B",
  "```",
  "",
].join("\n");

describe("document page parts of the widget", () => {
  let parts: DocPageParts;

  beforeEach(() => {
    parts = docPageParts();
    document.body.innerHTML = `<main><article data-birta-doc>${documentTree(new TextEncoder().encode(MD), "doc.md").html}</article></main>`;
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** The first match, asserted present. */
  function pick(selector: string): Element {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`nothing matches ${selector}`);
    return el;
  }

  test("a thread in a collapsed block shows on the outermost collapsed heading row", () => {
    const deep = pick("details details p");
    const [outer, inner] = Array.from(document.querySelectorAll("article > details:not(.props), details details"));
    if (!(outer instanceof HTMLDetailsElement) || !(inner instanceof HTMLDetailsElement)) throw new Error("no blocks");
    expect(parts.shownPlace(deep)).toBe(pick("article > details:not(.props) > summary"));
    outer.open = true;
    expect(parts.shownPlace(deep)).toBe(pick("details details > summary"));
    inner.open = true;
    expect(parts.shownPlace(deep)).toBe(deep);
    // A property row folds into the collapsed row of the table.
    expect(parts.shownPlace(pick(".props tbody tr"))).toBe(pick(".props > summary"));
  });

  test("opening a thread unfolds every block around it", () => {
    parts.unfoldAround(pick("details details p"));
    for (const details of Array.from(document.querySelectorAll("article > details:not(.props), details details"))) {
      expect(details instanceof HTMLDetailsElement && details.open).toBe(true);
    }
  });

  test("heading rows and a diagram's button are pressed, never picked", () => {
    expect(parts.pageControl(pick("details summary"))).toBe(pick("details summary"));
    expect(parts.pageControl(pick(".props-peek"))).toBe(pick(".props > summary"));
    const expand = pick("figure [data-birta-control=expand] svg");
    expect(parts.pageControl(expand)).toBe(pick("figure [data-birta-control=expand]"));
    expect(parts.pageControl(pick("h1"))).toBeNull();
  });

  test("the Text tab rewrites a plain property's value, never a list or a diagram", () => {
    const rows = Array.from(document.querySelectorAll(".props tbody > tr"));
    const byKind = (kind: string) => rows.find((row) => row.getAttribute("data-birta-prop-kind") === kind);
    const title = byKind("text");
    if (!title) throw new Error("no text row");
    expect(parts.textTarget(title)).toBe(title.querySelector("[data-birta-prop-value]"));
    const flag = byKind("bool");
    if (!flag) throw new Error("no bool row");
    expect(parts.textTarget(flag)).toBe(flag.querySelector("[data-birta-prop-value]"));
    for (const kind of ["list", "nested"]) {
      const row = byKind(kind);
      if (!row) throw new Error(`no ${kind} row`);
      expect(parts.textTarget(row)).toBeNull();
    }
    expect(parts.textTarget(pick("figure"))).toBeNull();
    expect(parts.textTarget(pick("h1"))).toBe(pick("h1"));
  });

  test("a diagram is titled by its source and a property row as field and value", () => {
    // Not by its button or the drawing's own style: those say nothing about the diagram.
    const label = parts.labelOf(pick("figure"));
    expect(label.startsWith("figure · «graph TD")).toBe(true);
    expect(label).not.toContain("Expand");
    const title = pick(".props tbody > tr[data-birta-prop-kind=text]");
    expect(parts.labelOf(title)).toBe("tr · «title: Billing move»");
    expect(parts.labelOf(pick(".props tbody > tr[data-birta-prop-kind=list]"))).toBe("tr · «tags: billing, q4»");
    expect(parts.labelOf(pick(".props tbody > tr[data-birta-prop-kind=nested]"))).toBe("tr · «owner»");
  });

  test("a nested value is part of its row, not a block of its own", () => {
    const row = pick(".props tbody > tr[data-birta-prop-kind=nested]");
    expect(parts.pickable(pick(".prop-pairs dd"))).toBe(row);
  });

  test("every new block's address resolves to it, in the browser and against the source", () => {
    const tree = documentTree(new TextEncoder().encode(MD), "doc.md");
    const blocks = Array.from(document.querySelectorAll("[data-birta-block]"));
    expect(blocks.length).toBeGreaterThan(5);
    for (const el of blocks) {
      const selector = parts.selectorOf(el);
      expect(parts.elementFor(selector)).toBe(el);
      expect(blockSource(tree, selector)).not.toBeNull();
    }
    expect(blockSource(tree, parts.selectorOf(pick("figure")))).toBe("graph TD\n  A-->B");
    expect(blockSource(tree, parts.selectorOf(pick("details details p")))).toBe("Deep paragraph.");
    expect(blockSource(tree, parts.selectorOf(pick(".props tbody > tr")))).toBe("title: Billing move");
  });
});
