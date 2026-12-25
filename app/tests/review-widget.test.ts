// The script that goes onto a version's page.
//
// Two things are worth pinning down here. One: a pin is only as good as the address
// it was stored under, so the element addressing is exercised against a real DOM,
// round trip. Two: the page must stay exactly what a visitor gets — one element
// added, a closed shadow root, and nothing at all when the viewer has no access.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";

import { blockSource } from "@/lib/documents/blocks";
import { documentTree, renderDocumentPage } from "@/lib/documents/render";
import { injectReviewWidget, reviewWidgetSource } from "@/lib/review/asset";
import { safeVersionPath } from "@/lib/review/gate";

import { borrowDom } from "./helpers/dom";
import {
  inRoot,
  mountWidget,
  newRemark,
  openMenu,
  openStage,
  show,
  STRINGS,
  tick,
  typeIn,
  type Stage,
} from "./helpers/review-stage";

const releaseDom = borrowDom("https://version.pages.example/");

interface ElementIdentity {
  selectorOf: (el: Element) => string;
  elementFor: (selector: string) => Element | null;
  labelOf: (el: Element) => string;
  pickable: (el: Element) => Element | null;
}

/**
 * Load the addressing fragment on its own. It is a fragment rather than a module
 * because the browser gets it as plain script, so a test evaluates it the same way
 * the assembled widget does — inside one closure — and takes the functions out.
 */
function isElementIdentity(value: unknown): value is ElementIdentity {
  if (typeof value !== "object" || value === null) return false;
  return (
    "selectorOf" in value &&
    typeof value.selectorOf === "function" &&
    "elementFor" in value &&
    typeof value.elementFor === "function" &&
    "labelOf" in value &&
    typeof value.labelOf === "function" &&
    "pickable" in value &&
    typeof value.pickable === "function"
  );
}

function elementIdentity(): ElementIdentity {
  const source = reviewWidgetSource();
  const body = source.slice(source.indexOf("\n"), source.lastIndexOf("})();"));
  const loaded: unknown = new Function(`${body}\nreturn { selectorOf, elementFor, labelOf, pickable };`)();
  if (!isElementIdentity(loaded)) {
    throw new Error("the widget no longer exposes its element addressing");
  }
  return loaded;
}

describe("injection", () => {
  /** Inject into a UTF-8 page and read the result back, the way a browser would. */
  function inject(html: string, root = ""): string {
    // The page digest is checked on its own below; the splice is what these compare.
    return new TextDecoder()
      .decode(injectReviewWidget(new TextEncoder().encode(html), root))
      .replace(/ data-birta-page="[^"]*"/, "");
  }

  test("the tag carries a digest of the page as stored", () => {
    const html = "<html><body><h1>Hi</h1></body></html>";
    const out = new TextDecoder().decode(injectReviewWidget(new TextEncoder().encode(html)));
    const digest = createHash("sha256").update(html).digest("base64url");
    expect(out).toContain(`<script src="/_review/widget.js" data-birta-page="${digest}" defer></script>`);
  });

  test("the widget goes in just before the page closes", () => {
    expect(inject("<html><body><h1>Hi</h1></body></html>")).toBe(
      '<html><body><h1>Hi</h1><script src="/_review/widget.js" defer></script></body></html>',
    );
  });

  test("on an instance of one address the tag names the root it calls under", () => {
    expect(inject("<body></body>", "/s/cake/~k")).toBe(
      '<body><script src="/s/cake/~k/_review/widget.js" data-birta-root="/s/cake/~k" defer></script></body>',
    );
    expect(() => inject("<body></body>", '/s/"x')).toThrow();
  });

  test("a page written without a closing tag still gets it", () => {
    expect(inject("<h1>Hi</h1>")).toBe('<h1>Hi</h1><script src="/_review/widget.js" defer></script>');
  });

  test("the last body close is the one used, whatever its case or spacing", () => {
    // Two literal closing tags: the first is what a page carrying markup in a comment
    // looks like, and taking it would put the widget above half the document.
    const out = inject("<body>a<!-- </body> -->b</BODY >");
    expect(out).toBe('<body>a<!-- </body> -->b<script src="/_review/widget.js" defer></script></BODY >');
  });

  test("a control byte is not mistaken for the closing tag", () => {
    // Case folding applies to letters only. Folding every byte would make 0x1C read
    // as "<" and 0x0F as "/", so this sequence would splice the widget mid-page.
    const page = Uint8Array.from([0x1c, 0x0f, 0x62, 0x6f, 0x64, 0x79, 0x3e, 0x21]);
    const out = injectReviewWidget(page);
    expect([...out.subarray(0, 8)]).toEqual([...page]);
  });

  test("a character that grows when lowercased does not shift the splice", () => {
    // U+0130 lowercases to two code points, so measuring on a lowercased copy and
    // cutting the original would land the tag inside the closing tag and leave
    // "ody>" as visible text on the owner's page.
    expect(inject("<html><body><h1>\u0130stanbul</h1></body></html>")).toBe(
      '<html><body><h1>\u0130stanbul</h1><script src="/_review/widget.js" defer></script></body></html>',
    );
  });

  test("a page that is not UTF-8 comes back byte for byte", () => {
    // Decoding to inject would replace every byte the UTF-8 decoder does not
    // recognise — inside the page's own script literals as much as in its prose.
    const cyrillic = Uint8Array.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]); // windows-1251
    const ascii = new TextEncoder();
    const page = Uint8Array.from([
      ...ascii.encode("<html><body>"),
      ...cyrillic,
      ...ascii.encode("</body></html>"),
    ]);
    const out = injectReviewWidget(page);
    // The page's own bytes are exactly where they were, and the tag went in before
    // the closing tag rather than into the middle of them.
    expect([...out.subarray(12, 18)]).toEqual([...cyrillic]);
    expect(new TextDecoder().decode(out.subarray(18)).replace(/ data-birta-page="[^"]*"/, "")).toBe(
      '<script src="/_review/widget.js" defer></script></body></html>',
    );
  });
});

describe("the page a pin belongs to", () => {
  /** The widget's own pagePath(), evaluated against a given browser location. */
  function widgetPagePath(pathname: string, search: string): string {
    const source = reviewWidgetSource();
    const body = source.slice(source.indexOf("\n"), source.lastIndexOf("})();"));
    const read: unknown = new Function(
      "location",
      `${body}\nreturn pagePath();`,
    )({ pathname, search });
    return typeof read === "string" ? read : "";
  }

  // Two normalizations, one meaning: the widget decides which pins to draw from what
  // the browser shows, the server decides what to store and where to send the owner
  // back to. Disagree by one character and every pin silently stops rendering, with
  // nothing anywhere reporting a fault — so they are held to each other here.
  const PAGES: [string, string][] = [
    ["/", ""],
    ["/index.html", ""],
    ["/pricing/", ""],
    ["/pricing/index.html", ""],
    ["/pricing/index.html", "?from=email"],
    ["/about/team.html", ""],
  ];

  for (const [pathname, search] of PAGES) {
    test(`${pathname}${search} reads the same on both sides`, () => {
      expect(widgetPagePath(pathname, search)).toBe(safeVersionPath(`${pathname}${search}`));
    });
  }

  test("a folder's start document is filed under the folder, at either address", () => {
    const page = renderDocumentPage(new TextEncoder().encode("# Docs\n"), "docs/index.md", "/docs/");
    document.body.innerHTML = page.slice(page.indexOf("<main>"), page.indexOf("</body>"));
    try {
      expect(widgetPagePath("/docs/index.md", "?x=1")).toBe("/docs/?x=1");
      expect(safeVersionPath("/docs/?x=1")).toBe("/docs/?x=1");
    } finally {
      document.body.innerHTML = "";
    }
  });
});

describe("assembly", () => {
  test("the stylesheet is folded in and nothing is left to substitute", () => {
    const source = reviewWidgetSource();
    expect(source).not.toContain("__REVIEW_CSS__");
    expect(source).toContain(".menu");
    // One closure: the page's globals stay the page's.
    expect(source.startsWith(";(function () {")).toBe(true);
    expect(source.trimEnd().endsWith("})();")).toBe(true);
  });

  test("no two fragments declare the same top-level name", () => {
    // The fragments share one closure, so a function declared twice is silently the
    // later one everywhere — a second askRemove once took over message deletion.
    const dir = new URL("../lib/review/", import.meta.url);
    const seen = new Map<string, string>();
    for (const name of readdirSync(dir).filter((file) => file.endsWith(".js"))) {
      const text = readFileSync(new URL(name, dir), "utf8");
      for (const match of text.matchAll(/^(?:async function|function|let|const) ([A-Za-z_$][\w$]*)/gm)) {
        const declared = match[1] ?? "";
        expect(`${declared} in ${name}`).toBe(`${declared} in ${seen.get(declared) ?? name}`);
        seen.set(declared, name);
      }
    }
  });

  test("every source the widget is assembled from travels into the standalone build", () => {
    // The sources are read from disk at request time, so Next's tracing cannot see
    // them: they are listed by hand in next.config.ts. A fragment added to the widget
    // and forgotten there costs the whole widget on every version page, and only in a
    // production image — which is why the list is held to the directory here.
    const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
    // The one list, not the whole file: a source named anywhere else would read as
    // present here and still be missing from the image.
    const opens = config.indexOf("const REVIEW_WIDGET_TRACE_PATHS = [");
    expect(opens).toBeGreaterThan(-1);
    const listed = config.slice(opens, config.indexOf("]", opens));
    // And the list is carried by every route that serves the widget.
    for (const route of ["/api/preview", "/api/site", "/api/custom"]) {
      const at = config.indexOf(`"${route}": [`);
      expect(config.slice(at, config.indexOf("]", at))).toContain("...REVIEW_WIDGET_TRACE_PATHS");
    }
    const sources = readdirSync(new URL("../lib/review/", import.meta.url)).filter(
      (name) => name.endsWith(".js") || name.endsWith(".css"),
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const name of sources) expect(listed).toContain(`"./lib/review/${name}"`);
    // The same for its typecheck, which names the scripts one by one.
    const checked = readFileSync(new URL("../tsconfig.widget.json", import.meta.url), "utf8");
    for (const name of sources.filter((source) => source.endsWith(".js"))) {
      expect(checked).toContain(`"lib/review/${name}"`);
    }
  });
});

describe("element addressing", () => {
  let identity: ElementIdentity;

  beforeEach(() => {
    identity = elementIdentity();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** Store an element's address and read it back, as a pin does across a reload. */
  function roundTrip(el: Element): Element | null {
    return identity.elementFor(identity.selectorOf(el));
  }

  /** The first match, asserted present so the tests read without null noise. */
  function pick(selector: string): Element {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`nothing matches ${selector}`);
    return el;
  }

  test("a unique id is the address", () => {
    document.body.innerHTML = '<main><h1 id="lead">Ceramics</h1></main>';
    const el = pick("#lead");
    expect(identity.selectorOf(el)).toBe("#lead");
    expect(roundTrip(el)).toBe(el);
  });

  test("a test id is used when there is no id", () => {
    document.body.innerHTML = '<main><p data-testid="pitch">Handmade</p></main>';
    const el = pick("p");
    expect(identity.selectorOf(el)).toBe('[data-testid="pitch"]');
    expect(roundTrip(el)).toBe(el);
  });

  test("plain markup is addressed structurally, and siblings are told apart", () => {
    document.body.innerHTML = "<main><p>one</p><p>two</p><p>three</p></main>";
    const second = document.querySelectorAll("p")[1];
    if (!second) throw new Error("expected three paragraphs");
    expect(identity.selectorOf(second)).toContain("p:nth-of-type(2)");
    expect(roundTrip(second)).toBe(second);
  });

  test("an only child needs no index", () => {
    document.body.innerHTML = "<main><h1>Ceramics</h1></main>";
    const el = pick("h1");
    expect(identity.selectorOf(el)).not.toContain("nth-of-type");
    expect(roundTrip(el)).toBe(el);
  });

  test("an element that is gone resolves to nothing", () => {
    document.body.innerHTML = "<main><h1>Ceramics</h1></main>";
    const selector = identity.selectorOf(pick("h1"));
    document.body.innerHTML = "<main><h2>Ceramics</h2></main>";
    expect(identity.elementFor(selector)).toBeNull();
    expect(identity.elementFor("not a selector [")).toBeNull();
    expect(identity.elementFor("")).toBeNull();
  });

  test("an element inside a closed shadow root is addressed as its host", () => {
    document.body.innerHTML = '<div id="sealed"></div>';
    const root = pick("#sealed").attachShadow({ mode: "closed" });
    root.innerHTML = "<p>inside</p>";
    const inner = root.querySelector("p");
    if (!inner) throw new Error("expected a paragraph in the shadow root");
    // Nothing outside can re-enter a closed root, so a selector that walked into one
    // would store a pin that never comes back. The host is the deepest findable thing.
    expect(identity.selectorOf(inner)).toBe("#sealed");
    expect(identity.elementFor(identity.selectorOf(inner))).toBe(pick("#sealed"));
  });

  test("an element inside an open shadow root is addressed through its host", () => {
    document.body.innerHTML = '<div id="holder"></div>';
    const root = pick("#holder").attachShadow({ mode: "open" });
    root.innerHTML = "<span>x</span><p>inside</p>";
    const inner = root.querySelector("p");
    if (!inner) throw new Error("expected a paragraph in the shadow root");
    // A shadow root's own children have a parentNode but no parent ELEMENT; stopping
    // there would hand back an empty selector, which addresses nothing.
    expect(identity.selectorOf(inner)).toBe("#holder >>> p");
    expect(roundTrip(inner)).toBe(inner);
  });

  test("a label quotes what the element says, or what it stands for", () => {
    document.body.innerHTML =
      '<main><h1>Handmade   ceramics</h1><img alt="The wheel"><hr></main>';
    expect(identity.labelOf(pick("h1"))).toBe("h1 · «Handmade ceramics»");
    expect(identity.labelOf(pick("img"))).toBe("img · «The wheel»");
    expect(identity.labelOf(pick("hr"))).toBe("hr");
  });

  test("a long label is cut rather than carried whole", () => {
    document.body.innerHTML = `<main><p>${"a".repeat(200)}</p></main>`;
    const label = identity.labelOf(pick("p"));
    expect(label.endsWith("…»")).toBe(true);
    expect(label.length).toBeLessThan(80);
  });
});

describe("driving it", () => {
  // The version host, the hit-testing and the way back out all come from the shared
  // stage (tests/helpers/review-stage.ts). One fixture for every test that drives the
  // widget: a second copy of the strings is a copy that silently goes stale, and the
  // widget then renders `undefined` in whichever suite forgot to grow.
  let stage: Stage;

  beforeEach(async () => {
    stage = await openStage("<main><h1>Ceramics</h1><p>Sub</p></main>");
  });

  afterEach(() => stage.teardown());

  test("the page opens quiet: the folded menu with its count, no pins, no panel", () => {
    // Folded, the menu is the logo and the number of open threads.
    const menu = inRoot(stage.root, ".menu");
    expect(menu.classList.contains("open")).toBe(false);
    // Its visible "Tools" names it, so no separate label hides that word from a screen reader.
    expect(menu.querySelector(".logo .name")?.textContent).toBe("Tools");
    expect(menu.querySelector(".logo")?.hasAttribute("aria-label")).toBe(false);
    expect(menu.querySelector(".n")?.textContent).toBe("1");
    expect(stage.root.querySelector(".mdone")).toBeNull();
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(0);
    expect(stage.root.querySelector(".pop")).toBeNull();
  });

  test("the logo unfolds the menu into its parts, and Done folds it back", () => {
    openMenu(stage);
    const parts = [...stage.root.querySelectorAll(".menu .part")].map((el) => el.textContent);
    expect(parts).toEqual(["Comment", "Threads1", "Link"]);
    expect(inRoot(stage.root, ".menu .logo").getAttribute("aria-expanded")).toBe("true");

    // Unfolding turns show mode on: "Comment" is lit and the pins are up.
    expect(inRoot(stage.root, ".menu .part.comment").classList.contains("on")).toBe(true);
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(1);

    // "Comment" switches the mode off, and on again, without folding the menu.
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(0);
    expect(inRoot(stage.root, ".menu").classList.contains("open")).toBe(true);
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(1);

    // Done folds everything: the mode goes off with it.
    inRoot<HTMLButtonElement>(stage.root, ".mdone").click();
    expect(inRoot(stage.root, ".menu").classList.contains("open")).toBe(false);
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(0);
    expect(stage.root.querySelector(".mdone")).toBeNull();
  });

  test("Comment raises the pins, and a pin opens its thread", () => {
    show(stage);
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(1);
    expect(inRoot(stage.root, ".pin").textContent).toBe("1");

    inRoot<HTMLButtonElement>(stage.root, ".pin").click();
    const panel = inRoot(stage.root, ".pop");
    // The panel says which pin it belongs to, and carries the remark itself.
    expect(panel.querySelector(".hd .no")?.textContent).toBe("1");
    expect(panel.querySelector(".msg .body")?.textContent).toBe("Headline runs to three lines");
    // The element being talked about stays marked while the panel is up.
    expect(stage.root.querySelector(".anch")).not.toBeNull();
  });

  test("deleting asks inside the panel, not through the browser", () => {
    show(stage);
    inRoot<HTMLButtonElement>(stage.root, ".pin").click();
    inRoot<HTMLButtonElement>(stage.root, ".msg .act button.del").click();

    // A browser dialog would leave the page and answer in the browser's language;
    // the question is drawn where the remark is, with its own words.
    const ask = inRoot(stage.root, ".ask");
    expect(ask.querySelector(".q")?.textContent).toBe(STRINGS.ui.confirmThread);
    expect(stage.calls.filter((call) => call.method === "DELETE")).toHaveLength(0);

    inRoot<HTMLButtonElement>(stage.root, ".ask button:not(.yes)").click();
    expect(stage.root.querySelector(".ask")).toBeNull();
  });

  test("resolving reaches the server and takes the pin off the page", async () => {
    show(stage);
    inRoot<HTMLButtonElement>(stage.root, ".pin").click();
    inRoot<HTMLButtonElement>(stage.root, ".hd button.tog").click();
    await tick();

    const resolved = stage.calls.find((call) => call.url.includes("/resolve"));
    expect(resolved?.method).toBe("POST");
    expect(resolved?.body).toEqual({ resolved: true });
    // The switch follows the answer without reopening anything; the window stays on its
    // element, while the pin leaves — a resolved thread lives in the list of all threads.
    expect(inRoot(stage.root, ".hd button.tog").textContent).toBe(STRINGS.ui.reopen);
    expect(stage.root.querySelector(".pop")).not.toBeNull();
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(0);
    // Nothing open left to count: folded, the menu is the logo alone.
    inRoot<HTMLButtonElement>(stage.root, ".mdone").click();
    expect(stage.root.querySelector(".menu .n")).toBeNull();
  });

  test("a reply is sent, and the box empties for the next one", async () => {
    show(stage);
    inRoot<HTMLButtonElement>(stage.root, ".pin").click();

    const area = inRoot<HTMLTextAreaElement>(stage.root, ".pop textarea");
    const send = inRoot<HTMLButtonElement>(stage.root, ".row button.go");
    // Nothing to send is shown rather than refused.
    expect(send.disabled).toBe(true);
    typeIn(area, "And the subtitle too");
    expect(send.disabled).toBe(false);

    send.click();
    await tick();
    const posted = stage.calls.find((call) => call.url.includes("/messages"));
    expect(posted?.body).toEqual({ body: "And the subtitle too" });
    expect(area.value).toBe("");
  });

  test("a redraw brings in only the new pin; the ones standing keep still", async () => {
    show(stage);
    const pinOf = (n: string): HTMLElement | undefined =>
      [...stage.root.querySelectorAll<HTMLElement>(".pin")].find((el) => el.textContent === n);
    expect(pinOf("1")?.classList.contains("stay")).toBe(false);

    // A new remark redraws every pin: the one already up must not replay its entrance,
    // and the new one enters first in the wave rather than after the standing ones.
    const area = await newRemark(stage);
    typeIn(area, "And the subtitle too");
    inRoot<HTMLButtonElement>(stage.root, ".pop .row button.go").click();
    await tick();
    expect(stage.root.querySelectorAll(".pin")).toHaveLength(2);
    expect(pinOf("1")?.classList.contains("stay")).toBe(true);
    expect(pinOf("2")?.classList.contains("stay")).toBe(false);
    expect(pinOf("2")?.style.getPropertyValue("--i")).toBe("0");

    // Switching the mode off and on raises the pins afresh, so they all enter again.
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    expect(pinOf("1")?.classList.contains("stay")).toBe(false);
    expect(pinOf("2")?.classList.contains("stay")).toBe(false);
  });
});

describe("mounting", () => {
  const originalFetch = globalThis.fetch;

  /** Every page the widget has asked about, in the order it asked. */
  let asked: string[] = [];

  /**
   * Undo the mount under test: every one of them leaves the window listeners of a
   * widget that owns the exit key, and this file is not the last to run.
   */
  let unmount = (): void => {};

  /** Answer the widget's state call the way the version host would. */
  function serveState(ok: boolean): void {
    asked = [];
    globalThis.fetch = (async (url: string): Promise<Response> => {
      asked.push(String(url));
      return new Response(
        JSON.stringify({
          strings: {
            locale: "en",
            ui: { leave: "Leave a remark", picking: "Click an element", remarks: "Remarks", pick: "Click" },
            errors: {},
          },
          viewer: { name: "Maxim", guest: false, canResolve: true },
          openCount: 2,
          threads: [],
        }),
        { status: ok ? 200 : 401, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
  }

  /** Run the widget the way the browser does — sealed, as the page gets it. */
  async function run(): Promise<void> {
    const mount = await mountWidget({ sealed: true });
    const previous = unmount;
    unmount = () => {
      mount.teardown();
      previous();
    };
  }

  beforeEach(() => {
    document.body.innerHTML = "<main><h1>Ceramics</h1></main>";
  });

  afterEach(() => {
    unmount();
    unmount = () => {};
    globalThis.fetch = originalFetch;
    document.body.innerHTML = "";
  });

  test("the page gains one element, and it is sealed", async () => {
    serveState(true);
    await run();
    const mounted = document.querySelectorAll("[data-birta-review]");
    expect(mounted).toHaveLength(1);
    // Closed on purpose: the site cannot read or restyle anything the widget draws,
    // and the widget cannot be reached from the page's own scripts.
    expect(mounted[0]?.shadowRoot).toBeNull();
    // The site's own markup is untouched — this is still what a visitor would see.
    expect(document.querySelector("main")?.outerHTML).toBe("<main><h1>Ceramics</h1></main>");
  });

  test("without access nothing is added at all", async () => {
    serveState(false);
    await run();
    expect(document.querySelectorAll("[data-birta-review]")).toHaveLength(0);
  });

  test("a page changed in the browser asks again for that page's remarks", async () => {
    const asksFor = (page: string): number =>
      asked.filter((url) => url.includes(encodeURIComponent(page))).length;

    serveState(true);
    await run();
    expect(asksFor("/")).toBeGreaterThan(0);
    expect(asksFor("/pricing/")).toBe(0);

    // Only the current page's threads travel, so a site that routes in the browser has
    // to say so — otherwise it keeps showing the pins of the page it started on, which
    // is to say none of them.
    history.pushState({}, "", "/pricing/");
    await tick();
    const afterMove = asksFor("/pricing/");
    expect(afterMove).toBeGreaterThan(0);

    // And arriving at the same page again is not a reason to ask once more.
    history.pushState({}, "", "/pricing/");
    await tick();
    expect(asksFor("/pricing/")).toBe(afterMove);

    // The page the file started on, for whatever runs after it.
    history.pushState({}, "", "/");
  });
});

afterAll(() => releaseDom());

// A markdown document page: only the document's blocks are picked, the
// innermost one under the pointer, and a block is addressed by its place alone — the
// address the server resolves against the stored source.
describe("document page blocks", () => {
  let identity: ElementIdentity;
  const md = [
    "# Title",
    "",
    "1. loose item with **bold**",
    "",
    "   second paragraph",
    "",
    "- tight item",
    "",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "> quoted",
    "",
    "```",
    "code",
    "```",
  ].join("\n");

  beforeEach(() => {
    identity = elementIdentity();
    const html = renderDocumentPage(new TextEncoder().encode(md), "doc.md");
    document.body.innerHTML = html.slice(html.indexOf("<main>"), html.indexOf("</body>"));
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

  test("the innermost block under the pointer is what gets picked", () => {
    expect(identity.pickable(pick("strong"))).toBe(pick("ol li p"));
    expect(identity.pickable(pick("ul li"))).toBe(pick("ul li"));
    expect(identity.pickable(pick("tbody td"))).toBe(pick("tbody tr"));
    expect(identity.pickable(pick("pre code"))).toBe(pick("pre"));
    expect(identity.pickable(pick("blockquote p"))).toBe(pick("blockquote p"));
  });

  test("outside the blocks nothing is picked", () => {
    expect(identity.pickable(pick("table"))).toBeNull();
    expect(identity.pickable(pick("main"))).toBeNull();
  });

  test("a heading is addressed by place, not by its anchor", () => {
    const heading = pick("h1");
    expect(heading.id).toBe("title");
    const selector = identity.selectorOf(heading);
    expect(selector).toBe("[data-birta-doc] > h1:nth-of-type(1)");
    expect(identity.elementFor(selector)).toBe(heading);
  });

  test("every block's address resolves back to it, in the browser and against the source", () => {
    const tree = documentTree(new TextEncoder().encode(md), "doc.md");
    for (const el of Array.from(document.querySelectorAll("[data-birta-block]"))) {
      const selector = identity.selectorOf(el);
      expect(identity.elementFor(selector)).toBe(el);
      expect(blockSource(tree, selector)).not.toBeNull();
    }
    const second = identity.selectorOf(pick("ol li p:nth-of-type(2)"));
    expect(blockSource(tree, second)).toBe("second paragraph");
  });
});
