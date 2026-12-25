// A markdown document as its page: what the page shows, what it
// hides, how headings are anchored, and how a remark's block address leads back to
// the source.

import { describe, expect, test } from "bun:test";

import { anchorAllocator, headingAnchor } from "@/lib/documents/anchor";
import { blockAt, blockSource } from "@/lib/documents/blocks";
import { documentPathForPage, markdownEntryFor } from "@/lib/documents/paths";
import {
  documentTree,
  MAX_PARSED_BYTES,
  renderDocumentPage,
  renderStoredDocument,
  type StoredDocument,
} from "@/lib/documents/render";

const enc = new TextEncoder();
const page = (md: string, path = "notes/plan.md"): string => renderDocumentPage(enc.encode(md), path);
const tree = (md: string) => documentTree(enc.encode(md), "doc.md");

describe("document page", () => {
  test("draws the usual markdown blocks inside the marked document element", () => {
    const html = page(
      [
        "# Title",
        "",
        "Para with **bold** and [link](other.md).",
        "",
        "- one",
        "- two",
        "",
        "| a | b |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "> quote",
        "",
        "```js",
        "const x = 1;",
        "```",
        "",
        "![pic](img/p.png) ![ext](https://example.com/e.png)",
      ].join("\n"),
    );
    expect(html).toStartWith("<!doctype html>");
    expect(html).toContain("<article data-birta-doc>");
    expect(html).toContain('<h1 data-birta-block="" id="title">Title</h1>');
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain('<a href="other.md">link</a>');
    expect(html).toContain('<li data-birta-block="">one</li>');
    expect(html).toContain("<td>1</td>");
    expect(html).toContain('<blockquote data-birta-block="">');
    expect(html).toContain('<pre data-birta-block=""><code class="language-js">');
    expect(html).toContain('src="img/p.png"');
    expect(html).toContain('src="https://example.com/e.png"');
    // The page loads nothing it did not draw itself — no script of any kind.
    expect(html).not.toContain("<script");
  });

  test("markup written into the document is drawn, what would run is taken out", () => {
    const html = page("Hello <b>there</b>\n\n<script>alert(1)</script>\n\n<iframe src=x></iframe>\n");
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("alert(1)");
    expect(html).not.toContain("<iframe");
    expect(html).toContain("Hello <b>there</b>");
  });

  test("a script address on a link or picture is dropped, the text stays", () => {
    const html = page("[go](javascript:alert(1)) [mail](mailto:a@b.c) ![x](vbscript:y)\n");
    expect(html).toContain("<a>go</a>");
    expect(html).toContain('href="mailto:a@b.c"');
    expect(html).not.toContain("vbscript");
    expect(html).not.toContain("javascript");
  });

  test("a closed metadata block at the top is a property table, an unclosed one shows as text", () => {
    const table = page("---\ntitle: Secret\n---\n# Visible\n");
    expect(table).toContain('<details class="props">');
    expect(table).toContain("Secret");
    expect(table).not.toContain("title: Secret");
    expect(table).toContain("Visible");
    const open = page("---\ntitle: Shown\n# Heading\n");
    expect(open).toContain("title: Shown");
    expect(open).not.toContain('class="props"');
  });

  test("the tab title is the first heading of any level, else the file name", () => {
    expect(page("intro\n\n### Deep & low\n\n# Later\n")).toContain("<title>Deep &amp; low</title>");
    expect(page("no headings here\n", "docs/Contract v2.md")).toContain("<title>Contract v2</title>");
    expect(page("", "a/README.markdown")).toContain("<title>README</title>");
  });

  test("text in any language stays as written", () => {
    expect(page("Olá, mundo — 你好\n")).toContain("Olá, mundo — 你好");
  });

  test("a file too large to parse on every request still reads, as plain paragraphs", () => {
    const big = `# Big heading ##\n\n${"x".repeat(MAX_PARSED_BYTES)}\n\nlast`;
    const html = page(big);
    expect(html).toContain('<p data-birta-block=""># Big heading ##</p>');
    expect(html).toContain('<p data-birta-block="">last</p>');
    // The tab still carries the first heading line, as on a parsed page.
    expect(html).toContain("<title>Big heading</title>");
  });

  test("plain paragraphs take time in proportion to the file, whitespace included", () => {
    // A long run of blanks (a hidden metadata block turns into one) once cost a
    // backtracking pattern seconds; one pass over the lines does not care.
    const blanks = `---\n${" ".repeat(MAX_PARSED_BYTES * 4)}\n---\nafter`;
    const started = performance.now();
    const html = page(blanks);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(html).toContain('<p data-birta-block="">after</p>');
  });

  test("text crafted to make the parser crawl reads at once, as plain paragraphs", () => {
    const tangled = [
      "*a".repeat(16384), // emphasis delimiters with nothing to pair in one paragraph
      `${"|a".repeat(64)}|\n${"|-".repeat(64)}|\n${`${"|a".repeat(64)}|\n`.repeat(200)}`, // thousands of cells
      ">".repeat(16384), // quotes nested deeper than any tree can be walked
    ];
    for (const text of tangled) {
      const started = performance.now();
      const html = page(text);
      expect(performance.now() - started).toBeLessThan(1000);
      expect(html).toContain("<article data-birta-doc>");
      expect(html).not.toContain("<table");
      expect(html).not.toContain("<blockquote");
    }
  });

  test("ordinary writing stays well inside the budget: code, tables, nested lists", () => {
    const code = `\`\`\`\n${"snake_case_name = other_name * 2\n".repeat(200)}\`\`\`\n`;
    const table = `| a | b |\n|---|---|\n${"| x | y |\n".repeat(100)}`;
    const nested = Array.from({ length: 8 }, (_, depth) => `${"  ".repeat(depth)}- level ${depth}`).join("\n");
    const html = page(`# Doc\n\n${code}\n${table}\n${nested}\n\nUse \`__init__\` and **bold** text.\n`);
    expect(html).toContain("<table>");
    expect(html).toContain("<pre");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<code>__init__</code>");
  });

  test("tricks that once slipped past the budget read at once, as plain paragraphs", () => {
    const payload = "*_".repeat(16000);
    const tricks = [
      "1. ".repeat(20000), // ordered markers nest one list per marker
      "1) ".repeat(20000),
      `- a\n\n  \`\`\`\n${payload}\n`, // a fence in a list item ends with the item
      `\`\`\`x\`y\n${payload}\n`, // a backtick in the info text is no fence at all
      Array.from({ length: 361 }, (_, depth) => `${"  ".repeat(depth)}-`).join("\n"), // nested by indentation
    ];
    for (const text of tricks) {
      const started = performance.now();
      const html = page(text);
      expect(performance.now() - started).toBeLessThan(1000);
      expect(html).toContain("<article data-birta-doc>");
    }
  });

  test("long ordinary documents keep their lists, links and tables", () => {
    const toc = `# Contents\n\n${Array.from({ length: 150 }, (_, i) => `- [Section ${i}](part.md#section-${i})`).join("\n")}\n`;
    expect(page(toc)).toContain('<a href="part.md#section-149">Section 149</a>');
    expect(page(toc)).toContain('id="contents">Contents</h1>');
    const row = "| a_b | c_d | e | f | g | h |";
    const table = `${row}\n|---|---|---|---|---|---|\n${`${row}\n`.repeat(600)}`;
    expect(page(table).match(/<tr/g)?.length).toBe(601);
    const stars = Array.from({ length: 300 }, (_, i) => `* item ${i}`).join("\n");
    expect(page(stars).match(/<li/g)?.length).toBe(300);
    const prose = Array.from({ length: 150 }, (_, i) => `snake_case_${i}`).join(" ");
    expect(page(`${prose}\n\n**bold**`)).toContain("<strong>bold</strong>");
  });

  test("a page is drawn once per stored object, and again once it is rewritten", async () => {
    let reads = 0;
    const stored = (identity: string, text: string, path = "notes/plan.md"): StoredDocument => ({
      identity,
      path,
      read: () => {
        reads += 1;
        return Promise.resolve(enc.encode(text));
      },
    });
    const first = await renderStoredDocument(stored("cache-probe:v1", "# One\n"));
    const second = await renderStoredDocument(stored("cache-probe:v1", "# One\n"));
    expect(second).toBe(first);
    expect(reads).toBe(1);
    expect(await renderStoredDocument(stored("cache-probe:v2", "# Two\n"))).toContain("<h1");
    expect(await renderStoredDocument(stored("cache-probe:v2", "# Two\n"))).toContain(">Two</h1>");
    expect(reads).toBe(2);
    const renamed = await renderStoredDocument(stored("cache-probe:v1", "# One\n", "other/name.md"));
    expect(renamed).toBe(first);
    expect(await renderStoredDocument(stored("cache-probe:v3", "text", "other/name.md"))).toContain(
      "<title>name</title>",
    );
  });

  test("the tree a remark is resolved against is the one the page prints", () => {
    const doc = tree("# Title\n\nA paragraph.\n");
    expect(page("# Title\n\nA paragraph.\n", "doc.md")).toContain(doc.html);
  });

  test("an unpaired backtick does not hide delimiters from the budget", () => {
    const html = page(`\` ${"*a".repeat(3000)} \`\`\``);
    expect(html).not.toContain("<em>");
  });

  test("a one-line item of a loose list is itself the block, a longer one holds its paragraphs", () => {
    const html = page("- single line item\n\n- second\n\n  more of the second\n");
    expect(html).toContain('<li data-birta-block="">\n<p>single line item</p>\n</li>');
    expect(html).toContain('<p data-birta-block="">more of the second</p>');
    const doc = tree("- single line item\n\n- second\n\n  more of the second\n");
    expect(blockSource(doc, "[data-birta-doc] > ul:nth-of-type(1) > li:nth-of-type(1)")).toBe(
      "- single line item",
    );
  });

  test("bytes that are not text still come back as a page", () => {
    const html = renderDocumentPage(new Uint8Array([0xff, 0xfe, 0x00, 0x41, 0x0a, 0x2a]), "bin.md");
    expect(html).toContain("<article data-birta-doc>");
  });
});

describe("heading anchors", () => {
  test("follow the rule an agent can apply on its own", () => {
    expect(headingAnchor("Hello, World!")).toBe("hello-world");
    expect(headingAnchor("Olá,   Mundo")).toBe("olá-mundo");
    expect(headingAnchor("step_1 - done?")).toBe("step_1---done");
    expect(headingAnchor("Café №5 (beta)")).toBe("café-5-beta");
  });

  test("a repeat on one page gets -2, -3 … skipping anchors already taken", () => {
    const next = anchorAllocator();
    expect(next("Intro")).toBe("intro");
    expect(next("Intro 2")).toBe("intro-2");
    expect(next("Intro")).toBe("intro-3");
    expect(next("Intro")).toBe("intro-4");
  });

  test("thousands of repeats of one heading are numbered without a search from 2 each time", () => {
    const next = anchorAllocator();
    const started = performance.now();
    let last = "";
    for (let i = 0; i < 20000; i += 1) last = next("Same");
    expect(last).toBe("same-20000");
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("are put on the page from the heading's text, formatting stripped", () => {
    const html = page("## The `foo` *call*\n\n## The foo call\n");
    expect(html).toContain('id="the-foo-call"');
    expect(html).toContain('id="the-foo-call-2"');
  });
});

describe("block addresses", () => {
  const md = [
    "# Title", // h1
    "",
    "- tight item", // ul li 1
    "- second",
    "",
    "1. loose item",
    "",
    "   paragraph inside",
    "",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "> quoted",
    "",
    "```",
    "code line",
    "```",
    "",
    "![pic](p.png)",
  ].join("\n");
  const doc = tree(md);

  test("resolve to the block's text exactly as written in the source", () => {
    expect(blockSource(doc, "[data-birta-doc] > h1:nth-of-type(1)")).toBe("# Title");
    expect(blockSource(doc, "[data-birta-doc] > ul:nth-of-type(1) > li:nth-of-type(2)")).toBe("- second");
    expect(
      blockSource(doc, "[data-birta-doc] > ol:nth-of-type(1) > li:nth-of-type(1) > p:nth-of-type(2)"),
    ).toBe("paragraph inside");
    expect(
      blockSource(doc, "[data-birta-doc] > table:nth-of-type(1) > tbody:nth-of-type(1) > tr:nth-of-type(1)"),
    ).toBe("| 1 | 2 |");
    expect(blockSource(doc, "[data-birta-doc] > pre:nth-of-type(1)")).toBe("```\ncode line\n```");
    expect(
      blockSource(doc, "[data-birta-doc] > blockquote:nth-of-type(1) > p:nth-of-type(1)"),
    ).toBe("quoted");
    expect(blockSource(doc, "[data-birta-doc] > p:nth-of-type(1) > img:nth-of-type(1)")).toBe(
      "![pic](p.png)",
    );
  });

  test("offsets survive a hidden metadata block above", () => {
    const withMeta = tree("---\na: b\n---\n\nFirst para\n");
    expect(blockSource(withMeta, "[data-birta-doc] > p:nth-of-type(1)")).toBe("First para");
  });

  test("anything but a block, or a malformed address, resolves to nothing", () => {
    expect(blockAt(doc, "[data-birta-doc] > ul:nth-of-type(1)")).toBeNull();
    expect(blockAt(doc, "[data-birta-doc] > p:nth-of-type(9)")).toBeNull();
    expect(blockAt(doc, "main > p:nth-of-type(1)")).toBeNull();
    expect(blockAt(doc, "[data-birta-doc] > p")).toBeNull();
    expect(blockAt(doc, "[data-birta-doc]")).toBeNull();
  });

  test("an edited block keeps its address; a deleted one loses it", () => {
    const edited = tree(md.replace("- second", "- second, corrected"));
    expect(blockSource(edited, "[data-birta-doc] > ul:nth-of-type(1) > li:nth-of-type(2)")).toBe(
      "- second, corrected",
    );
    const removed = tree(md.replace("- second\n", ""));
    expect(blockAt(removed, "[data-birta-doc] > ul:nth-of-type(1) > li:nth-of-type(2)")).toBeNull();
  });
});

describe("document paths", () => {
  const files = new Set(["notes/a b.md", "docs/index.md", "both/index.html", "both/index.md", "index.md"]);
  const exists = async (rel: string): Promise<boolean> => files.has(rel);

  test("a folder's index.html falls back to its index.md", () => {
    expect(markdownEntryFor("index.html")).toBe("index.md");
    expect(markdownEntryFor("docs/index.html")).toBe("docs/index.md");
    expect(markdownEntryFor("docs/about.html")).toBeNull();
  });

  test("a page address names the document it shows, or nothing", async () => {
    expect(await documentPathForPage("/notes/a%20b.md?x=1", exists)).toBe("notes/a b.md");
    expect(await documentPathForPage("/", exists)).toBe("index.md");
    expect(await documentPathForPage("/docs/", exists)).toBe("docs/index.md");
    // A folder holding both opens its index.html, which is not a document page.
    expect(await documentPathForPage("/both/", exists)).toBeNull();
    expect(await documentPathForPage("/missing.md", exists)).toBeNull();
    expect(await documentPathForPage("/about.html", exists)).toBeNull();
    expect(await documentPathForPage("/%E0%A4%A.md", exists)).toBeNull();  });

  test("an address that climbs out of the version names no document", async () => {
    const asked: string[] = [];
    const anything = async (rel: string): Promise<boolean> => {
      asked.push(rel);
      return true;
    };
    for (const page of ["/../secret.md", "/%2e%2e/secret.md", "/docs/..%2Fsecret.md", "/a/%2E%2E/", "//x.md"]) {
      expect(await documentPathForPage(page, anything)).toBeNull();
    }
    expect(asked).toEqual([]);
  });
});

// --- inputs that multiply ---------------------------------------------------------

test("raw HTML that leaves formatting tags open is read as plain text, quickly", () => {
  // Each later block would get all the open <b> again: 1200 × 3000 elements.
  const open = Array.from({ length: 1200 }, (_, i) => `<b ${i}>`).join("");
  const text = `<div>${open}</div>${"<div>x</div>".repeat(3000)}`;
  const started = performance.now();
  const { html } = tree(text);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(html.length).toBeLessThan(text.length * 3);
  expect(html).not.toContain("<b");
});

test("closing tags written before or after the blocks do not buy the multiplication back", () => {
  const open = Array.from({ length: 300 }, (_, i) => `<b ${i}>`).join("");
  const blocks = "<div>x</div>".repeat(600);
  const closers = "</b>".repeat(300);
  for (const text of [`${closers}<div>${open}</div>${blocks}`, `<div>${open}</div>${blocks}${closers}`]) {
    const { html } = tree(text);
    expect(html.length).toBeLessThan(text.length * 3);
    expect(html).not.toContain("<b");
  }
});

test("closing tags the parser never sees do not buy it back either", () => {
  const blocks = "<div>x</div>".repeat(400);
  const opens = (each: (i: number) => string): string => Array.from({ length: 300 }, (_, i) => each(i)).join("");
  for (const text of [
    `<div>${opens((i) => `<b ${i} title="</b>">`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i}><!--</b>-->`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i}><!x </b>`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i}>`)}<textarea>${"</b>".repeat(300)}</textarea></div>${blocks}`,
    `<div>${opens((i) => `<b ${i}></b.>`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i} a" b="> </b>">`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i}>`)}</b x="${"</b>".repeat(300)}"></div>${blocks}`,
    `<div>${opens((i) => `<b ${i}></ </b>`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i}><object></b></object>`)}</div>${blocks}`,
    `<div>${opens((i) => `<b ${i}><table><td></b></table>`)}</div>${blocks}`,
  ]) {
    const { html } = tree(text);
    expect(html.length).toBeLessThan(text.length * 3);
    expect(html).not.toContain("<b");
  }
});

test("code full of comparisons that look like tags is still drawn as code", () => {
  const loops = "for(i=0;i<a.length;i++){n+=a[i]}\n".repeat(260);
  const { html } = tree(`# Loops\n\n\`\`\`js\n${loops}\`\`\`\n`);
  expect(html).toContain("<h1");
  expect(html).toContain("<pre");
});

test("an icon, a list or a style before ordinary rows does not turn them into source", () => {
  const rows = Array.from({ length: 200 }, (_, i) => `<p>Row <b>${i}</b> with <a href="/x">a link</a></p>`).join("\n\n");
  for (const first of [
    '<svg width="16" height="16"><circle r="8"/></svg>',
    "<select><option>One</option></select>",
    "<style>h1{color:red}</style>",
    "Prose that mentions `<title>` and `<b>` in code.",
  ]) {
    expect(tree(`${first}\n\n${rows}`).html).toContain("<b>199</b>");
  }
});

test("ordinary raw HTML with closed formatting still renders as HTML", () => {
  const rows = Array.from({ length: 300 }, (_, i) => `<p>Row <b>${i}</b> with <a href="/x">a link</a></p>`);
  const { html } = tree(rows.join("\n\n"));
  expect(html).toContain("<b>299</b>");
});

test("a metadata list whose rows share no keys is shown as written, not as an empty table", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => `  - c${i}: 1`).join("\n");
  const started = performance.now();
  const { html } = tree(`---\nt:\n${rows}\n---\n\nBody.\n`);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(html.length).toBeLessThan(400_000);
  expect(html).toContain("c2999");
});

test("a metadata list of like rows is still a table", () => {
  const { html } = tree("---\nteam:\n  - name: Ann\n    role: lead\n  - name: Bo\n    role: dev\n---\n\nBody.\n");
  expect(html).toContain("<th>name</th>");
});

test("one unclosed tag with a long attribute is not copied into every block", () => {
  const text = `<b title="${"A".repeat(20_000)}">${"<p>x".repeat(1000)}`;
  const { html } = tree(text);
  expect(html.length).toBeLessThan(text.length * 3);
});

test("a wide header over thousands of short rows is not filled up into a huge table", () => {
  const header = `|${"a|".repeat(300)}\n|${"-|".repeat(300)}\n`;
  const text = `${header}${"a\n".repeat(2000)}`;
  const started = performance.now();
  const { html } = tree(text);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(html).not.toContain("<td");
});

test("an ordinary table whose rows leave cells out is still a table", () => {
  const header = `|${"h|".repeat(12)}\n|${"-|".repeat(12)}\n`;
  const { html } = tree(`${header}${"|a|b|\n".repeat(400)}`);
  expect(html).toContain("<td");
});

test("a long honest list still renders, also right after a document that was stopped", () => {
  tree(`<div>${"<b>".repeat(300)}</div>${"<div>x</div>".repeat(600)}`);
  const { html } = tree("- *a* **b**\n".repeat(10_000));
  expect(html).toContain("<em>a</em>");
});
