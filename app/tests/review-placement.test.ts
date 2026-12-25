// Looking for the element a thread is after on a version: the pure
// search, over parsed pages, with no database and no storage.

import { describe, expect, test } from "bun:test";

import { documentBlocks } from "@/lib/documents/blocks";
import { documentTree } from "@/lib/documents/render";

import {
  fileOfPage,
  isShell,
  labelOf,
  pageOfFile,
  parsePage,
  search,
  selectorOf,
  type ElementPlace,
  type SiteDocs,
  type SiteDocuments,
} from "@/lib/review/placement";

/** A site from served path → markup. */
function site(pages: Record<string, string>): SiteDocs {
  return new Map(Object.entries(pages).map(([path, html]) => [path, parsePage(html)]));
}

const HOME = "<html><body><h1>Ceramics</h1><p>Handmade in the studio, fired twice.</p><a href='/book'>Book</a></body></html>";

/** The thread a reviewer would have left on the first h1 of HOME. */
function onHeading(): ElementPlace {
  const doc = parsePage(HOME);
  const el = doc.$("h1").get(0);
  if (!el) throw new Error("no h1");
  return { page: "/", selector: selectorOf(doc, el), label: labelOf(doc, el) };
}

const GONE = "<html><body><p>Handmade in the studio, fired twice.</p></body></html>";

describe("pages and files", () => {
  test("a page key and its served file map both ways", () => {
    expect(fileOfPage("/")).toBe("index.html");
    expect(fileOfPage("/about/")).toBe("about/index.html");
    expect(fileOfPage("/about.html?x=1")).toBe("about.html");
    expect(pageOfFile("index.html")).toBe("/");
    expect(pageOfFile("about/index.html")).toBe("/about/");
    expect(pageOfFile("about.html")).toBe("/about.html");
  });

  test("the label reads as the widget writes it", () => {
    expect(onHeading().label).toBe("h1 · «Ceramics»");
  });
});

describe("search", () => {
  test("an unchanged element is found where it was", () => {
    expect(search(onHeading(), site({ "index.html": HOME }))).toEqual(onHeading());
  });

  test("a heading rewritten in place is found by its position and kind", () => {
    const changed = HOME.replace("Ceramics", "Handmade ceramics");
    expect(search(onHeading(), site({ "index.html": changed }))).toEqual({
      page: "/",
      selector: "html > body > h1",
      label: "h1 · «Handmade ceramics»",
    });
  });

  test("an element moved within its page is found by what it is called", () => {
    const moved = "<html><body><p>Intro</p><section><h1>Ceramics</h1></section></body></html>";
    expect(search(onHeading(), site({ "index.html": moved }))).toMatchObject({
      page: "/",
      label: "h1 · «Ceramics»",
      selector: "html > body > section > h1",
    });
  });

  test("an element that moved to another page is found there", () => {
    const about = "<html><body><main><h1>Ceramics</h1></main></body></html>";
    expect(search(onHeading(), site({ "index.html": GONE, "about/index.html": about }))).toMatchObject({
      page: "/about/",
      label: "h1 · «Ceramics»",
    });
  });

  test("its own page wins over another page that has the same element", () => {
    const about = "<html><body><h1>Ceramics</h1></body></html>";
    expect(search(onHeading(), site({ "index.html": HOME, "about/index.html": about }))?.page).toBe("/");
  });

  test("an element on no page leaves the thread without a place", () => {
    expect(search(onHeading(), site({ "index.html": GONE }))).toBeNull();
    // An empty version too: nothing to find it on.
    expect(search(onHeading(), site({}))).toBeNull();
  });

  test("a page drawn by script is not judged: the element is taken as where it was", () => {
    const shell = "<html><body><div id='root'></div><script src='/app.js'></script></body></html>";
    expect(isShell(parsePage(shell))).toBe(true);
    expect(isShell(parsePage(HOME))).toBe(false);
    expect(search(onHeading(), site({ "index.html": shell }))).toEqual(onHeading());
  });

  test("an element inside a shadow root is not judged either", () => {
    const sought = { ...onHeading(), selector: "my-card >>> h1" };
    expect(search(sought, site({ "index.html": GONE }))).toEqual(sought);
  });

  test("a block of a markdown document with nothing to compare is taken as where it was", () => {
    const sought = { page: "/notes.md", selector: "[data-birta-doc] > h2:nth-of-type(1)", label: "h2 · «Prices»" };
    expect(search(sought, site({ "index.html": GONE }))).toEqual(sought);
  });
});

describe("a document block after it is drawn anew", () => {
  /** The version's markdown documents, from stored path → source. */
  function documents(files: Record<string, string>): SiteDocuments {
    const enc = new TextEncoder();
    return new Map(Object.entries(files).map(([path, md]) => [path, documentBlocks(documentTree(enc.encode(md), path))]));
  }
  const at = (selector: string): ElementPlace => ({ page: "/notes.md", selector, label: "p · «x»" });
  const none: SiteDocs = new Map();

  test("the same source where it was keeps its place", () => {
    const docs = documents({ "notes.md": "# Prices\n\nFirst.\n" });
    const sought = at("[data-birta-doc] > p:nth-of-type(1)");
    expect(search(sought, none, { documents: docs, block: "First." })).toEqual(sought);
  });

  test("a paragraph of raw markup is found as the block the markup now draws", () => {
    // Before: the line was a paragraph of text; now the same source is a drawn block.
    const md = "# Plan\n\n<div align=\"center\">Centered text</div>\n";
    const found = search(at("[data-birta-doc] > p:nth-of-type(1)"), none, {
      documents: documents({ "notes.md": md }),
      block: '<div align="center">Centered text</div>',
    });
    expect(found?.selector).toBe("[data-birta-doc] > div:nth-of-type(1)");
  });

  test("a diagram's code block is found as the diagram", () => {
    const md = "intro\n\n```mermaid\ngraph TD\n  Alpha-->Beta\n```\n";
    const found = search(at("[data-birta-doc] > pre:nth-of-type(1)"), none, {
      documents: documents({ "notes.md": md }),
      block: "```mermaid\ngraph TD\n  Alpha-->Beta\n```",
    });
    expect(found?.selector).toBe("[data-birta-doc] > figure:nth-of-type(1)");
  });

  test("the same kind of block in its place, rewritten, keeps the thread; nothing like it is no place", () => {
    const docs = documents({ "notes.md": "Rewritten.\n" });
    const sought = at("[data-birta-doc] > p:nth-of-type(1)");
    expect(search(sought, none, { documents: docs, block: "Original." })).toEqual(sought);
    const gone = at("[data-birta-doc] > blockquote:nth-of-type(1)");
    expect(search(gone, none, { documents: docs, block: "> Quoted line" })).toBeNull();
  });

  test("of the blocks one insertion holds, the one in the same place inside it is taken", () => {
    const insertion = "<div>\n<p>First written paragraph</p>\n<p>Second written paragraph</p>\n</div>";
    const md = `<div>Added above</div>\n\n${insertion}\n`;
    const found = search(at("[data-birta-doc] > div:nth-of-type(1) > p:nth-of-type(2)"), none, {
      documents: documents({ "notes.md": md }),
      block: insertion,
    });
    expect(found?.selector).toBe("[data-birta-doc] > div:nth-of-type(2) > p:nth-of-type(2)");
  });

  test("a rewritten quote keeps its thread rather than handing it to a paragraph it holds", () => {
    const md = "> Unchanged opening line of the quote\n>\n> Second paragraph, now rewritten\n";
    const sought = at("[data-birta-doc] > blockquote:nth-of-type(1)");
    const found = search(sought, none, {
      documents: documents({ "notes.md": md }),
      block: "> Unchanged opening line of the quote\n>\n> Second paragraph as it was",
    });
    expect(found).toEqual(sought);
  });

  test("a folder's start document is looked up by its folder's page", () => {
    const docs = documents({ "docs/index.md": "Moved down.\n\nKeep me here please.\n" });
    const sought = { page: "/docs/", selector: "[data-birta-doc] > p:nth-of-type(1)", label: "p · «x»" };
    const found = search(sought, none, { documents: docs, block: "Keep me here please." });
    expect(found?.selector).toBe("[data-birta-doc] > p:nth-of-type(2)");
  });
});
