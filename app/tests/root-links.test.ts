// Links from the address root in a published version.

import { expect, test } from "bun:test";

import { findRootLinks, MAX_ROOT_LINKS, rootLinksNote } from "@/lib/publish/root-links";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

test("finds root links in pages and stylesheets, not relative, external or form ones", () => {
  const links = findRootLinks({
    "index.html": enc(
      `<link href="/style.css"><img src="img/a.png" srcset="/b.png 2x, c.png 1x">` +
        `<a href="//cdn.example/x">x</a><a href="/about/">About</a><form action="/_forms/contact"></form>` +
        `<div style="background:url('/bg.jpg')"></div><style>h1{background:url(/h.svg)}</style>`,
    ),
    "style.css": enc("body{background:url(\"/body.png\")} .x{background:url(rel.png)}"),
    "app.js": enc("fetch('/api')"),
  });
  expect(links).toEqual([
    { file: "index.html", link: "/style.css" },
    { file: "index.html", link: "/about/" },
    { file: "index.html", link: "/b.png" },
    { file: "index.html", link: "/h.svg" },
    { file: "index.html", link: "/bg.jpg" },
    { file: "style.css", link: "/body.png" },
  ]);
});

test("the note is empty without links and capped with a count", () => {
  expect(rootLinksNote([])).toEqual([]);
  const many = Array.from({ length: MAX_ROOT_LINKS + 3 }, (_v, i) => ({ file: "a.html", link: `/${i}` }));
  const note = rootLinksNote(many);
  expect(note[0]).toContain("relative");
  expect(note.at(-1)).toBe("- and 3 more");
});
