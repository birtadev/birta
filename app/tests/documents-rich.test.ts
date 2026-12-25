// The richer parts of a document page: markup an author writes, the property
// table, diagrams and the block text an agent gets for each.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { blockSource } from "@/lib/documents/blocks";
import { FAILED_LABEL, MAX_DIAGRAM_CHARS } from "@/lib/documents/diagrams";
import { keptStyle } from "@/lib/documents/markup";
import { documentTree, renderDocumentPage } from "@/lib/documents/render";

const enc = new TextEncoder();
const tree = (md: string) => documentTree(enc.encode(md), "doc.md");
const html = (md: string): string => tree(md).html;
const page = (md: string): string => renderDocumentPage(enc.encode(md), "doc.md");
const ROOT = "[data-birta-doc]";

// A page with a diagram asks for its script at the product's own address.
const savedBase = process.env.BETTER_AUTH_URL;
beforeAll(() => {
  process.env.BETTER_AUTH_URL = "https://birta.test";
});
afterAll(() => {
  if (savedBase === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = savedBase;
});

describe("markup in a document", () => {
  test("text markup, collapsible blocks and merged cells are drawn", () => {
    const out = html(
      [
        "Press <kbd>Cmd</kbd> + <kbd>K</kbd>, see <mark>risks</mark> and <abbr title=\"Monthly\">MRR</abbr><sup>1</sup>.",
        "",
        "<details open>",
        "<summary>Errors (14)</summary>",
        "",
        "- nine",
        "- five",
        "",
        "</details>",
        "",
        "<table><tr><td rowspan=\"2\" align=\"right\">a</td><td colspan=\"2\">b</td></tr></table>",
        "",
      ].join("\n"),
    );
    expect(out).toContain("<kbd>Cmd</kbd>");
    expect(out).toContain("<mark>risks</mark>");
    expect(out).toContain('<abbr title="Monthly">MRR</abbr>');
    expect(out).toContain("<details open>");
    expect(out).toContain("<summary>Errors (14)</summary>");
    // Markdown between the tags, across blank lines, is drawn as markdown.
    expect(out).toMatch(/<li[^>]*>nine<\/li>/);
    expect(out).toMatch(/<td rowspan="2" align="right"[^>]*>a<\/td>/);
    expect(out).toContain('colspan="2"');
  });

  test("what runs, frames, styles or takes input goes with its content", () => {
    const out = html(
      [
        "<div>keep <script>alert(1)</script><style>body{}</style><form><input value=x><button>go</button></form>",
        "<iframe src=\"https://x.test\">inner</iframe><object>obj</object><noscript>ns</noscript><template>tp</template></div>",
        "",
      ].join("\n"),
    );
    for (const gone of ["alert", "body{}", "<form", "<input", "go</", "iframe", "inner", "obj", "ns<", "tp"]) {
      expect(out).not.toContain(gone);
    }
    expect(out).toContain("keep");
  });

  test("classes and event handlers go, the tag and its permitted attributes stay", () => {
    const out = html('<p class="x" onclick="evil()" title="hint" id="here" style="color:red">t</p>\n');
    expect(out).not.toContain("class=");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("evil");
    expect(out).toContain('title="hint"');
    expect(out).toContain('id="here"');
    expect(out).toContain('style="color:red"');
  });

  test("unknown tags give up their tags and keep their text; comments go", () => {
    const out = html("<custom-thing>inside</custom-thing> <!-- secret -->\n");
    expect(out).toContain("inside");
    expect(out).not.toContain("custom-thing");
    expect(out).not.toContain("secret");
  });

  test("a link with a script address keeps its text; a picture with one is not shown", () => {
    const out = html('<a href="javascript:alert(1)">text</a> <img src="javascript:x" alt="pic">\n');
    expect(out).toContain(">text</a>");
    expect(out).not.toContain("javascript");
    expect(out).not.toContain("<img");
  });

  test("a picture keeps the size its author gave", () => {
    expect(html('<img src="a.png" width="200" height="50">\n')).toContain('style="aspect-ratio:200/50"');
    expect(html('<img src="a.png" height="50">\n')).toContain('style="height:50px"');
  });

  test("a link opening a new tab gets no hold on the page", () => {
    expect(html('<a href="https://x.test" target="_blank">x</a>\n')).toContain('rel="noopener noreferrer"');
  });

  test("style that would take content out of its place is dropped, the rest stays", () => {
    expect(keptStyle("color:red;position:fixed;top:0;z-index:9;transform:scale(2);margin:-10px")).toBe("color:red");
    expect(keptStyle("position:relative;margin:0 4px;background:url(javascript:x)")).toBe("position:relative;margin:0 4px");
    expect(keptStyle("position:absolute")).toBeNull();
    // Escapes, comments, variables and computed margins could slip past the checks.
    expect(keptStyle("posit\\ion:fixed;color:red")).toBe("color:red");
    expect(keptStyle("position/**/:fixed")).toBeNull();
    expect(keptStyle("position:var(--p)")).toBeNull();
    expect(keptStyle("position:fixed !important")).toBeNull();
    expect(keptStyle("margin:calc(0px - 40px)")).toBeNull();
    expect(keptStyle("position:sticky;position:relative")).toBe("position:relative");
    // A vendor's spelling of a shift is a shift; a minimum width could push past the screen.
    expect(keptStyle("-webkit-transform:translateY(-400px);color:red")).toBe("color:red");
    expect(keptStyle("-webkit-margin-before:-40px;min-width:2000px;width:100vw")).toBe("width:100vw");
  });

  test("markup can never forge the mark that tells markdown from it", () => {
    // A made-up data attribute is not on the list, whatever it is called.
    const out = html('<p data-birta-block="" data-birta-md0123456789abcdef="">x</p>\n');
    expect(out).not.toContain("data-birta-md");
  });

  test("a heading written as markup titles the tab and gets an anchor", () => {
    const out = page("<h2>Plan &amp; risks</h2>\n\ntext\n");
    expect(out).toContain("<title>Plan &amp; risks</title>");
    expect(out).toMatch(/<h2 [^>]*id="plan-risks"/);
    // An anchor name the author set stays the one the author's links point at.
    expect(html('<h2 id="custom">Custom anchor</h2>\n\n[go](#custom)\n')).toMatch(/<h2 id="custom"/);
  });

  test("broken markup never breaks the page", () => {
    const out = html("para <b>open\n\nnext para</i>\n\n<div>never closed\n\n# Later\n");
    expect(out).toContain("next para");
    expect(out).toContain("Later");
  });

  test("a tag left open ends with its paragraph; a comment left open shows as text", () => {
    const out = html("Para with <b>unclosed bold\ncontinues.\n\nNext paragraph.\n\n<!-- unclosed comment\n");
    expect(out).toContain("continues.</b></p>");
    expect(out).toContain('<p data-birta-block="">Next paragraph.</p>');
    expect(out).toContain("&#x3C;!-- unclosed comment");
  });

  test("a tag left open inside emphasis, as <b/>, or in a list item stays in its line", () => {
    for (const md of ["*<b>bold in em*\n\nnext para\n", "[<b>in link](https://x.test)\n\nnext para\n", "a <b/> b\n\nnext para\n"]) {
      expect(html(md)).toContain('<p data-birta-block="">next para</p>');
    }
    const list = html("- <b>item\n  - child\n");
    expect(list).toMatch(/<b>item\s*<\/b>/);
    expect(list).not.toMatch(/<b>\s*<li[^>]*>child/);
    expect(list).toMatch(/<li[^>]*>child<\/li>/);
  });

  test("a tag left open in a list item or cell written in HTML ends with it", () => {
    const list = html("<ul><li>one <em>open</li><li>two<ul><li>inner <b>x</li></ul></li></ul>\n\nafter\n");
    expect(list).toContain('<li data-birta-block="">one <em>open</em></li>');
    expect(list).toMatch(/<li data-birta-block="">two<ul><li data-birta-block="">inner <b>x<\/b><\/li><\/ul><\/li>/);
    expect(list).toContain('<p data-birta-block="">after</p>');
    const table = html("<table><tr><td><i>open<td>next</tr></table>\n\nafter\n");
    expect(table).toMatch(/<td[^>]*><i>open<\/i><\/td><td[^>]*>next<\/td>/);
  });

  test("an image in the line neither ends a tag left open nor keeps it from closing", () => {
    expect(html("![i](https://x.test/i.png) <b>bold\n\nnext para\n")).toContain('<p data-birta-block="">next para</p>');
    const list = html("- ![i](https://x.test/i.png) <i>it\n- second\n\nlast\n");
    expect(list).toMatch(/<li[^>]*>second<\/li>/);
    expect(list).toContain('<p data-birta-block="">last</p>');
  });

  test("an HTML paragraph ended by a block start closes what it opened", () => {
    const out = html("<p>a <b>x<ul><li>y</li></ul>\n\nafter\n");
    expect(out).toContain('<p data-birta-block="">after</p>');
    expect(out).not.toMatch(/<b>\s*<ul/);
  });

  test("a spacer paragraph of no-break space stays", () => {
    expect(html("a\n\n&nbsp;\n\nb\n")).toMatch(/<p data-birta-block="">\u00a0<\/p>|<p data-birta-block="">&#xA0;<\/p>|<p data-birta-block="">&nbsp;<\/p>/);
  });

  test("a line left empty by removed markup is no block", () => {
    const out = html("<noscript>ns</noscript><template>tt</template><meta name=\"x\" content=\"y\">\n\nnext\n");
    expect(out).not.toContain('<p data-birta-block=""></p>');
  });
});

describe("blocks inside an insertion", () => {
  test("markdown inside an insertion is its own block, with its own source", () => {
    const md = "<details>\n<summary>More</summary>\n\nInner **para**.\n\n</details>\n";
    const doc = tree(md);
    expect(doc.html).toContain('<p data-birta-block="">Inner');
    expect(doc.html).not.toContain('<summary data-birta-block');
    expect(blockSource(doc, `${ROOT} > details:nth-of-type(1) > p:nth-of-type(1)`)).toBe("Inner **para**.");
  });

  test("a block written as markup gives the whole insertion as its source", () => {
    const md = "intro\n\n<table>\n<tr><td>a</td></tr>\n</table>\n\nafter\n";
    const doc = tree(md);
    const source = blockSource(doc, `${ROOT} > table:nth-of-type(1) > tbody:nth-of-type(1) > tr:nth-of-type(1)`);
    expect(source).toBe("<table>\n<tr><td>a</td></tr>\n</table>");
  });

  test("closing a tag the author left open does not stretch the insertion's source", () => {
    const list = "<ul><li>one <i>open</li><li>two</li></ul>";
    const doc = tree(`intro\n\n${list}\n\n<div><p>p <u>open</p><p>next</p></div>\n\nafter\n`);
    expect(blockSource(doc, `${ROOT} > ul:nth-of-type(1) > li:nth-of-type(2)`)).toBe(list);
    expect(blockSource(doc, `${ROOT} > div:nth-of-type(1) > p:nth-of-type(2)`)).toBe("<div><p>p <u>open</p><p>next</p></div>");
  });

  test("a paragraph a block ends keeps its whole source after its tags are closed", () => {
    const doc = tree("<p>a <b>x<div>y</div>\n\nafter\n");
    expect(blockSource(doc, `${ROOT} > p:nth-of-type(1)`)).toBe("<p>a <b>x");
    expect(blockSource(doc, `${ROOT} > div:nth-of-type(1)`)).toBe("<div>y</div>");
  });

  test("an insertion inside a quote or a list item gets its source with the prefixes", () => {
    const quoted = tree("> <ul><li>one <i>open</li>\n> <li>two</li></ul>\n\nafter\n");
    expect(blockSource(quoted, `${ROOT} > blockquote:nth-of-type(1) > ul:nth-of-type(1) > li:nth-of-type(2)`))
      .toBe("<ul><li>one <i>open</li>\n> <li>two</li></ul>");
    const nested = tree("- item\n\n  <ul><li>one <i>open</li>\n  <li>two</li></ul>\n\nafter\n");
    expect(blockSource(nested, `${ROOT} > ul:nth-of-type(1) > li:nth-of-type(1) > ul:nth-of-type(1) > li:nth-of-type(2)`))
      .toBe("<ul><li>one <i>open</li>\n  <li>two</li></ul>");
  });

  test("a nested list ends a tag left open in the text of an item written in HTML", () => {
    const out = html("<ul><li>outer <b>bold<ul><li>inner</li></ul></li><li>next</li></ul>\n");
    expect(out).toContain("outer <b>bold</b><ul>");
    expect(out).toContain('<li data-birta-block="">inner</li>');
  });

  test("a block on the next line keeps the source of the paragraph it ends", () => {
    expect(blockSource(tree("<p>a <b>x\n<div>y</div>\n"), `${ROOT} > p:nth-of-type(1)`)).toBe("<p>a <b>x\n");
    const quoted = tree("> <p>a <b>x\n> <div>y</div>\n");
    expect(blockSource(quoted, `${ROOT} > blockquote:nth-of-type(1) > p:nth-of-type(1)`)).toBe("<p>a <b>x\n> ");
    const listed = tree("- x\n\n  <p>a <b>x\n  <div>y</div>\n");
    expect(listed.html).not.toContain("<p></p>");
    expect(blockSource(listed, `${ROOT} > ul:nth-of-type(1) > li:nth-of-type(1) > p:nth-of-type(2)`)).toBe("<p>a <b>x\n  ");
  });

  test("a link around a block in an item or a cell stays a link", () => {
    expect(html('<ul><li><a href="https://x.io"><div>card</div></a></li></ul>\n')).toMatch(/<a href="https:\/\/x\.io"><div>card<\/div><\/a>/);
    expect(html('<table><tr><td><a href="https://x.io"><p>cell</p></a></td></tr></table>\n')).toMatch(/<a href="https:\/\/x\.io"><p data-birta-block="">cell<\/p><\/a>/);
  });

  test("a tag the author closed around text and a block in an item keeps wrapping both", () => {
    const out = html('<ul><li><a href="https://x.io">title <div>desc</div></a></li></ul>\n\n<ul><li><b>text <div>inner</div></b></li></ul>\n');
    expect(out).toMatch(/<a href="https:\/\/x\.io">title <div>desc<\/div><\/a>/);
    expect(out).toContain("<b>text <div>inner</div></b>");
    expect(html('<ul><li><b>x <a href="https://x.io"><div>card</div></a></b></li></ul>\n')).toMatch(/<a href="https:\/\/x\.io"><div>card<\/div><\/a>/);
    // A tag the author closed inside one left open keeps the block too.
    expect(html("<ul><li><i>x <b>y <div>z</div></b> tail</li></ul>\n")).toContain("<i>x <b>y <div>z</div></b> tail</i>");
  });

  test("a tag opened inside one the author closed still ends with the item", () => {
    const nested = html("<ul><li><i>x <b>y <u>w <div>z</div></b> tail</li><li>next</li></ul>\n\nafter para\n");
    expect(nested).toContain("<b>y <u>w </u><div>z</div></b>");
    const crossed = html("<ul><li><b>y <u>w</b> tail</li><li>next</li></ul>\n\nafter para\n");
    expect(crossed).toContain("<u> tail</u></li>");
    for (const out of [nested, crossed]) {
      expect(out).toContain('<li data-birta-block="">next</li>');
      expect(out).toContain('<p data-birta-block="">after para</p>');
      expect(out).not.toContain("<u><p>");
    }
  });

  test("a tag opened inside one the author closed ends with its markdown line", () => {
    const para = html("M1 <b>b <u>u</b> tail\n\nafter para\n");
    expect(para).toContain("<u> tail</u></p>");
    const item = html("- M2 <b>b <i>i</b> tail\n- next\n\nafter para\n");
    expect(item).toContain("<i> tail</i></li>");
    for (const out of [para, item]) {
      expect(out).toContain('<p data-birta-block="">after para</p>');
      expect(out).not.toMatch(/<\/(?:p|li)><(?:u|i)>/);
    }
  });

  test("a new item ends a tag left open in a paragraph of the item before it", () => {
    expect(html("<ul><li><p>x <i>y<li>z</ul>\n")).toContain('<li data-birta-block="">z</li>');
  });

  test("text inside a listed block belongs to that block, not to the markup around it", () => {
    const out = html("<table><tr><td>Alpha cell</td></tr></table>\n\n> <div>quoted text</div>\n");
    expect(out).toContain('<tr data-birta-block=""><td>Alpha cell</td>');
    expect(out).toMatch(/<div>quoted text<\/div>/);
  });

  test("loose text of an insertion makes its holder a block", () => {
    const md = '<div align="center">Centered <b>text</b></div>\n';
    const doc = tree(md);
    expect(doc.html).toMatch(/<div align="center" data-birta-block="">/);
    expect(blockSource(doc, `${ROOT} > div:nth-of-type(1)`)).toBe('<div align="center">Centered <b>text</b></div>');
  });
});

describe("property table", () => {
  const META = [
    "---",
    "title: Billing move",
    "draft: true",
    "archived: false",
    "severity: 2",
    "updated: 2026-10-21",
    'quoted: "2026-10-21"',
    "pr: https://github.com/birta/app/pull/412",
    "tags: [billing, q4]",
    "deadline:",
    "reviewers:",
    "  - name: Kim",
    "    role: finance",
    "  - name: Timur",
    "    since: 2026-09-01",
    "owner:",
    "  team: platform",
    "---",
    "# Body",
    "",
  ].join("\n");

  test("each field is a row of its kind, collapsed into one row of chips", () => {
    const out = html(META);
    expect(out).toContain('<details class="props">');
    expect(out).not.toContain("<details class=\"props\" open");
    for (const [name, kind] of [
      ["title", "text"], ["draft", "bool"], ["archived", "bool"], ["severity", "number"],
      ["updated", "date"], ["quoted", "text"], ["pr", "link"], ["tags", "list"],
      ["deadline", "empty"], ["reviewers", "nested"], ["owner", "nested"],
    ]) {
      expect(out).toMatch(new RegExp(`data-birta-prop-kind="${kind}"[^>]*>.*?<th scope="row">${name}</th>`));
    }
    const peek = /<span class="props-peek">(.*?)<\/span><svg class="props-sign"/.exec(out)?.[1] ?? "";
    // "yes" shows its name, "no" and empty values do not show, a link drops its scheme.
    expect(peek).toContain("<span>draft</span>");
    expect(peek).not.toContain("archived");
    expect(peek).not.toContain("deadline");
    expect(peek).toContain("<span>github.com/birta/app/pull/412</span>");
    expect(peek).toContain("<span>billing, q4</span>");
    expect(peek).toContain("<span>reviewers</span>");
  });

  test("a list of records is a table whose columns are their fields", () => {
    const out = html(META);
    expect(out).toContain("<thead><tr><th>name</th><th>role</th><th>since</th></tr></thead>");
    expect(out).toContain("<tr><td>Timur</td><td></td><td>2026-09-01</td></tr>");
    expect(out).toContain('<dl class="prop-pairs"><dt>team</dt><dd>platform</dd></dl>');
  });

  test("a row's source is its field line and its value lines", () => {
    const doc = tree(META);
    const row = (n: number) => `${ROOT} > details:nth-of-type(1) > table:nth-of-type(1) > tbody:nth-of-type(1) > tr:nth-of-type(${n})`;
    expect(blockSource(doc, row(1))).toBe("title: Billing move");
    expect(blockSource(doc, row(10))).toBe(
      "reviewers:\n  - name: Kim\n    role: finance\n  - name: Timur\n    since: 2026-09-01",
    );
  });

  test("a block that is not fields shows as code; an empty one shows nothing", () => {
    const broken = tree("---\na: 1\na: 2\n---\ntext\n");
    expect(broken.html).toContain('<pre class="props-raw" data-birta-block=""><code>a: 1\na: 2</code></pre>');
    expect(blockSource(broken, `${ROOT} > pre:nth-of-type(1)`)).toBe("a: 1\na: 2");
    expect(html("---\n- one\n---\ntext\n")).toContain('class="props-raw"');
    const empty = html("---\n# only a comment\n---\ntext\n");
    expect(empty).not.toContain("props");
    expect(empty).not.toContain("only a comment");
  });

  test("an empty collapsed row names every field instead", () => {
    const out = html("---\noff: false\nnone:\n---\n");
    expect(out).toMatch(/<span class="props-peek">.*<span>off<\/span>.*<span>none<\/span>/);
  });
});

describe("diagrams", () => {
  test("a mermaid block becomes a diagram's place, whatever the case of its label", () => {
    const doc = tree("# Flow\n\n```Mermaid\ngraph TD\n  A-->B\n```\n");
    expect(doc.html).toMatch(/<figure (?=[^>]*data-birta-block="")(?=[^>]*data-birta-diagram="")/);
    expect(doc.html).toContain(FAILED_LABEL);
    expect(doc.html).toContain("<code>graph TD\n  A-->B</code>");
    expect(blockSource(doc, `${ROOT} > figure:nth-of-type(1)`)).toBe("graph TD\n  A-->B");
  });

  test("only a page with a diagram loads the drawing script", () => {
    expect(page("```mermaid\ngraph TD\n```\n")).toContain('<script src="https://birta.test/api/document-page/diagrams.js" defer></script>');
    expect(page("```js\nx\n```\n")).not.toContain("diagrams.js");
    // A diagram already past the limit has nothing left to draw.
    const long = `\`\`\`mermaid\ngraph TD\n${"A-->B\n".repeat(MAX_DIAGRAM_CHARS / 6 + 1)}\`\`\`\n`;
    expect(page(long)).not.toContain("diagrams.js");
  });

  test("an empty diagram shows nothing; one past the limit fails at once", () => {
    expect(html("```mermaid\n\n```\n")).not.toContain("figure");
    const long = `\`\`\`mermaid\ngraph TD\n${"A-->B\n".repeat(MAX_DIAGRAM_CHARS / 6 + 1)}\`\`\`\n`;
    expect(html(long)).toContain('data-birta-diagram="failed"');
  });

  test("a diagram in a quote gives its source without the closing fence", () => {
    const doc = tree("> ```mermaid\n> graph TD\n> ```\n");
    expect(blockSource(doc, `${ROOT} > blockquote:nth-of-type(1) > figure:nth-of-type(1)`)).toBe("> graph TD");
  });

  test("other code blocks stay code", () => {
    expect(html("```js\nconst x = 1;\n```\n")).toContain('<pre data-birta-block=""><code class="language-js">');
  });
});
