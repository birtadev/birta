// The tabs of the new-remark window and the element change they make:
// which tabs an element gets, the tab key, the style tried on, what is sent, and how a
// sent change reads in the thread. The Text tab has its own file.

import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import {
  allInRoot,
  clickAt,
  inRoot,
  openStage,
  press,
  show,
  STRINGS,
  tick,
  typeIn,
  type Stage,
} from "./helpers/review-stage";

const releaseDom = borrowDom("https://version.pages.example/");

let stage: Stage | null = null;

afterEach(() => {
  stage?.teardown();
  stage = null;
});

afterAll(() => releaseDom());

const PAGE = '<main><h1 style="font-size: 40px">Ceramics <a href="/shop">by hand</a></h1><p>Sub</p></main>';

/** Mount the widget on a page and open a new remark on the element a selector names. */
async function remarkOn(selector: string, html = PAGE, state: Record<string, unknown> = {}): Promise<Stage> {
  const s = await openStage(html, state);
  stage = s;
  show(s);
  s.pointAt(document.querySelector(selector));
  clickAt(inRoot(s.root, ".catch"));
  await tick();
  return s;
}

/** The names of the tabs the window shows, in order. */
function tabNames(s: Stage): string[] {
  return allInRoot(s.root, ".pop .tab").map((tab) => tab.firstChild?.textContent ?? "");
}

/** The tab that is up. */
function activeTab(s: Stage): string {
  return inRoot(s.root, ".pop .tab.on").firstChild?.textContent ?? "";
}

function tab(s: Stage, name: string): HTMLButtonElement {
  const found = allInRoot<HTMLButtonElement>(s.root, ".pop .tab").find((t) => t.firstChild?.textContent === name);
  if (!found) throw new Error(`no ${name} tab`);
  return found;
}

/** The text boxes of one property on the Style tab. */
function field(s: Stage, label: string): HTMLInputElement[] {
  const row = allInRoot(s.root, ".sr").find((r) => r.querySelector(".sl")?.textContent === label);
  if (!row) throw new Error(`no ${label} field`);
  return [...row.querySelectorAll<HTMLInputElement>('input[type="text"]')];
}

function styleRow(s: Stage, label: string): Element {
  const row = allInRoot(s.root, ".sr").find((r) => r.querySelector(".sl")?.textContent === label);
  if (!row) throw new Error(`no ${label} row`);
  return row;
}

/** Type into a field of the Style tab. */
function setValue(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Type a new text into the box of the Text tab. */
function rewrite(s: Stage, text: string): void {
  typeIn(inRoot<HTMLTextAreaElement>(s.root, ".tp textarea"), text);
}

function sendButton(s: Stage): HTMLButtonElement {
  return inRoot<HTMLButtonElement>(s.root, ".pop .row button.go");
}

/** The calls that opened a thread. */
function posts(s: Stage): { body: unknown }[] {
  return s.calls.filter((call) => call.method === "POST" && call.url.endsWith("/threads"));
}

describe("which tabs an element gets", () => {
  test("an element with its own text gets all three, opening on Remark", async () => {
    const s = await remarkOn("p");
    expect(tabNames(s)).toEqual([STRINGS.ui.tabRemark, STRINGS.ui.tabText, STRINGS.ui.tabStyle]);
    expect(activeTab(s)).toBe(STRINGS.ui.tabRemark);
    expect(inRoot<HTMLElement>(s.root, ".pop textarea").style.display).toBe("");
  });

  test("a picture and a block of paragraphs get no Text tab", async () => {
    const picture = await remarkOn("img", '<main><img src="/pot.png" alt="Pot"></main>');
    expect(tabNames(picture)).toEqual([STRINGS.ui.tabRemark, STRINGS.ui.tabStyle]);
    picture.teardown();
    stage = null;

    const block = await remarkOn("section", "<main><section><p>One</p><p>Two</p></section></main>");
    expect(tabNames(block)).toEqual([STRINGS.ui.tabRemark, STRINGS.ui.tabStyle]);
  });

  test("a document page gets no Style tab, and a window of Remark alone has no tab row", async () => {
    const doc = '<main data-birta-doc><p data-birta-block>Words</p><figure data-birta-block><img src="/a.png"></figure></main>';
    const words = await remarkOn("p", doc);
    expect(tabNames(words)).toEqual([STRINGS.ui.tabRemark, STRINGS.ui.tabText]);
    words.teardown();
    stage = null;

    const figure = await remarkOn("figure", doc);
    expect(figure.root.querySelector(".pop .tabs")).toBeNull();
    // Without tabs the key is the page's again, as before the feature.
    expect(press("Tab").defaultPrevented).toBe(false);
  });

  test("a thread window has no tabs and leaves the tab key alone", async () => {
    const s = await openStage(PAGE);
    stage = s;
    show(s);
    inRoot<HTMLButtonElement>(s.root, ".pin").click();
    await tick();
    expect(s.root.querySelector(".pop .tabs")).toBeNull();
    expect(press("Tab").defaultPrevented).toBe(false);
  });
});

describe("the tab key", () => {
  test("Tab and Shift+Tab go round the tabs", async () => {
    const s = await remarkOn("p");
    expect(press("Tab").defaultPrevented).toBe(true);
    expect(activeTab(s)).toBe(STRINGS.ui.tabText);
    press("Tab");
    expect(activeTab(s)).toBe(STRINGS.ui.tabStyle);
    press("Tab");
    expect(activeTab(s)).toBe(STRINGS.ui.tabRemark);
    press("Tab", { shiftKey: true });
    expect(activeTab(s)).toBe(STRINGS.ui.tabStyle);
  });

  test("a missing tab is skipped", async () => {
    const s = await remarkOn("img", '<main><img src="/pot.png" alt="Pot"></main>');
    press("Tab");
    expect(activeTab(s)).toBe(STRINGS.ui.tabStyle);
    press("Tab");
    expect(activeTab(s)).toBe(STRINGS.ui.tabRemark);
  });

  test("while the discard question is up, Tab is the question's and no tab changes", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabText).click();
    rewrite(s, "Subtitle");
    inRoot<HTMLButtonElement>(s.root, ".hd button.x").click();
    expect(s.root.querySelector(".ask.dis")).not.toBeNull();
    expect(press("Tab").defaultPrevented).toBe(false);
    expect(activeTab(s)).toBe(STRINGS.ui.tabText);
  });

  test("while a send is in the air, Tab does nothing at all", async () => {
    const s = await remarkOn("p");
    typeIn(inRoot<HTMLTextAreaElement>(s.root, ".pop textarea"), "Shorter");
    const release = s.hold();
    sendButton(s).click();
    await tick();
    expect(press("Tab").defaultPrevented).toBe(true);
    expect(activeTab(s)).toBe(STRINGS.ui.tabRemark);
    release();
    await tick();
  });
});

describe("the Style tab", () => {
  test("a field opens on the element's value, tries the new one on and sends only it", async () => {
    const s = await remarkOn("h1");
    const h1 = document.querySelector<HTMLElement>("h1")!;
    tab(s, STRINGS.ui.tabStyle).click();
    const [size] = field(s, "Font size");
    expect(size?.value).toBe("40px");
    const reset = styleRow(s, "Font size").querySelector<HTMLElement>("button.rs");
    expect(reset?.style.visibility).toBe("hidden");

    setValue(size!, "48");
    expect(h1.style.getPropertyValue("font-size")).toBe("48px");
    expect(h1.style.getPropertyPriority("font-size")).toBe("important");
    expect(reset?.style.visibility).toBe("");
    expect(tab(s, STRINGS.ui.tabStyle).querySelector(".mk")?.classList.contains("dot")).toBe(true);

    typeIn(inRoot<HTMLTextAreaElement>(s.root, ".pop textarea"), "Bigger");
    sendButton(s).click();
    await tick();
    await tick();
    expect(posts(s)[0]?.body).toMatchObject({
      body: "Bigger",
      change: { style: [{ name: "font-size", value: "48px" }] },
    });
    expect(h1.style.getPropertyValue("font-size")).toBe("40px");
    expect(h1.style.getPropertyPriority("font-size")).toBe("");
  });

  test("a value typed back to the old one is no change", async () => {
    const s = await remarkOn("h1");
    tab(s, STRINGS.ui.tabStyle).click();
    const [size] = field(s, "Font size");
    setValue(size!, "48px");
    setValue(size!, "40");
    expect(sendButton(s).disabled).toBe(true);
  });

  test("a value that will not do is marked, not applied, and stops the send", async () => {
    const s = await remarkOn("h1");
    const h1 = document.querySelector<HTMLElement>("h1")!;
    tab(s, STRINGS.ui.tabStyle).click();
    const [size] = field(s, "Font size");
    setValue(size!, "-4");
    expect(styleRow(s, "Font size").classList.contains("bad")).toBe(true);
    expect(tab(s, STRINGS.ui.tabStyle).querySelector(".mk")?.textContent).toBe("!");
    expect(h1.style.getPropertyValue("font-size")).toBe("40px");

    expect(sendButton(s).disabled).toBe(false);
    sendButton(s).click();
    await tick();
    expect(posts(s)).toHaveLength(0);
    expect(inRoot(s.root, ".pop .err").textContent).toBe(STRINGS.errors.bad_style);
  });

  test("a negative outer margin is a value like any other", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabStyle).click();
    const margin = field(s, "Margin");
    expect(margin).toHaveLength(4);
    margin.forEach((input, i) => setValue(input, i === 2 ? "-8" : "0"));
    expect(styleRow(s, "Margin").classList.contains("bad")).toBe(false);
    sendButton(s).click();
    await tick();
    await tick();
    expect(posts(s)[0]?.body).toMatchObject({ change: { style: [{ name: "margin", value: "0px 0px -8px 0px" }] } });
  });

  test("a list field offers its values and one of one's own", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabStyle).click();
    const select = styleRow(s, "Weight").querySelector<HTMLSelectElement>("select")!;
    expect([...select.options].map((o) => o.textContent)).toContain("Bold");
    expect([...select.options].map((o) => o.textContent)).toContain(STRINGS.ui.ownValue);
    select.value = " own";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const [own] = field(s, "Weight");
    setValue(own!, "550");
    sendButton(s).click();
    await tick();
    await tick();
    expect(posts(s)[0]?.body).toMatchObject({ change: { style: [{ name: "font-weight", value: "550" }] } });
  });

  test("a colour has a swatch beside its code, a transparent one drawn as none", async () => {
    const s = await remarkOn("p", '<main><p style="background-color: transparent">Sub</p></main>');
    const p = document.querySelector<HTMLElement>("p")!;
    tab(s, STRINGS.ui.tabStyle).click();
    const swatch = styleRow(s, "Background").querySelector<HTMLInputElement>('input[type="color"]')!;
    expect(swatch.title).toBe(STRINGS.ui.pickColor);
    expect(swatch.classList.contains("none")).toBe(true);
    setValue(swatch, "#8a3b12");
    expect(field(s, "Background")[0]?.value).toBe("#8a3b12");
    expect(swatch.classList.contains("none")).toBe(false);
    expect(p.style.getPropertyValue("background-color")).not.toBe("");
  });

  test("a colour the page computes in another space shows as its sRGB code", async () => {
    const realContext = HTMLCanvasElement.prototype.getContext;
    const realStyle = window.getComputedStyle;
    const painted: string[] = [];
    const pixel = new Uint8ClampedArray([138, 59, 18, 255]);
    const painter = {
      clearRect: () => {},
      fillRect: () => {},
      set fillStyle(v: string) {
        painted.push(v);
      },
      getImageData: () => ({ data: pixel }),
    };
    // happy-dom neither paints nor computes oklch(): a browser computes it as written.
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, value: () => painter });
    window.getComputedStyle = (el: Element): CSSStyleDeclaration => {
      const computed = realStyle(el);
      if (!(el instanceof HTMLParagraphElement)) return computed;
      const read = computed.getPropertyValue.bind(computed);
      computed.getPropertyValue = (name: string): string => (name === "color" ? "oklch(0.5 0.12 45)" : read(name));
      return computed;
    };
    try {
      const s = await remarkOn("p", "<main><p>Sub</p></main>");
      tab(s, STRINGS.ui.tabStyle).click();
      expect(field(s, "Text color")[0]?.value).toBe("#8a3b12");
      expect(painted).toContain("oklch(0.5 0.12 45)");
    } finally {
      Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, value: realContext });
      window.getComputedStyle = realStyle;
    }
  });

  test("the try-on gives back only its own properties, the page's own and later ones stay", async () => {
    const s = await remarkOn("p", '<main><p style="color: red; padding-top: 3px; border-radius: 8px">Sub</p></main>');
    const p = document.querySelector<HTMLElement>("p")!;
    tab(s, STRINGS.ui.tabStyle).click();
    setValue(field(s, "Text color")[0]!, "#8a3b12");
    setValue(field(s, "Padding")[0]!, "12");
    // Its corners are longhands whose names do not start with border-radius.
    setValue(field(s, "Corner radius")[0]!, "20");
    // The page's own script writes into the style attribute while the window is open.
    p.style.setProperty("opacity", "0.5");
    setValue(field(s, "Padding")[0]!, field(s, "Padding")[0]!.defaultValue);
    expect(p.style.getPropertyValue("padding-top")).toBe("3px");
    expect(p.style.getPropertyValue("opacity")).toBe("0.5");
    inRoot<HTMLButtonElement>(s.root, ".hd button.x").click();
    inRoot<HTMLButtonElement>(s.root, ".ask.dis button.yes").click();
    expect(p.style.getPropertyValue("color")).toBe("red");
    expect(p.style.getPropertyValue("padding-top")).toBe("3px");
    expect(p.style.getPropertyValue("border-top-left-radius")).toBe("8px");
    expect(p.style.getPropertyValue("opacity")).toBe("0.5");
  });

  test("a sent style leaves the page as the version has it, the focused box's last change included", async () => {
    const s = await remarkOn("p", '<main><p style="padding-top: 3px">Sub</p></main>');
    const p = document.querySelector<HTMLElement>("p")!;
    tab(s, STRINGS.ui.tabStyle).click();
    const color = field(s, "Text color")[0]!;
    setValue(color, "#aa2200");
    color.focus();
    expect(press("Enter").defaultPrevented).toBe(true);
    await tick();
    await tick();
    expect(s.root.querySelector(".pop")).toBeNull();
    // The box leaving the page reports its change late; the element stays as it was.
    color.dispatchEvent(new Event("change"));
    expect(p.style.getPropertyValue("color")).toBe("");
    expect(p.style.getPropertyValue("padding-top")).toBe("3px");
  });

  test("a minus that subtracts or turns a hue is no negative value", async () => {
    const s = await remarkOn("p");
    tab(s, STRINGS.ui.tabStyle).click();
    setValue(field(s, "Font size")[0]!, "calc(100% - 2px)");
    expect(styleRow(s, "Font size").classList.contains("bad")).toBe(false);
    setValue(field(s, "Font size")[0]!, "calc(0px -2px)");
    expect(styleRow(s, "Font size").classList.contains("bad")).toBe(true);
    setValue(field(s, "Text color")[0]!, "hsl(-30 80% 50%)");
    expect(styleRow(s, "Text color").classList.contains("bad")).toBe(false);
  });

  test("while a send is in the air the focus stays in the style field and nothing changes", async () => {
    const s = await remarkOn("h1");
    tab(s, STRINGS.ui.tabStyle).click();
    const [size] = field(s, "Font size");
    setValue(size!, "48");
    size!.focus();
    const release = s.hold();
    sendButton(s).click();
    await tick();
    expect(size!.readOnly).toBe(true);
    expect(s.root.activeElement).toBe(size);
    const list = styleRow(s, "Weight").querySelector("select")!;
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    list.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    release();
    await tick();
  });

  test("closing over a style change asks first, and a discard takes the try-on off", async () => {
    const s = await remarkOn("p");
    const p = document.querySelector<HTMLElement>("p")!;
    tab(s, STRINGS.ui.tabStyle).click();
    setValue(field(s, "Text color")[0]!, "#8a3b12");
    expect(p.style.getPropertyValue("color")).not.toBe("");
    // Switching tabs asks nothing.
    tab(s, STRINGS.ui.tabRemark).click();
    expect(s.root.querySelector(".ask.dis")).toBeNull();

    inRoot<HTMLButtonElement>(s.root, ".hd button.x").click();
    expect(s.root.querySelector(".ask.dis")).not.toBeNull();
    inRoot<HTMLButtonElement>(s.root, ".ask.dis button.yes").click();
    expect(s.root.querySelector(".pop")).toBeNull();
    expect(p.hasAttribute("style")).toBe(false);
  });
});

/** A thread whose first message carries a change, as the version host hands it over. */
function changedThread(body: string, placed = true): unknown {
  return {
    id: "t9",
    number: 9,
    page: "/",
    placed: placed,
    soughtPage: "/",
    resolved: false,
    selector: "html > body > main > h1",
    label: "h1 · «Ceramics»",
    messages: [
      {
        id: "m9",
        author: "Maxim",
        mine: true,
        guest: false,
        createdAt: "2026-08-19T11:06:00.000Z",
        body: body,
        change: {
          text: "Handmade ceramics",
          style: [
            { name: "font-size", value: "48px" },
            { name: "font-weight", value: "700" },
          ],
        },
      },
    ],
  };
}

describe("a sent change in the thread", () => {
  test("it stands under the words: new text, then the changed properties in the viewer's words", async () => {
    const s = await openStage(PAGE, { threads: [changedThread("Shorter, please")] });
    stage = s;
    show(s);
    inRoot<HTMLButtonElement>(s.root, ".pin").click();
    await tick();
    const lines = allInRoot(s.root, ".msg .chg > div").map((el) => el.textContent);
    expect(lines).toEqual([
      STRINGS.ui.newText,
      "Handmade ceramics",
      STRINGS.ui.newStyle,
      "Font size: 48px",
      "Weight: Bold",
    ]);
  });

  test("an edit of a remark with a change may empty its words, and the change stays", async () => {
    const s = await openStage(PAGE, { threads: [changedThread("Shorter, please")] });
    stage = s;
    show(s);
    inRoot<HTMLButtonElement>(s.root, ".pin").click();
    await tick();
    inRoot<HTMLButtonElement>(s.root, '[data-msg="m9"] .act button').click();
    await tick();
    const area = inRoot<HTMLTextAreaElement>(s.root, '[data-msg="m9"] .ft textarea');
    typeIn(area, "");
    const save = inRoot<HTMLButtonElement>(s.root, '[data-msg="m9"] .ft .row button.go');
    expect(save.disabled).toBe(false);
    expect(s.root.querySelector('[data-msg="m9"] .chg')).not.toBeNull();
    save.click();
    await tick();
    await tick();
    expect(s.calls.find((call) => call.method === "PATCH")?.body).toEqual({ body: "" });
  });

  test("a remark with no words reads as its change in the hint and in the list", async () => {
    const s = await openStage(PAGE, { threads: [changedThread(""), changedThread("", false)] });
    stage = s;
    show(s);
    const pin = inRoot<HTMLButtonElement>(s.root, ".pin");
    pin.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    expect(inRoot(s.root, ".peek .body").textContent).toBe("New text: Handmade ceramics");

    inRoot<HTMLElement>(s.root, ".menu .part.threads").click();
    await tick();
    expect(inRoot(s.root, ".mwin.threads .uitem .ub").textContent).toBe("New text: Handmade ceramics");
  });
});
