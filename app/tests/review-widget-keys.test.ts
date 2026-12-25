// The review widget's keyboard.
//
// Three things are worth holding down here. One: a key sends exactly what the button
// sends — a remark, a reply, an edit — and the one key that does not send puts a line
// break in instead. Two: who owns each key. In show mode the exit key is the widget's
// and the page never sees it; in hide mode every key is the page's, because that mode
// promises the version behaves as a visitor's. Three: the ladder the exit key walks,
// one rung per press, and the rung that is deliberately not on it.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import {
  allInRoot,
  inRoot,
  newRemark,
  openStage,
  openThread,
  press,
  show,
  startEdit,
  STRINGS,
  tick,
  typeIn,
  type Stage,
} from "./helpers/review-stage";

const releaseDom = borrowDom("https://version.pages.example/");

let stage: Stage;

beforeEach(async () => {
  stage = await openStage();
});

afterEach(() => stage.teardown());

/** Every key the page itself would have seen while `act` ran. */
function keysReachingThePage(act: () => void): string[] {
  const seen: string[] = [];
  const spy = (event: Event): void => {
    if (event instanceof KeyboardEvent) seen.push(event.key);
  };
  document.body.addEventListener("keydown", spy);
  act();
  document.body.removeEventListener("keydown", spy);
  return seen;
}

describe("sending with a key", () => {
  test("Enter sends a new remark, exactly as the button does", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    press("Enter");
    await tick();

    const posted = stage.calls.find((call) => call.method === "POST" && call.url.endsWith("/threads"));
    expect(posted?.body).toMatchObject({ body: "Headline runs to three lines", page: "/" });
    // The window goes and the new thread's pin takes its place, as after a click.
    expect(stage.root.querySelector(".pop")).toBeNull();
    expect(allInRoot(stage.root, ".pin")).toHaveLength(2);
  });

  test("Cmd+Enter sends too — nobody used to it has to relearn anything", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    press("Enter", { metaKey: true });
    await tick();
    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(true);
  });

  test("Shift+Enter is the line break, and the page never sees the key", async () => {
    const area = await newRemark(stage);
    typeIn(area, "First line");
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    const seen = keysReachingThePage(() => document.body.dispatchEvent(event));

    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(false);
    // Not cancelled: putting the break in is the browser's own doing, not ours.
    expect(event.defaultPrevented).toBe(false);
    // Held at the widget all the same, for as long as its box is open.
    expect(seen).toEqual([]);
    expect(stage.root.querySelector(".pop")).not.toBeNull();
  });

  test("a box holding nothing but spaces sends nothing and loses nothing", async () => {
    const area = await newRemark(stage);
    typeIn(area, "   \n  ");
    press("Enter");
    await tick();

    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(false);
    expect(stage.root.querySelector(".pop")).not.toBeNull();
    expect(area.value).toBe("   \n  ");
  });

  test("the key posts a reply and saves an edit, each in its own box", async () => {
    await openThread(stage);
    typeIn(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea"), "A reply");
    press("Enter");
    await tick();
    expect(stage.calls.find((call) => call.url.includes("/threads/t1/messages"))?.body).toEqual({
      body: "A reply",
    });

    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");
    press("Enter");
    await tick();
    expect(stage.calls.find((call) => call.method === "PATCH")?.body).toEqual({
      body: "Headline is two lines now",
    });
    // Saved, so the box is spent: the thread redraws around the stored text.
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).toBeNull();
    expect(inRoot(stage.root, '[data-msg="m1"] .body').textContent).toBe("Headline is two lines now");
  });

  test("a refused send keeps the window and the text, and says why under the box", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    stage.refuse("too_long");
    press("Enter");
    await tick();

    const error = inRoot<HTMLElement>(stage.root, ".pop .err");
    expect(error.textContent).toBe(STRINGS.errors.too_long);
    expect(error.style.display).toBe("block");
    expect(area.value).toBe("Headline runs to three lines");
    expect(stage.root.querySelector(".pop")).not.toBeNull();
  });

  test("while a send is in flight nothing else starts", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    const release = stage.hold();
    press("Enter");
    await tick();

    // A second send starts neither by key nor by button.
    press("Enter");
    inRoot<HTMLButtonElement>(stage.root, ".row button.go").click();
    await tick();
    expect(stage.calls.filter((call) => call.url.endsWith("/threads"))).toHaveLength(1);

    // And nothing closes: not the cross, not the exit key, not the menu.
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    press("Escape");
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    expect(stage.root.querySelector(".pop")).not.toBeNull();
    expect(stage.root.querySelector(".catch")).not.toBeNull();

    // The flight ends, and the widget answers again.
    release();
    await tick();
    await tick();
    expect(stage.root.querySelector(".pop")).toBeNull();
  });

  test("a send the network never answers is given up on rather than waited out", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    stage.hold();
    press("Enter");
    await tick();

    // The whole widget waits out a send, and its overlay holds the page's clicks —
    // so a request that never settles would leave a dead widget over a live page.
    // Every call carries the way out of that; the abort itself reads as a failed send.
    const posted = stage.calls.find((call) => call.url.endsWith("/threads"));
    expect(posted?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("the key the page never gives up", () => {
  test("a key ending an IME candidate belongs to whoever is composing", async () => {
    await newRemark(stage);
    // The exit key takes the candidate list down and Enter confirms the word: neither
    // is about the remark, so both travel on to the page and the window stays.
    const seen = keysReachingThePage(() => {
      expect(press("Escape", { isComposing: true }).defaultPrevented).toBe(false);
      expect(press("Enter", { isComposing: true }).defaultPrevented).toBe(false);
    });
    await tick();
    expect(seen).toEqual(["Escape", "Enter"]);
    expect(stage.root.querySelector(".pop")).not.toBeNull();
    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(false);
  });

  test("a line break nobody asked for is the send key", async () => {
    // What an on-screen keyboard's action key comes down to when its keydown says
    // nothing this script recognises: the break itself is the send.
    const area = await newRemark(stage);
    typeIn(area, "Written on the phone");
    const event = new InputEvent("beforeinput", {
      inputType: "insertLineBreak",
      bubbles: true,
      cancelable: true,
    });
    area.dispatchEvent(event);
    await tick();

    expect(event.defaultPrevented).toBe(true);
    expect(stage.calls.find((call) => call.url.endsWith("/threads"))?.body).toMatchObject({
      body: "Written on the phone",
    });
  });

  test("a break the frozen box could not take is not spent on the next send", async () => {
    // Shift+Enter with the question up: the box is read-only, so no break ever
    // arrives to use the permission up. Left standing, it would be spent on the
    // action key of the next send — a send turned into a newline out of nowhere.
    const area = await newRemark(stage);
    typeIn(area, "Written on the phone");
    press("Escape");
    press("Enter", { shiftKey: true });
    inRoot<HTMLButtonElement>(stage.root, ".ask.dis button:not(.yes)").click();

    const event = new InputEvent("beforeinput", {
      inputType: "insertLineBreak",
      bubbles: true,
      cancelable: true,
    });
    area.dispatchEvent(event);
    await tick();

    expect(event.defaultPrevented).toBe(true);
    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(true);
  });

  test("the break the reviewer did ask for goes in", async () => {
    const area = await newRemark(stage);
    typeIn(area, "First line");
    press("Enter", { shiftKey: true });
    const event = new InputEvent("beforeinput", {
      inputType: "insertLineBreak",
      bubbles: true,
      cancelable: true,
    });
    area.dispatchEvent(event);
    await tick();

    expect(event.defaultPrevented).toBe(false);
    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(false);
  });
});

describe("who owns the exit key", () => {
  test("in hide mode it belongs to the page", () => {
    const seen = keysReachingThePage(() => {
      expect(press("Escape").defaultPrevented).toBe(false);
    });
    expect(seen).toEqual(["Escape"]);
  });

  test("in show mode it is the widget's, and it leaves the mode", () => {
    show(stage);
    expect(allInRoot(stage.root, ".pin")).toHaveLength(1);

    const seen = keysReachingThePage(() => {
      expect(press("Escape").defaultPrevented).toBe(true);
    });
    expect(seen).toEqual([]);
    expect(allInRoot(stage.root, ".pin")).toHaveLength(0);
    expect(stage.root.querySelector(".catch")).toBeNull();

    // And the way back in is the one it always was.
    show(stage);
    expect(allInRoot(stage.root, ".pin")).toHaveLength(1);
  });

  test("the passing notice leaves with the mode", () => {
    show(stage);
    expect(stage.root.querySelector(".toast")).not.toBeNull();
    // Hide mode is the page exactly as a visitor gets it, and a notice sitting out its
    // own timer over it is not that.
    press("Escape");
    expect(stage.root.querySelector(".toast")).toBeNull();
  });
});

describe("the ladder the exit key walks", () => {
  test("one rung per press: the edit, then the window, then the mode", async () => {
    await openThread(stage);
    await startEdit(stage, "m1");

    press("Escape");
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).toBeNull();
    expect(stage.root.querySelector(".pop")).not.toBeNull();

    press("Escape");
    expect(stage.root.querySelector(".pop")).toBeNull();
    expect(stage.root.querySelector(".catch")).not.toBeNull();

    press("Escape");
    expect(stage.root.querySelector(".catch")).toBeNull();
  });

  test("unsent text is one extra rung, and the next press walks through it", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");

    press("Escape");
    expect(inRoot(stage.root, ".ask.dis .q").textContent).toBe(STRINGS.ui.discardRemark);
    expect(area.value).toBe("Headline runs to three lines");

    // A held key repeats by itself, and the answer has to be a decision rather than
    // the tail of the press that raised the question.
    press("Escape", { repeat: true });
    expect(stage.root.querySelector(".ask.dis")).not.toBeNull();
    expect(stage.root.querySelector(".pop")).not.toBeNull();

    // A fresh press answers "Discard" and the close goes on from the rung it stopped at.
    press("Escape");
    expect(stage.root.querySelector(".ask.dis")).toBeNull();
    expect(stage.root.querySelector(".pop")).toBeNull();
    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(false);

    press("Escape");
    expect(stage.root.querySelector(".catch")).toBeNull();
  });

  test("two unsent boxes are walked one question at a time, the edit first", async () => {
    await openThread(stage);
    typeIn(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea"), "A reply");
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");

    press("Escape");
    expect(inRoot(stage.root, ".ask.dis .q").textContent).toBe(STRINGS.ui.discardEdit);
    press("Escape");
    // The edit went and the thread stayed: the next press starts the window's own close.
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).toBeNull();
    expect(stage.root.querySelector(".pop")).not.toBeNull();

    press("Escape");
    expect(inRoot(stage.root, ".ask.dis .q").textContent).toBe(STRINGS.ui.discardRemark);
    press("Escape");
    expect(stage.root.querySelector(".pop")).toBeNull();
  });

  test("the question before a deletion is not a rung — the key steps past it", async () => {
    await openThread(stage);
    await startEdit(stage, "m2");
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m1"] .act button.del').click();
    expect(stage.root.querySelector('[data-msg="m1"] .ask')).not.toBeNull();

    press("Escape");
    // The edit went, which is the next rung; the deletion question is where it was.
    expect(stage.root.querySelector('[data-msg="m2"] .ft')).toBeNull();
    expect(stage.root.querySelector('[data-msg="m1"] .ask')).not.toBeNull();
    expect(stage.calls.some((call) => call.method === "DELETE")).toBe(false);
  });
});

afterAll(() => releaseDom());
