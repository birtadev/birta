// The "@" list of the review widget: who is told about it and offered it, what
// it shows, that its keys pick and close without sending or closing the window, and how a
// sent mention reads.

import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import { allInRoot, inRoot, newRemark, openStage, openThread, press, tick, typeIn, type Stage } from "./helpers/review-stage";

const releaseDom = borrowDom("https://version.pages.example/");
afterAll(() => releaseDom());

const AGENTS = {
  agents: [
    { handle: "birta", label: "Birta Agent", own: false },
    { handle: "claude", label: "Claude Code", own: true },
    { handle: "codex", label: "Codex", own: true },
    { handle: "zed", label: "Zed", own: true },
    { handle: "constructor", label: "Constructor", own: true },
  ],
};
const EDITOR = { name: "", guest: false, canComment: true, canResolve: true, mention: AGENTS };
const COMMENTER = { name: "", guest: false, canComment: true, canResolve: false, mention: null };

let stage: Stage;
afterEach(() => stage.teardown());

/** The entries the list shows now, as their short names. */
function entries(): string[] {
  return allInRoot<HTMLElement>(stage.root, ".mn .mi .hn").map((el) => el.textContent ?? "");
}

/** Whether the list is up. */
function listShown(): boolean {
  return stage.root.querySelector(".mn") !== null;
}

describe("who is offered the list", () => {
  test("an editor is told in the empty box and, on '@', offered every agent", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    const area = await newRemark(stage);
    expect(area.placeholder).toBe("What should change? @ to call an agent");
    typeIn(area, "Please @");
    expect(listShown()).toBe(true);
    expect(inRoot(stage.root, ".mn .ml").textContent).toBe("Agents");
    expect(entries()).toEqual(["@birta", "@claude", "@codex", "@zed", "@constructor"]);
    // A bare "@" marks nothing: there is no typed part yet.
    expect(stage.root.querySelector(".mn .mi .hn b")).toBeNull();
    const names = allInRoot<HTMLElement>(stage.root, ".mn .mi .nm").map((el) => el.textContent);
    expect(names).toEqual(["Birta Agent", "Claude Code", "Codex", "Zed", "Constructor"]);
    // Birta and the tools we know wear their marks; any other tool, its initial.
    const avatars = allInRoot<HTMLElement>(stage.root, ".mn .mi .av");
    expect(avatars.map((el) => el.querySelector("svg") !== null)).toEqual([true, true, true, false, false]);
    expect(avatars.slice(3).map((el) => el.textContent)).toEqual(["Z", "C"]);
    // Only the built-in agent is marked; the rest are the viewer's own.
    const tags = allInRoot<HTMLElement>(stage.root, ".mn .mi .tg").map((el) => el.textContent);
    expect(tags).toEqual(["built-in"]);
    expect(inRoot(stage.root, ".mn .mk").textContent).toContain("esc close");
  });

  test("the comment role is neither told nor offered", async () => {
    stage = await openStage(undefined, { viewer: COMMENTER });
    const area = await newRemark(stage);
    expect(area.placeholder).toBe("What should change?");
    typeIn(area, "@");
    expect(listShown()).toBe(false);
  });

  test("a reply box has it too", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    await openThread(stage);
    const area = inRoot<HTMLTextAreaElement>(stage.root, ".pop .ft textarea");
    expect(area.placeholder).toBe("Reply… @ to call an agent");
    typeIn(area, "@c");
    expect(entries()).toEqual(["@claude", "@codex", "@constructor"]);
    // Filtered, the heading goes and what was typed is marked in each name.
    expect(stage.root.querySelector(".mn .ml")).toBeNull();
    expect(allInRoot<HTMLElement>(stage.root, ".mn .mi .hn b").map((el) => el.textContent)).toEqual(["@c", "@c", "@c"]);
  });

  test("an '@' inside a word or an email offers nothing", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    const area = await newRemark(stage);
    typeIn(area, "mail me@");
    expect(listShown()).toBe(false);
    typeIn(area, "@zz");
    expect(listShown()).toBe(false);
  });
});

describe("picking", () => {
  test("arrows walk the list and Enter puts the name in without sending", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    const area = await newRemark(stage);
    typeIn(area, "Ask @");
    press("ArrowDown");
    press("Enter");
    await tick();
    expect(area.value).toBe("Ask @claude ");
    expect(listShown()).toBe(false);
    expect(stage.calls.some((call) => call.method === "POST")).toBe(false);
    // With the list gone, Enter sends again.
    press("Enter");
    await tick();
    const posted = stage.calls.find((call) => call.method === "POST" && call.url.endsWith("/threads"));
    expect(posted?.body).toMatchObject({ body: "Ask @claude" });
  });

  test("Tab picks too, and the mouse picks what it presses", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    const area = await newRemark(stage);
    typeIn(area, "@co");
    press("Tab");
    expect(area.value).toBe("@codex ");
    typeIn(area, "@");
    const items = allInRoot<HTMLElement>(stage.root, ".mn .mi");
    items[0]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(area.value).toBe("@birta ");
  });

  test("the exit key closes the list alone, the window stays", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    const area = await newRemark(stage);
    typeIn(area, "@");
    press("Escape");
    expect(listShown()).toBe(false);
    expect(stage.root.querySelector(".pop")).not.toBeNull();
  });
});

describe("a sent mention", () => {
  test("an agent's name in a message is drawn as a mention, other '@' words are not", async () => {
    const message = {
      id: "m1",
      author: "Maxim",
      mine: true,
      guest: false,
      createdAt: "2026-08-19T11:06:00.000Z",
      body: "Ask @claude, not @someone or me@instance.example",
    };
    const threads = [
      {
        id: "t1", number: 1, page: "/", placed: true, soughtPage: "/", resolved: false,
        selector: "html > body > main > h1", label: "h1 · «Ceramics»", messages: [message],
      },
    ];
    stage = await openStage(undefined, { viewer: EDITOR, threads });
    await openThread(stage);
    const marked = allInRoot<HTMLElement>(stage.root, ".pop .msg .body .mt").map((el) => el.textContent);
    expect(marked).toEqual(["@claude"]);
    expect(inRoot(stage.root, ".pop .msg .body").textContent).toBe(message.body);
  });

  test("closing the window takes the list with it", async () => {
    stage = await openStage(undefined, { viewer: EDITOR });
    const area = await newRemark(stage);
    typeIn(area, "@");
    expect(listShown()).toBe(true);
    // Emptied first, so the close has nothing to ask about.
    area.value = "";
    inRoot<HTMLButtonElement>(stage.root, ".pop .x").click();
    await tick();
    expect(stage.root.querySelector(".pop")).toBeNull();
    expect(listShown()).toBe(false);
  });
});
