// The question that stands between unsent text and losing it.
//
// The shape of the feature is one rule applied in six places: every way of closing a
// remark window asks first, the answer is given in the window itself, "Keep" calls the
// whole close off and "Discard" finishes what the close was for. So most of what is
// here is the six closings, then the two answers, then the cases where there is
// nothing to lose and the question would only be noise.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import {
  allInRoot,
  clickAt,
  inRoot,
  newRemark,
  openStage,
  openThread,
  press,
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

/** What the question on screen is asking about. */
function question(): string | null {
  return stage.root.querySelector(".ask.dis .q")?.textContent ?? null;
}

function keep(): void {
  inRoot<HTMLButtonElement>(stage.root, ".ask.dis button:not(.yes)").click();
}

function discard(): void {
  inRoot<HTMLButtonElement>(stage.root, ".ask.dis button.yes").click();
}

describe("every way of closing asks first", () => {
  test("the cross in the header", async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    expect(question()).toBe(STRINGS.ui.discardRemark);
    expect(stage.root.querySelector(".pop")).not.toBeNull();
  });

  test("the cancel button of a new remark", async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    inRoot<HTMLButtonElement>(stage.root, ".row button:not(.go)").click();
    expect(question()).toBe(STRINGS.ui.discardRemark);
  });

  test('leaving the mode by "Comment", which then finishes on Discard', async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    expect(question()).toBe(STRINGS.ui.discardRemark);
    expect(stage.root.querySelector(".catch")).not.toBeNull();

    discard();
    expect(stage.root.querySelector(".pop")).toBeNull();
    expect(stage.root.querySelector(".catch")).toBeNull();
  });

  test("a click on another element, which then opens that element", async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    stage.pointAt(document.querySelector("h1"));
    clickAt(inRoot(stage.root, ".catch"));
    expect(question()).toBe(STRINGS.ui.discardRemark);

    discard();
    await tick();
    expect(inRoot(stage.root, ".hd .t").textContent).toBe("h1 · «Ceramics»");
  });

  test("a click on a pin — including the pin the open window is already about", async () => {
    await openThread(stage);
    typeIn(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea"), "A reply");
    inRoot<HTMLButtonElement>(stage.root, ".pin").click();
    expect(question()).toBe(STRINGS.ui.discardRemark);

    discard();
    await tick();
    // The thread reopened rather than the window simply staying: the click was carried
    // through once the text was thrown away.
    expect(inRoot(stage.root, ".hd .no").textContent).toBe("1");
    expect(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea").value).toBe("");
  });

  test("the cancel button of a started edit — and the thread stays open", async () => {
    await openThread(stage);
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m1"] .ft .row button:not(.go)').click();
    expect(question()).toBe(STRINGS.ui.discardEdit);

    discard();
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).toBeNull();
    expect(inRoot(stage.root, '[data-msg="m1"] .body').textContent).toBe(
      "Headline runs to three lines",
    );
    expect(stage.root.querySelector(".pop")).not.toBeNull();
  });

  test("the question is brought into view wherever it is asked", async () => {
    // A started edit sits in the thread's own scrolling list, so a long thread can
    // put the question below the fold — and a widget that has stopped answering for
    // a reason nobody can see is worse than one that simply closed.
    await openThread(stage);
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");

    const scrolled: Element[] = [];
    const realScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function into(this: Element): void {
      scrolled.push(this);
    };
    press("Escape");
    Element.prototype.scrollIntoView = realScroll;

    expect(scrolled).toContain(inRoot(stage.root, ".ask.dis"));
  });

  test("the question takes the place of the box's own buttons", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    const row = inRoot<HTMLElement>(stage.root, ".pop > .ft .row");

    press("Escape");
    // Cancel and Send left standing under the question would look pressable while the
    // widget answers nothing, which reads as a broken window rather than a question.
    expect(row.style.display).toBe("none");
    expect(inRoot(stage.root, ".ask.dis").previousElementSibling).toBe(row);

    keep();
    expect(row.style.display).toBe("");
    expect(inRoot<HTMLButtonElement>(stage.root, ".pop > .ft .row button.go").disabled).toBe(false);
  });

  test("the other box of the window greys out rather than playing dead", async () => {
    await openThread(stage);
    const reply = inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea");
    typeIn(reply, "A reply");
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");

    press("Escape");
    // The edit is the one being asked about; the reply box keeps its row, visibly dead.
    const send = inRoot<HTMLButtonElement>(stage.root, ".pop > .ft .row button.go");
    expect(send.disabled).toBe(true);
    expect(reply.readOnly).toBe(true);

    keep();
    expect(send.disabled).toBe(false);
    expect(reply.readOnly).toBe(false);
  });
});

describe("answering it", () => {
  test("Keep calls the whole close off — the mode, the window and the text stay", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    keep();

    expect(stage.root.querySelector(".ask.dis")).toBeNull();
    expect(stage.root.querySelector(".pop")).not.toBeNull();
    expect(stage.root.querySelector(".catch")).not.toBeNull();
    expect(area.value).toBe("Headline runs to three lines");
    expect(area.readOnly).toBe(false);
  });

  test("a click that was asked about does not go through on Keep", async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    stage.pointAt(document.querySelector("h1"));
    clickAt(inRoot(stage.root, ".catch"));
    keep();
    await tick();
    // Still the paragraph's window, not the heading's.
    expect(inRoot(stage.root, ".hd .t").textContent).toBe("p · «Sub»");
  });

  test("nothing else in the widget answers while the question is up", async () => {
    const area = await newRemark(stage);
    typeIn(area, "Headline runs to three lines");
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();

    // The box stops taking input without losing the focus, and every control is dead.
    expect(area.readOnly).toBe(true);
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment").click();
    inRoot<HTMLButtonElement>(stage.root, ".pin").click();
    stage.pointAt(document.querySelector("h1"));
    clickAt(inRoot(stage.root, ".catch"));
    await tick();

    expect(allInRoot(stage.root, ".ask.dis")).toHaveLength(1);
    expect(inRoot(stage.root, ".hd .t").textContent).toBe("p · «Sub»");
    expect(stage.root.querySelector(".catch")).not.toBeNull();
    expect(stage.root.activeElement).toBe(area);

    // The send and newline keys are still the widget's, and still do nothing.
    const seen: string[] = [];
    const spy = (event: Event): void => {
      if (event instanceof KeyboardEvent) seen.push(event.key);
    };
    document.body.addEventListener("keydown", spy);
    press("Enter");
    press("Enter", { shiftKey: true });
    document.body.removeEventListener("keydown", spy);
    await tick();
    expect(seen).toEqual([]);
    expect(stage.calls.some((call) => call.url.endsWith("/threads"))).toBe(false);
  });
});

describe("what waiting does not touch", () => {
  test("the deletion question already up goes inert with everything else", async () => {
    await openThread(stage);
    typeIn(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea"), "A reply");
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m1"] .act button.del').click();
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    expect(question()).toBe(STRINGS.ui.discardRemark);

    // Both of its buttons, not just the one that deletes.
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m1"] .ask button:not(.yes)').click();
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m1"] .ask button.yes').click();
    await tick();
    expect(stage.root.querySelector('[data-msg="m1"] .ask')).not.toBeNull();
    expect(stage.calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  test("the window cannot be dragged out from under the question", async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    const panel = inRoot<HTMLElement>(stage.root, ".pop");
    const left = panel.style.left;
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();

    const grab = new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 });
    inRoot(stage.root, ".hd").dispatchEvent(grab);
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300, clientY: 300 }));
    expect(grab.defaultPrevented).toBe(false);
    expect(panel.style.left).toBe(left);
  });

  test("a send in one box does not grey out the other box's button", async () => {
    await openThread(stage);
    const reply = inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea");
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");
    const release = stage.hold();
    press("Enter");
    await tick();

    // The edit is in the air; the reply box is someone else's business.
    typeIn(reply, "A reply");
    expect(inRoot<HTMLButtonElement>(stage.root, ".pop > .ft .row button.go").disabled).toBe(false);
    release();
    await tick();
    await tick();
  });
});

describe("two unsent texts in one window", () => {
  test("they are asked about one at a time, the edit first", async () => {
    await openThread(stage);
    typeIn(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea"), "A reply");
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");

    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    expect(question()).toBe(STRINGS.ui.discardEdit);

    discard();
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).toBeNull();
    expect(question()).toBe(STRINGS.ui.discardRemark);

    // Keep on the second stops the close for good — and does not undo the first answer.
    keep();
    expect(stage.root.querySelector(".pop")).not.toBeNull();
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).toBeNull();
  });

  test("a thread takes one edit at a time", async () => {
    await openThread(stage);
    await startEdit(stage, "m1");
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m2"] .act button').click();
    await tick();

    expect(allInRoot(stage.root, ".msg .ft")).toHaveLength(1);
    expect(stage.root.querySelector('[data-msg="m1"] .ft')).not.toBeNull();
  });

  test("a reply sent below a started edit leaves the edit and its text alone", async () => {
    await openThread(stage);
    typeIn(await startEdit(stage, "m1"), "Headline is two lines now");
    typeIn(inRoot<HTMLTextAreaElement>(stage.root, ".pop > .ft textarea"), "A reply");
    press("Enter");
    await tick();

    expect(inRoot<HTMLTextAreaElement>(stage.root, '[data-msg="m1"] .ft textarea').value).toBe(
      "Headline is two lines now",
    );

    // And closing it afterwards puts back the text of the row it is on NOW: the row it
    // opened over is detached, and showing that one would leave the live one hidden.
    inRoot<HTMLButtonElement>(stage.root, '[data-msg="m1"] .ft .row button:not(.go)').click();
    discard();
    const body = inRoot<HTMLElement>(stage.root, '[data-msg="m1"] .body');
    expect(body.style.display).toBe("");
    expect(body.textContent).toBe("Headline runs to three lines");
  });
});

describe("where there is nothing to lose", () => {
  test("an empty new remark closes in silence", async () => {
    await newRemark(stage);
    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    expect(stage.root.querySelector(".ask.dis")).toBeNull();
    expect(stage.root.querySelector(".pop")).toBeNull();
  });

  test("an empty reply and an edit changed only at its edges close in silence", async () => {
    await openThread(stage);
    const editing = await startEdit(stage, "m1");
    typeIn(editing, `  \n${editing.value}  \n`);

    inRoot<HTMLButtonElement>(stage.root, ".hd button.x").click();
    expect(stage.root.querySelector(".ask.dis")).toBeNull();
    expect(stage.root.querySelector(".pop")).toBeNull();
  });

  test("a reply box has no cancel of its own — the other closings are what close it", async () => {
    await openThread(stage);
    expect(allInRoot(stage.root, ".pop > .ft .row button")).toHaveLength(1);
    expect(inRoot(stage.root, ".pop > .ft .row button").className).toBe("go");
  });

  test("a page changing under the widget takes unsent text without asking", async () => {
    typeIn(await newRemark(stage), "Headline runs to three lines");
    history.pushState({}, "", "/pricing/");
    await tick();
    await tick();

    expect(stage.root.querySelector(".ask.dis")).toBeNull();
    expect(stage.root.querySelector(".pop")).toBeNull();
    history.pushState({}, "", "/");
    await tick();
  });
});

afterAll(() => releaseDom());
