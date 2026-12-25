// The review widget across versions: a past
// version that only sends the reader on, an agent's message signed as one, the menu's
// list of threads, and the thread hint beside a pin.

import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import {
  allInRoot,
  inRoot,
  openMenu,
  openStage,
  openThread,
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

/** Mount on a version whose state differs from the stage's usual one. */
async function open(state: Record<string, unknown>): Promise<Stage> {
  stage = await openStage(undefined, state);
  return stage;
}

/** A thread whose element is not on this version, as the state hands it over. */
function unplacedThread(number: number, resolved = false): Record<string, unknown> {
  return {
    id: `u${number}`,
    number,
    page: null,
    placed: false,
    soughtPage: "/pricing/",
    resolved,
    selector: "html > body > section > h2",
    label: "h2 · «Old»",
    messages: [
      {
        id: `um${number}`,
        author: "Anna",
        mine: false,
        guest: false,
        agent: false,
        agentName: null,
        version: 3,
        createdAt: "2026-08-19T11:06:00.000Z",
        body: `Remark ${number}`,
      },
    ],
  };
}

describe("a past version", () => {
  test("shows no menu, pins or threads — only the notice that sends the reader on", async () => {
    const s = await open({ actual: false });
    expect(s.root.querySelector(".menu")).toBeNull();
    expect(s.root.querySelector(".pin")).toBeNull();
    expect(inRoot(s.root, ".past").textContent).toContain("This is a past version. Remarks go on the newer one.");
    // The same page through the project's link, which opens the version now live.
    expect(inRoot<HTMLAnchorElement>(s.root, ".past a.go").getAttribute("href")).toBe("https://instance.example/remarks/p1/");
  });

  test("a click on an element starts no thread", async () => {
    const s = await open({ actual: false });
    s.pointAt(document.querySelector("p"));
    expect(s.root.querySelector(".catch")).toBeNull();
    expect(s.root.querySelector(".pop")).toBeNull();
  });

  test("a version closed while open refuses the send and keeps the text", async () => {
    const s = await open({});
    await openThread(s);
    s.refuse("version_closed");
    const area = inRoot<HTMLTextAreaElement>(s.root, ".pop textarea");
    typeIn(area, "One more thing");
    inRoot<HTMLButtonElement>(s.root, ".pop .go").click();
    await tick();
    await tick();
    expect(area.value).toBe("One more thing");
    expect(inRoot<HTMLElement>(s.root, ".pop .err").style.display).toBe("block");
  });
});

describe("an agent's message", () => {
  test("is signed with the tool and its person, carries its version, and has no Edit", async () => {
    const thread = {
      id: "t1",
      number: 1,
      page: "/",
      placed: true,
      resolved: false,
      selector: "html > body > main > h1",
      label: "h1 · «Ceramics»",
      messages: [
        { id: "m1", author: "Maxim", mine: true, guest: false, agent: false, agentName: null, version: 2, createdAt: "2026-08-19T11:06:00.000Z", body: "Bigger" },
        { id: "m2", author: "Maxim", mine: true, guest: false, agent: true, agentName: null, version: 3, createdAt: "2026-08-19T11:09:00.000Z", body: "Done in v3" },
      ],
    };
    const s = await open({ threads: [thread] });
    await openThread(s);
    const agent = '[data-msg="m2"]';
    expect(inRoot(s.root, `${agent} .nm`).textContent).toBe("Agent · Maxim");
    expect(inRoot(s.root, `${agent} .tag`).textContent).toBe("agent");
    expect(inRoot(s.root, `${agent} .ver`).textContent).toBe("v3");
    // Deleted by its person, never edited.
    expect(allInRoot(s.root, `${agent} .act button`).map((b) => b.textContent)).toEqual(["Delete"]);
    expect(inRoot(s.root, '[data-msg="m1"] .ver').textContent).toBe("v2");
  });
});

describe("the list of threads", () => {
  /** Unfold the menu and open its "Threads" window. */
  async function openList(s: Stage): Promise<void> {
    openMenu(s);
    inRoot<HTMLElement>(s.root, ".menu .part.threads").click();
    await tick();
  }

  test("is a part of the unfolded menu, counting every thread of the project", async () => {
    const s = await open({ threads: [unplacedThread(4), unplacedThread(5, true), unplacedThread(6)] });
    expect(s.root.querySelector(".menu .part.threads")).toBeNull();
    openMenu(s);
    expect(inRoot(s.root, ".menu .part.threads .n").textContent).toBe("3");
    // Opening it does not turn show mode on: unfolding did, so it goes off first.
    inRoot<HTMLButtonElement>(s.root, ".menu .part.comment").click();
    await openList(s);
    expect(s.root.querySelector(".catch")).toBeNull();
    expect(inRoot(s.root, ".menu .part.threads").classList.contains("on")).toBe(true);
  });

  test("splits open and resolved threads on two tabs, each counted, newest first", async () => {
    const placed = {
      id: "t1",
      number: 1,
      page: "/",
      placed: true,
      soughtPage: "/",
      resolved: false,
      selector: "html > body > main > h1",
      label: "h1 · «Ceramics»",
      messages: [{ id: "m1", author: "Maxim", mine: true, guest: false, createdAt: "2026-08-19T11:06:00.000Z", body: "Placed one" }],
    };
    const s = await open({ threads: [placed, unplacedThread(4), unplacedThread(5, true)] });
    await openList(s);
    const tabs = allInRoot(s.root, ".mwin.threads .mtab").map((tab) => tab.textContent);
    expect(tabs).toEqual(["Open2", "Resolved1"]);
    const items = allInRoot<HTMLButtonElement>(s.root, ".mwin.threads .uitem");
    expect(items.map((item) => item.querySelector(".no")?.textContent)).toEqual(["4", "1"]);
    expect(items[0]?.querySelector(".up")?.textContent).toBe("Anna · unplaced · /pricing/ · Replies 0");
    expect(items[1]?.querySelector(".up")?.textContent).toBe("Maxim · h1 · «Ceramics» · Replies 0");
    expect(items[0]?.textContent).toContain("Remark 4");

    inRoot<HTMLButtonElement>(s.root, ".mwin.threads .mtab:not(.on)").click();
    const resolved = allInRoot(s.root, ".mwin.threads .uitem");
    expect(resolved.map((item) => item.querySelector(".no")?.textContent)).toEqual(["5"]);
    expect(resolved[0]?.classList.contains("done")).toBe(true);
  });

  test("an agent's answer offers its draft, and a notice shows under the author's message", async () => {
    const thread = unplacedThread(4);
    const asked = { id: "m9", author: "Maxim", mine: true, guest: false, createdAt: "2026-08-19T11:06:00.000Z", body: "@birta make it blue", notice: "version_full" };
    const answer = { id: "m10", author: "Maxim", agent: true, agentName: "Birta", mine: false, guest: false, createdAt: "2026-08-19T11:07:00.000Z", body: "Done.", action: { version: 3, url: "https://abc.birta.site/" } };
    const s = await open({ threads: [{ ...thread, messages: [asked, answer] }] });
    await openList(s);
    inRoot<HTMLButtonElement>(s.root, ".mwin.threads .uitem").click();
    await tick();
    await tick();
    const open3 = inRoot<HTMLAnchorElement>(s.root, ".pop .msg .mact");
    expect(open3.textContent).toBe("Open v3");
    expect(open3.getAttribute("href")).toBe("https://abc.birta.site/");
    expect(inRoot(s.root, ".pop .msg .mnote").textContent).toBe("This project has no room for more messages.");
  });

  test("a picked thread opens beside the list, which stays and marks it", async () => {
    const s = await open({ threads: [unplacedThread(4)] });
    await openList(s);
    inRoot<HTMLButtonElement>(s.root, ".mwin.threads .uitem").click();
    await tick();
    await tick();
    expect(inRoot(s.root, ".pop .hd .t").textContent).toBe("Element not on this version");
    expect(inRoot(s.root, ".mwin.threads .uitem").classList.contains("on")).toBe(true);
    // One rung closes the thread, the next the list.
    press("Escape");
    expect(s.root.querySelector(".pop")).toBeNull();
    expect(s.root.querySelector(".mwin.threads")).not.toBeNull();
    press("Escape");
    expect(s.root.querySelector(".mwin")).toBeNull();
  });

  test("a second click on the part closes the list and the thread opened from it", async () => {
    const s = await open({ threads: [unplacedThread(4)] });
    await openList(s);
    inRoot<HTMLButtonElement>(s.root, ".mwin.threads .uitem").click();
    await tick();
    await tick();
    inRoot<HTMLElement>(s.root, ".menu .part.threads").click();
    await tick();
    expect(s.root.querySelector(".mwin")).toBeNull();
    expect(s.root.querySelector(".pop")).toBeNull();
  });

  test("an empty tab says so", async () => {
    const s = await open({ threads: [], openCount: 0 });
    await openList(s);
    expect(inRoot(s.root, ".mwin.threads .empty").textContent).toBe("No threads here yet.");
  });

  test("a thread deleted meanwhile just leaves the list", async () => {
    const s = await open({ threads: [unplacedThread(4)] });
    await openList(s);
    // The next read of the state no longer has it.
    const item = inRoot<HTMLButtonElement>(s.root, ".mwin.threads .uitem");
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({
        page: "/",
        strings: STRINGS,
        viewer: { name: "Maxim", guest: false, canComment: true, canResolve: true },
        actual: true,
        openCount: 0,
        threads: [],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    item.click();
    await tick();
    await tick();
    globalThis.fetch = realFetch;
    expect(s.root.querySelector(".mwin.threads .uitem")).toBeNull();
    expect(s.root.querySelector(".pop .msg")).toBeNull();
  });

  test("asks about unsent text before it replaces a window", async () => {
    const s = await open({});
    await openThread(s);
    typeIn(inRoot<HTMLTextAreaElement>(s.root, ".pop textarea"), "Half a reply");
    inRoot<HTMLElement>(s.root, ".menu .part.threads").click();
    await tick();
    expect(s.root.querySelector(".pop .ask.dis")).not.toBeNull();
    expect(s.root.querySelector(".mwin.threads")).toBeNull();
  });
});

describe("a thread named in the address", () => {
  test("opens on arrival in show mode, and the mark leaves the address", async () => {
    history.replaceState(null, "", "/#_rt=1");
    const s = await open({});
    await tick();
    expect(inRoot(s.root, ".menu .part.comment").classList.contains("on")).toBe(true);
    expect(allInRoot(s.root, ".pop .msg")).toHaveLength(2);
    expect(location.hash).toBe("");
  });

  test("a number with no pin here just turns show mode on", async () => {
    history.replaceState(null, "", "/#_rt=9");
    const s = await open({});
    await tick();
    expect(inRoot(s.root, ".menu .part.comment").classList.contains("on")).toBe(true);
    expect(s.root.querySelector(".pop")).toBeNull();
  });
});

describe("the thread hint", () => {
  /** Rest a pointer of this kind on the pin. */
  function rest(s: Stage, pointerType: string): void {
    const pin = inRoot<HTMLButtonElement>(s.root, ".pin");
    const event = new Event("pointerenter");
    Object.defineProperty(event, "pointerType", { value: pointerType });
    pin.dispatchEvent(event);
  }

  test("shows the first message, how many replies, and the last, while a mouse rests on the pin", async () => {
    const s = await open({});
    show(s);
    rest(s, "mouse");
    expect(allInRoot(s.root, ".peek .pm .body").map((b) => b.textContent)).toEqual([
      "Headline runs to three lines",
      "And the subtitle too",
    ]);
    expect(inRoot(s.root, ".peek .pn").textContent).toBe("Replies: 1");
    inRoot<HTMLButtonElement>(s.root, ".pin").dispatchEvent(new Event("pointerleave"));
    expect(s.root.querySelector(".peek")).toBeNull();
  });

  test("is not shown for a touch, nor for the thread already open", async () => {
    const s = await open({});
    show(s);
    rest(s, "touch");
    expect(s.root.querySelector(".peek")).toBeNull();
    inRoot<HTMLButtonElement>(s.root, ".pin").click();
    await tick();
    rest(s, "mouse");
    expect(s.root.querySelector(".peek")).toBeNull();
  });
});

afterAll(() => releaseDom());
