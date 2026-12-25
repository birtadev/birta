// The Text tab of the new-remark window : the new text is typed
// into a box in the window and tried on the element, and a click on the element itself
// lands in the open tab's main field.

import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import { allInRoot, clickAt, inRoot, openStage, press, show, STRINGS, tick, typeIn, type Stage } from "./helpers/review-stage";

const releaseDom = borrowDom("https://version.pages.example/");

let stage: Stage | null = null;

afterEach(() => {
  stage?.teardown();
  stage = null;
});

afterAll(() => releaseDom());

const PAGE =
  '<main><h1 style="text-transform: uppercase">Ceramics <a href="/shop">by hand</a></h1><p>Sub</p>' +
  '<section><p>Inside</p><img src="/pot.png" alt="Pot"></section></main>';

/** Mount the widget on a page and open a new remark on the element a selector names. */
async function remarkOn(selector: string, html = PAGE): Promise<Stage> {
  const s = await openStage(html);
  stage = s;
  show(s);
  return pick(s, selector);
}

/** A click on the page where an element stands. */
async function pick(s: Stage, selector: string): Promise<Stage> {
  s.pointAt(document.querySelector(selector));
  clickAt(inRoot(s.root, ".catch"));
  await tick();
  return s;
}

function tab(s: Stage, name: string): HTMLButtonElement {
  const found = allInRoot<HTMLButtonElement>(s.root, ".pop .tab").find((t) => t.firstChild?.textContent === name);
  if (!found) throw new Error(`no ${name} tab`);
  return found;
}

function activeTab(s: Stage): string {
  return inRoot(s.root, ".pop .tab.on").firstChild?.textContent ?? "";
}

/** The box of the new text. */
function box(s: Stage): HTMLTextAreaElement {
  return inRoot<HTMLTextAreaElement>(s.root, ".tp textarea");
}

function restore(s: Stage): HTMLButtonElement {
  return inRoot<HTMLButtonElement>(s.root, ".tp button.rs");
}

function marked(s: Stage): boolean {
  return Boolean(tab(s, STRINGS.ui.tabText).querySelector(".mk")?.classList.contains("dot"));
}

function sendButton(s: Stage): HTMLButtonElement {
  return inRoot<HTMLButtonElement>(s.root, ".pop .row button.go");
}

function posts(s: Stage): { body: unknown }[] {
  return s.calls.filter((call) => call.method === "POST" && call.url.endsWith("/threads"));
}

describe("the box of the new text", () => {
  test("opens on the initial text with the focus at its end, and no caption of the old one", async () => {
    const s = await remarkOn("h1");
    tab(s, STRINGS.ui.tabText).click();
    const field = box(s);
    // In its written case: the capitals are the page's styling, not the text.
    expect(field.value).toBe("Ceramics by hand");
    expect(field.placeholder).toBe(STRINGS.ui.newText);
    expect(s.root.activeElement).toBe(field);
    expect(field.selectionStart).toBe(field.value.length);
    expect(s.root.querySelector(".tp .was")).toBeNull();
    expect(restore(s).style.display).toBe("none");
    expect(document.querySelector("h1")!.hasAttribute("contenteditable")).toBe(false);
  });

  test("typing tries the text on the element and marks the tab; an empty box shows the initial text", async () => {
    const s = await remarkOn("p");
    const p = document.querySelector("p")!;
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "  Subtitle  ");
    expect(p.textContent).toBe("Subtitle");
    expect(marked(s)).toBe(true);
    expect(sendButton(s).disabled).toBe(false);

    typeIn(box(s), "  \n ");
    expect(p.textContent).toBe("Sub");
    expect(marked(s)).toBe(false);
    expect(sendButton(s).disabled).toBe(true);
    // Not the initial text, so the way back is there, an empty box included.
    expect(restore(s).style.display).toBe("");
  });

  test("Restore brings the initial text back to box and element, and the focus to the box", async () => {
    const s = await remarkOn("h1");
    const h1 = document.querySelector("h1")!;
    const link = h1.querySelector("a");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "");
    restore(s).click();
    expect(box(s).value).toBe("Ceramics by hand");
    expect(h1.querySelector("a")).toBe(link);
    expect(restore(s).style.display).toBe("none");
    expect(marked(s)).toBe(false);
    expect(s.root.activeElement).toBe(box(s));

    // Typed back by hand to the very text, the way back is not offered.
    typeIn(box(s), "Handmade");
    typeIn(box(s), "Ceramics by hand");
    expect(restore(s).style.display).toBe("none");
  });

  test("leaving the tab keeps box and try-on; coming back puts the focus at the end", async () => {
    const s = await remarkOn("p");
    const p = document.querySelector("p")!;
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Subtitle");
    tab(s, STRINGS.ui.tabStyle).click();
    expect(p.textContent).toBe("Subtitle");
    press("Tab");
    press("Tab");
    expect(activeTab(s)).toBe(STRINGS.ui.tabText);
    expect(box(s).value).toBe("Subtitle");
    expect(s.root.activeElement).toBe(box(s));
  });

  test("a sent text goes as the change, and the page gets its own nodes back", async () => {
    const s = await remarkOn("h1");
    const h1 = document.querySelector("h1")!;
    const link = h1.querySelector("a");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Handmade");
    expect(press("Enter").defaultPrevented).toBe(true);
    await tick();
    await tick();
    expect(posts(s)[0]?.body).toMatchObject({ body: "", change: { text: "Handmade" } });
    expect(s.root.querySelector(".pop")).toBeNull();
    expect(h1.querySelector("a")).toBe(link);
  });

  test("a page that re-renders the element meanwhile keeps its own nodes", async () => {
    const s = await remarkOn("p");
    const p = document.querySelector("p")!;
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Try");
    expect(p.textContent).toBe("Try");
    // The page's own script puts its next render in place of the try-on.
    p.replaceChildren(document.createTextNode("Rendered"));
    typeIn(box(s), "Try more");
    expect(p.textContent).toBe("Try more");
    p.replaceChildren(document.createTextNode("Rendered again"));
    restore(s).click();
    expect(p.textContent).toBe("Rendered again");
  });

  test("a node the page adds beside the try-on stays, and the typed text leaves with the try-on", async () => {
    const s = await remarkOn("p");
    const p = document.querySelector("p")!;
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Typed");
    const badge = document.createElement("span");
    badge.textContent = " [badge]";
    p.appendChild(badge);
    typeIn(box(s), "Typed 2");
    expect(p.textContent).toBe("Typed 2 [badge]");
    restore(s).click();
    expect(p.textContent).toBe("Sub [badge]");
  });

  test("Shift+Enter in a Style box does not turn the next phone send from the new text into a break", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabStyle).click();
    inRoot<HTMLInputElement>(s.root, '.pop input[type="text"]').focus();
    press("Enter", { shiftKey: true });
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "From a phone");
    const brk = new InputEvent("beforeinput", { inputType: "insertLineBreak", cancelable: true });
    box(s).dispatchEvent(brk);
    expect(brk.defaultPrevented).toBe(true);
    await tick();
    await tick();
    expect(posts(s)[0]?.body).toMatchObject({ change: { text: "From a phone" } });
  });

  test("Shift+Enter is a line break in the box, not a send", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Two");
    press("Enter", { shiftKey: true });
    const brk = new InputEvent("beforeinput", { inputType: "insertLineBreak", cancelable: true });
    box(s).dispatchEvent(brk);
    expect(brk.defaultPrevented).toBe(false);
    await tick();
    expect(posts(s)).toHaveLength(0);
  });

  test("a discard takes the try-on off and a new window starts from the initial text", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Subtitle");
    inRoot<HTMLButtonElement>(s.root, ".hd button.x").click();
    inRoot<HTMLButtonElement>(s.root, ".ask.dis button.yes").click();
    expect(document.querySelector("p")!.textContent).toBe("Sub");
    await pick(s, "p");
    tab(s, STRINGS.ui.tabText).click();
    expect(box(s).value).toBe("Sub");
  });

  test("a refusal stands under the buttons and the box keeps the text", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "A much longer subtitle");
    s.refuse("too_long");
    sendButton(s).click();
    await tick();
    await tick();
    expect(inRoot(s.root, ".pop .ft .err").textContent).toBe(STRINGS.errors.text_too_long);
    expect(activeTab(s)).toBe(STRINGS.ui.tabText);
    expect(box(s).value).toBe("A much longer subtitle");
  });

  test("while a send is in the air the box takes no typing", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Subtitle");
    const release = s.hold();
    sendButton(s).click();
    await tick();
    expect(box(s).readOnly).toBe(true);
    expect(restore(s).disabled).toBe(true);
    release();
    await tick();
  });
});

describe("a click on the window's own element", () => {
  test("lands in the open tab's main field on every tab, and opens nothing new", async () => {
    const s = await remarkOn("h1");
    const remark = inRoot<HTMLTextAreaElement>(s.root, ".pop textarea");
    document.querySelector<HTMLElement>("body")!.focus();
    await pick(s, "h1 a");
    expect(allInRoot(s.root, ".pop")).toHaveLength(1);
    expect(s.root.activeElement).toBe(remark);

    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Handmade");
    remark.focus();
    await pick(s, "h1");
    expect(activeTab(s)).toBe(STRINGS.ui.tabText);
    expect(s.root.activeElement).toBe(box(s));
    expect(s.root.querySelector(".ask.dis")).toBeNull();

    tab(s, STRINGS.ui.tabStyle).click();
    remark.focus();
    await pick(s, "h1");
    expect(s.root.activeElement).toBe(inRoot(s.root, '.sr input[type="text"], .sr select'));
    expect(posts(s)).toHaveLength(0);
  });

  test("a picture or a paragraph inside it is another element", async () => {
    const s = await remarkOn("section");
    typeIn(inRoot<HTMLTextAreaElement>(s.root, ".pop textarea"), "Words");
    await pick(s, "section img");
    // The window moves: unsent words ask first.
    expect(s.root.querySelector(".ask.dis")).not.toBeNull();
    inRoot<HTMLButtonElement>(s.root, ".ask.dis button.yes").click();
    await tick();
    expect(inRoot(s.root, ".pop .hd").textContent).toContain("Pot");
  });

  test("a block of its own inside it is another element too", async () => {
    const page = '<main><div id="card">Card text <em>here</em><div id="inner">Inner block</div></div></main>';
    const s = await remarkOn("#card", page);
    // A block inside takes the Text tab away, not only a paragraph or a picture.
    expect(allInRoot(s.root, ".pop .tab").map((t) => t.firstChild?.textContent)).not.toContain(STRINGS.ui.tabText);
    await pick(s, "#card em");
    expect(inRoot(s.root, ".pop .hd").textContent).toContain("Card text");
    await pick(s, "#inner");
    expect(inRoot(s.root, ".pop .hd").textContent).toContain("Inner block");
  });

  test("a press on the page never takes the focus out of the window", async () => {
    const s = await remarkOn("p");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
    inRoot(s.root, ".catch").dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  test("does nothing while a send is in the air or the question is up", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabText).click();
    typeIn(box(s), "Subtitle");
    inRoot<HTMLButtonElement>(s.root, ".hd button.x").click();
    const asked = s.root.activeElement;
    await pick(s, "p");
    expect(s.root.querySelector(".ask.dis")).not.toBeNull();
    expect(s.root.activeElement).toBe(asked);
    inRoot<HTMLButtonElement>(s.root, ".ask.dis button:not(.yes)").click();

    const release = s.hold();
    sendButton(s).click();
    await tick();
    inRoot<HTMLButtonElement>(s.root, ".pop .tab").focus();
    const before = s.root.activeElement;
    await pick(s, "p");
    expect(s.root.activeElement).toBe(before);
    release();
    await tick();
  });

  test("in a window without tabs it closes the window, as before", async () => {
    const doc = '<main data-birta-doc><figure data-birta-block><img src="/a.png"></figure></main>';
    const s = await remarkOn("figure", doc);
    expect(s.root.querySelector(".pop .tabs")).toBeNull();
    await pick(s, "figure");
    // Nothing typed: the window simply goes, and a fresh one opens on the same element.
    expect(allInRoot(s.root, ".pop")).toHaveLength(1);
    expect(s.root.querySelector(".pop .tabs")).toBeNull();
  });
});
