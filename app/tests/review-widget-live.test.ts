// Live update of a draft's page, always on: the
// once-a-second check and what a change does to the page.
//
// The widget's interval is replaced with one the test beats by hand, and the version
// host is a router: the review surface answers as the stage's does, while the page,
// its files and the draft's stamp answer from what the test says the draft holds.

import { createHash } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";

import { widgetTag } from "@/lib/review/asset";

import { borrowDom } from "./helpers/dom";
import { allInRoot, inRoot, newRemark, openStage, openThread, show, startEdit, tick, type Stage } from "./helpers/review-stage";

const releaseDom = borrowDom("https://draft.pages.example/");

// The page on screen carries the widget's own tag, as a served draft does; the test
// mounts the widget itself, so the tag only has to sit there without loading.
const domSettings = (window as unknown as import("happy-dom").Window).happyDOM.settings;
const loadedAsSuccess = domSettings.handleDisabledFileLoadingAsSuccess;
domSettings.handleDisabledFileLoadingAsSuccess = true;
// Stylesheets the page links count as loaded without going to the network.
const cssLoading = domSettings.disableCSSFileLoading;
domSettings.disableCSSFileLoading = true;

const WIDGET_ROOT = "";

/** What the test says the draft holds right now. */
interface Draft {
  stamp: string | null;
  page: string;
  pageStatus: number;
  files: Map<string, string>;
  /** What the browser's cache holds for a file, when that differs from the draft. */
  cached: Map<string, string>;
  /** Refetching changed files to replace the browser's copy fails while set. */
  failReload: boolean;
  /** When set, the stamp is answered only once this settles. */
  stampGate: Promise<void> | null;
  /** A file's text, when the test cares what it says (a stylesheet). */
  texts: Map<string, string>;
  /** A filtering proxy splices its own script into every page on the way while set. */
  proxied: boolean;
  /** The threads' stamp the live check answers with. */
  threads: string | null;
}

let stage: Stage | null = null;
let draft: Draft;
// The state the review surface answers with; a test changes it to change the threads.
let surfaceState: Record<string, unknown> = {};
let pageFetches = 0;
let reloads = 0;
const intervals = new Map<number, () => void>();
let nextInterval = 1;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;

/** The digest the server would put on a stored page. */
function digestOf(page: string): string {
  return createHash("sha256").update(page).digest("base64url");
}

/** A stored page with the widget put on it, as the version host sends it. */
function served(page: string): string {
  return page.replace("</body>", widgetTag(WIDGET_ROOT, digestOf(page)) + "</body>");
}

/** Body markup of the page on screen: the stored page's body plus the widget's tag. */
function bodyOf(page: string): string {
  const inner = /<body[^>]*>([\s\S]*)<\/body>/.exec(page)?.[1] ?? "";
  return inner + widgetTag(WIDGET_ROOT, digestOf(page));
}

const V1 = "<html><head></head><body><main><h1>Ceramics</h1><p>Sub</p></main></body></html>";
const V2 = "<html><head></head><body><main><h1>Pottery</h1><p>Sub</p></main></body></html>";
const WITH_SCRIPT =
  "<html><head></head><body><main><h1>Ceramics</h1><p>Sub</p></main><script>1</script></body></html>";

beforeEach(() => {
  draft = {
    stamp: "s1",
    page: V1,
    pageStatus: 200,
    files: new Map(),
    cached: new Map(),
    failReload: false,
    stampGate: null,
    texts: new Map(),
    proxied: false,
    threads: null,
  };
  pageFetches = 0;
  reloads = 0;
  intervals.clear();
  globalThis.setInterval = ((fn: () => void) => {
    const id = nextInterval++;
    intervals.set(id, fn);
    return id;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = ((id: number) => {
    intervals.delete(id);
  }) as unknown as typeof clearInterval;
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Nothing stored to clear.
  }
});

afterEach(() => {
  stage?.teardown();
  stage = null;
  globalThis.setInterval = realSetInterval;
  globalThis.clearInterval = realClearInterval;
});

afterAll(() => {
  domSettings.handleDisabledFileLoadingAsSuccess = loadedAsSuccess;
  domSettings.disableCSSFileLoading = cssLoading;
  releaseDom();
});

/** Let every promise the widget is waiting on settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await tick();
}

/** One beat of the widget's interval: what one second does. */
async function beat(): Promise<void> {
  for (const fn of [...intervals.values()]) fn();
  await settle();
}

/** Open a draft page with the router in front of the stage's review surface. */
async function openDraft(
  options: { onScreen?: string; state?: Record<string, unknown> } = {},
): Promise<Stage> {
  const onScreen = options.onScreen ?? V1;
  surfaceState = { draft: true, liveKey: "k1", ...options.state };
  const opened = await openStage(bodyOf(onScreen), surfaceState);
  const surface = globalThis.fetch;
  globalThis.fetch = (async (raw: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(raw), location.href);
    if (url.pathname === "/_review/live") {
      // A held answer gives way to an abort, as a real request does.
      const signal = init?.signal;
      if (draft.stampGate) {
        await Promise.race([
          draft.stampGate,
          new Promise<never>((_, fail) => signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")))),
        ]);
      }
      return Response.json({ stamp: draft.stamp, threads: draft.threads });
    }
    if (url.pathname.startsWith("/_review/")) return surface(raw, init);
    if (url.pathname === location.pathname) {
      pageFetches++;
      const sent = served(draft.page);
      // An ad filter's script, with a timestamp of its own on every response.
      const spliced = draft.proxied ? sent.replace("<head>", `<head><script src="//filter.test/c.js?ts=${pageFetches}"></script>`) : sent;
      return new Response(spliced, { status: draft.pageStatus });
    }
    if (init?.cache === "reload" && draft.failReload) throw new TypeError("network");
    const cachedTag = init?.cache === "force-cache" ? draft.cached.get(url.pathname) : undefined;
    const tag = cachedTag ?? draft.files.get(url.pathname);
    if (tag === undefined) return new Response("", { status: 404 });
    return new Response(draft.texts.get(url.pathname) ?? "x", { status: 200, headers: { ETag: tag } });
  }) as unknown as typeof fetch;
  Object.defineProperty(location, "reload", {
    configurable: true,
    value: () => {
      reloads++;
    },
  });
  stage = opened;
  return opened;
}

/** Leave show mode by the menu's "Comment", as the reader does. */
function leaveShow(s: Stage): void {
  inRoot<HTMLButtonElement>(s.root, ".menu .part.comment").click();
}

describe("always on", () => {
  test("a draft is followed from the start, with no switch to look for", async () => {
    const s = await openDraft();
    expect(intervals.size).toBe(1);
    show(s);
    expect(s.root.querySelector(".live")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  test("a version with nothing to follow starts no checks", async () => {
    await openDraft({ state: { draft: false, liveKey: null } });
    expect(intervals.size).toBe(0);
  });

  test("a past version stops following", async () => {
    await openDraft({ state: { actual: false } });
    expect(intervals.size).toBe(0);
  });
});

describe("checking and applying", () => {
  /** Mount on a draft, which live update follows from the start. */
  async function openLive(onScreen = V1): Promise<Stage> {
    return await openDraft({ onScreen });
  }

  test("an unchanged stamp fetches nothing more", async () => {
    await openLive();
    await beat();
    const after = pageFetches;
    await beat();
    await beat();
    expect(pageFetches).toBe(after);
  });

  test("a changed page without scripts is swapped in place, widget kept", async () => {
    await openLive();
    await beat();
    draft.stamp = "s2";
    draft.page = V2;
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Pottery");
    expect(document.querySelector("[data-birta-review]")).not.toBeNull();
    expect(document.querySelector("script[data-birta-page]")).not.toBeNull();
    expect(reloads).toBe(0);
  });

  test("a change to another page of the draft changes nothing here", async () => {
    await openLive();
    await beat();
    draft.stamp = "s2";
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
    expect(reloads).toBe(0);
  });

  test("a page with scripts reloads once and comes back in show mode", async () => {
    const s = await openLive(WITH_SCRIPT);
    draft.page = WITH_SCRIPT;
    show(s);
    await beat();
    draft.stamp = "s2";
    draft.page = WITH_SCRIPT.replace("Ceramics", "Pottery");
    await beat();
    expect(reloads).toBe(1);
    expect(sessionStorage.getItem("birta-live-mode")).toStartWith("show:");
    s.teardown();
    stage = null;
    // The page the reload opens starts right after the flag was written.
    const back = await openedAt(Date.now(), () => openDraft({ onScreen: WITH_SCRIPT }));
    expect(inRoot(back.root, ".menu .part.comment").classList.contains("on")).toBe(true);
    expect(sessionStorage.getItem("birta-live-mode")).toBeNull();
  });

  test("a mode flag left by a reload long ago is ignored", async () => {
    sessionStorage.setItem("birta-live-mode", "show:" + (Date.now() - 60_000));
    const back = await openedAt(Date.now(), () => openDraft({ onScreen: WITH_SCRIPT }));
    expect(back.root.querySelector(".menu .part.comment.on")).toBeNull();
    expect(sessionStorage.getItem("birta-live-mode")).toBeNull();
  });

  test("what a proxy splices into every response is not a change", async () => {
    draft.proxied = true;
    await openLive();
    document.querySelector("main")?.setAttribute("data-kept", "1");
    // The first check after opening compares in full, and so does each moved stamp.
    await beat();
    draft.stamp = "s2";
    await beat();
    expect(pageFetches).toBe(2);
    expect(reloads).toBe(0);
    expect(document.querySelector("main")?.getAttribute("data-kept")).toBe("1");
    // A real change still shows; the proxy's script makes the page one to reload.
    draft.stamp = "s3";
    draft.page = V2;
    await beat();
    expect(reloads).toBe(1);
  });

  test("an open window holds the change until it closes", async () => {
    const s = await openLive();
    const box = await newRemark(s);
    box.value = "unsent";
    await beat();
    draft.stamp = "s2";
    draft.page = V2;
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
    expect(box.value).toBe("unsent");
    leaveShow(s);
    await settle();
    // Unsent text asks first; discarding it closes the window.
    const discard = s.root.querySelector<HTMLButtonElement>(".ask button:last-child");
    discard?.click();
    await settle();
    expect(s.root.querySelector(".pop")).toBeNull();
    expect(document.querySelector("h1")?.textContent).toBe("Pottery");
  });

  test("a failed check leaves the page and says nothing", async () => {
    const s = await openLive();
    await beat();
    draft.stamp = "s2";
    draft.page = V2;
    draft.pageStatus = 500;
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
    expect(s.root.querySelector(".toast")).toBeNull();
    draft.pageStatus = 200;
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Pottery");
  });

  test("a changed file of the view counts as a change", async () => {
    draft.files.set("/style.css", '"a"');
    const realEntries = performance.getEntriesByType.bind(performance);
    performance.getEntriesByType = ((type: string) =>
      type === "resource"
        ? [{ name: location.origin + "/style.css" }]
        : realEntries(type)) as unknown as typeof performance.getEntriesByType;
    try {
      await openLive();
      await beat();
      const before = pageFetches;
      draft.stamp = "s2";
      draft.files.set("/style.css", '"b"');
      await beat();
      expect(pageFetches).toBe(before + 1);
      // The page itself did not change: the body stays, nothing reloads.
      expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
      expect(reloads).toBe(0);
    } finally {
      performance.getEntriesByType = realEntries as typeof performance.getEntriesByType;
    }
  });

  test("a change whose applying failed is found again on the next check", async () => {
    draft.files.set("/style.css", '"a"');
    const realEntries = performance.getEntriesByType.bind(performance);
    performance.getEntriesByType = ((type: string) =>
      type === "resource"
        ? [{ name: location.origin + "/style.css" }]
        : realEntries(type)) as unknown as typeof performance.getEntriesByType;
    try {
      await openLive();
      await beat();
      draft.stamp = "s2";
      draft.page = V2;
      draft.files.set("/style.css", '"b"');
      draft.failReload = true;
      await beat();
      expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
      draft.failReload = false;
      await beat();
      expect(document.querySelector("h1")?.textContent).toBe("Pottery");
    } finally {
      performance.getEntriesByType = realEntries as typeof performance.getEntriesByType;
    }
  });

  test("a window closing while a check is in flight still lets the waiting change through", async () => {
    const s = await openLive();
    await newRemark(s);
    await beat();
    draft.stamp = "s2";
    draft.page = V2;
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
    // A regular check is on its way when the window goes.
    let release = (): void => {};
    draft.stampGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    for (const fn of [...intervals.values()]) fn();
    await tick();
    leaveShow(s);
    await settle();
    expect(s.root.querySelector(".pop")).toBeNull();
    draft.stampGate = null;
    release();
    await settle();
    expect(document.querySelector("h1")?.textContent).toBe("Pottery");
  });

  test("a check the server never answers does not stop the checks after it", async () => {
    const realSetTimeout = globalThis.setTimeout;
    const late: Array<() => void> = [];
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      if (ms === 10_000) {
        late.push(fn);
        return 0;
      }
      return realSetTimeout(fn, ms);
    }) as unknown as typeof setTimeout;
    try {
      await openLive();
      await beat();
      draft.stampGate = new Promise<void>(() => {});
      draft.stamp = "s2";
      draft.page = V2;
      await beat();
      await beat();
      expect(document.querySelector("h1")?.textContent).toBe("Ceramics");
      // The hung check runs out of time; the next one goes through.
      draft.stampGate = null;
      for (const fn of late.splice(0)) fn();
      await settle();
      await beat();
      expect(document.querySelector("h1")?.textContent).toBe("Pottery");
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });

  test("a file first loaded after the view was taken refreshes on its first change", async () => {
    const observed: Array<(list: { getEntries: () => Array<{ name: string }> }) => void> = [];
    const realObserver = window.PerformanceObserver;
    class FakeObserver {
      constructor(cb: (list: { getEntries: () => Array<{ name: string }> }) => void) {
        observed.push(cb);
      }
      observe(): void {}
    }
    Object.defineProperty(window, "PerformanceObserver", { configurable: true, value: FakeObserver });
    try {
      const withImage = V1.replace("<p>Sub</p>", '<p>Sub</p><img src="/pic.svg">');
      draft.page = withImage;
      await openLive(withImage);
      await beat();
      // The image arrives late: the browser holds the copy it drew, tagged "a".
      draft.files.set("/pic.svg", '"a"');
      for (const cb of observed) cb({ getEntries: () => [{ name: location.origin + "/pic.svg" }] });
      // Its first change, before any check has compared it: the draft now has "b"
      // while the browser still draws "a".
      draft.cached.set("/pic.svg", '"a"');
      draft.files.set("/pic.svg", '"b"');
      draft.stamp = "s2";
      await beat();
      expect(document.querySelector("img")?.getAttribute("src")).toContain("_live=");
    } finally {
      Object.defineProperty(window, "PerformanceObserver", { configurable: true, value: realObserver });
    }
  });
});

describe("live update of styles and images", () => {
  test("only a changed stylesheet is asked for under a new address", async () => {
    const page = V1.replace(
      "<head></head>",
      '<head><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"></head>',
    );
    draft.page = page;
    draft.files.set("/a.css", '"a1"');
    draft.files.set("/b.css", '"b1"');
    await withEntries(["/a.css", "/b.css"], async () => {
      await openDraft({ onScreen: page });
      await beat();
      draft.files.set("/b.css", '"b2"');
      draft.stamp = "s2";
      await beat();
    });
    const hrefs = [...document.head.querySelectorAll("link")].map((el) => el.getAttribute("href"));
    expect(hrefs).toHaveLength(2);
    expect(hrefs[0]).toBe("/a.css");
    expect(hrefs[1]).toContain("_live=");
  });

  test("an image named in styles is redrawn when it changes", async () => {
    const page = V1.replace(
      "<head></head>",
      '<head><style>h1{background:url(/bg.png)}</style><link rel="stylesheet" href="/site.css" media="screen"></head>',
    ).replace("<p>Sub</p>", '<p style="background-image:url(\'/bg.png\')">Sub</p>');
    draft.page = page;
    draft.files.set("/bg.png", '"p1"');
    draft.files.set("/site.css", '"c1"');
    draft.texts.set("/site.css", "main{background:url(img/bg.png)} p{background:url(/bg.png)}");
    await withEntries(["/bg.png", "/site.css"], async () => {
      await openDraft({ onScreen: page });
      await beat();
      draft.files.set("/bg.png", '"p2"');
      draft.stamp = "s2";
      await beat();
    });
    const styles = [...document.head.querySelectorAll("style")];
    expect(styles[0]?.textContent).toContain("/bg.png?_live=");
    // The linked sheet naming the changed image goes in inline, its own addresses kept whole.
    expect(document.head.querySelector('link[href="/site.css"]')).toBeNull();
    expect(styles[1]?.getAttribute("media")).toBe("screen");
    expect(styles[1]?.textContent).toContain('url("/img/bg.png")');
    expect(styles[1]?.textContent).toContain("/bg.png?_live=");
    expect(document.querySelector("p")?.getAttribute("style")).toContain("/bg.png?_live=");
  });

  test("a file changed by one update keeps its new look through the next", async () => {
    const page = V1.replace(
      "<head></head>",
      '<head><link rel="stylesheet" href="/site.css"></head>',
    ).replace("<p>Sub</p>", '<p>Sub</p><img src="/pic.svg">');
    draft.page = page;
    draft.files.set("/pic.svg", '"p1"');
    draft.files.set("/bg.png", '"b1"');
    draft.files.set("/site.css", '"c1"');
    draft.texts.set("/site.css", "main{background:url(/bg.png)}");
    await withEntries(["/pic.svg", "/bg.png", "/site.css"], async () => {
      await openDraft({ onScreen: page });
      await beat();
      draft.files.set("/pic.svg", '"p2"');
      draft.files.set("/bg.png", '"b2"');
      draft.stamp = "s2";
      await beat();
      const marked = document.querySelector("img")?.getAttribute("src");
      expect(marked).toContain("_live=");
      // The next update touches only the page's text.
      draft.page = page.replace("Ceramics", "Pottery");
      draft.stamp = "s3";
      await beat();
      expect(document.querySelector("h1")?.textContent).toBe("Pottery");
      expect(document.querySelector("img")?.getAttribute("src")).toBe(marked ?? "");
      expect(document.head.querySelector("style")?.textContent).toContain("/bg.png?_live=");
    });
  });

  test("site markup carrying data-page is replaced, not kept twice", async () => {
    const mark = (p: string): string => p.replace("<main>", '<main data-page="home">');
    draft.page = mark(V1);
    await openDraft({ onScreen: mark(V1) });
    await beat();
    draft.page = mark(V2);
    draft.stamp = "s2";
    await beat();
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelector("h1")?.textContent).toBe("Pottery");
  });
});

/** Run with the page's start time set to `at`, as a page opened then would see it. */
async function openedAt<T>(at: number, run: () => Promise<T>): Promise<T> {
  const real = Object.getOwnPropertyDescriptor(performance, "timeOrigin");
  Object.defineProperty(performance, "timeOrigin", { configurable: true, get: () => at });
  try {
    return await run();
  } finally {
    if (real) Object.defineProperty(performance, "timeOrigin", real);
    else Reflect.deleteProperty(performance, "timeOrigin");
  }
}

/** Run with the browser reporting these files of the page as loaded. */
async function withEntries(files: string[], run: () => Promise<void>): Promise<void> {
  const realEntries = performance.getEntriesByType.bind(performance);
  const entries = files.map((file) => ({ name: location.origin + file }));
  performance.getEntriesByType = ((type: string) =>
    type === "resource" ? entries : realEntries(type)) as unknown as typeof performance.getEntriesByType;
  try {
    await run();
  } finally {
    performance.getEntriesByType = realEntries as typeof performance.getEntriesByType;
  }
}

describe("threads and an open thread window under live update", () => {
  /** The stage's thread with one more message: the agent's answer to a mention. */
  function answered(resolved = false): Record<string, unknown> {
    return {
      id: "t1",
      number: 1,
      page: "/",
      placed: true,
      soughtPage: "/",
      resolved,
      selector: "html > body > main > h1",
      label: "h1 · «Ceramics»",
      messages: [
        { id: "m1", author: "Maxim", mine: true, guest: false, createdAt: "2026-08-19T11:06:00.000Z", body: "Make it Pottery @birta" },
        { id: "m9", author: "Birta", mine: false, guest: false, createdAt: "2026-08-19T11:07:00.000Z", body: "Done, v2" },
      ],
    };
  }

  /** How many times the widget asked for its state. */
  function stateLoads(s: Stage): number {
    return s.calls.filter((c) => c.url.includes("/state")).length;
  }

  test("a moved threads stamp reloads the threads into the open window, typed text kept", async () => {
    draft.threads = "a";
    const s = await openDraft({ state: { threadsStamp: "a" } });
    await openThread(s);
    const box = inRoot<HTMLTextAreaElement>(s.root, ".pop textarea");
    box.value = "unsent reply";
    await beat();
    const before = stateLoads(s);
    await beat();
    expect(stateLoads(s)).toBe(before);

    surfaceState.threads = [answered()];
    surfaceState.threadsStamp = "b";
    draft.threads = "b";
    await beat();
    expect(stateLoads(s)).toBe(before + 1);
    const rows = allInRoot(s.root, ".pop .list > *");
    expect(rows.map((r) => r.textContent).join(" ")).toContain("Done, v2");
    expect(inRoot<HTMLTextAreaElement>(s.root, ".pop textarea").value).toBe("unsent reply");
    // The stamp the state came with is the one held now: nothing more to load.
    await beat();
    expect(stateLoads(s)).toBe(before + 1);
  });

  test("a thread closed elsewhere shows closed in its open window", async () => {
    draft.threads = "a";
    const s = await openDraft({ state: { threadsStamp: "a" } });
    await openThread(s);
    await beat();
    surfaceState.threads = [answered(true)];
    surfaceState.openCount = 0;
    surfaceState.threadsStamp = "b";
    draft.threads = "b";
    await beat();
    expect(inRoot(s.root, ".pop .hd .tog").textContent).toBe("Reopen");
    expect(inRoot(s.root, ".pop .hd .no").classList.contains("done")).toBe(true);
    // A closed thread keeps no pin.
    expect(s.root.querySelector(".pin")).toBeNull();
  });

  test("a thread deleted elsewhere takes its window", async () => {
    draft.threads = "a";
    const s = await openDraft({ state: { threadsStamp: "a" } });
    await openThread(s);
    await beat();
    surfaceState.threads = [];
    surfaceState.threadsStamp = "b";
    draft.threads = "b";
    await beat();
    expect(s.root.querySelector(".pop")).toBeNull();
  });

  test("an open thread window takes a page swap and stays on its element", async () => {
    const s = await openDraft();
    await openThread(s);
    const box = inRoot<HTMLTextAreaElement>(s.root, ".pop textarea");
    box.value = "unsent reply";
    await beat();
    draft.stamp = "s2";
    draft.page = V2;
    await beat();
    expect(document.querySelector("h1")?.textContent).toBe("Pottery");
    expect(reloads).toBe(0);
    expect(s.root.querySelector(".pop")).not.toBeNull();
    expect(inRoot<HTMLTextAreaElement>(s.root, ".pop textarea").value).toBe("unsent reply");
    // The outline of the window's element is drawn on the new heading.
    expect(inRoot<HTMLElement>(s.root, ".anch").style.display).not.toBe("none");
  });

  test("a page with scripts reloads under an open thread and opens it again", async () => {
    const s = await openDraft({ onScreen: WITH_SCRIPT });
    draft.page = WITH_SCRIPT;
    await openThread(s);
    await beat();
    draft.stamp = "s2";
    draft.page = WITH_SCRIPT.replace("Ceramics", "Pottery");
    await beat();
    expect(reloads).toBe(1);
    expect(sessionStorage.getItem("birta-live-mode")).toEndWith(":t1");
    s.teardown();
    stage = null;
    const back = await openedAt(Date.now(), () => openDraft({ onScreen: WITH_SCRIPT }));
    expect(back.root.querySelector(".pop .list")).not.toBeNull();
  });

  test("a reload held by unsent text does not fetch the page every second", async () => {
    const s = await openDraft({ onScreen: WITH_SCRIPT });
    draft.page = WITH_SCRIPT;
    await openThread(s);
    inRoot<HTMLTextAreaElement>(s.root, ".pop textarea").value = "unsent reply";
    await beat();
    draft.stamp = "s2";
    draft.page = WITH_SCRIPT.replace("Ceramics", "Pottery");
    await beat();
    const held = pageFetches;
    await beat();
    await beat();
    expect(pageFetches).toBe(held);
    expect(reloads).toBe(0);
  });

  test("an edit saved after the threads reloaded keeps the agent's answer", async () => {
    draft.threads = "a";
    const s = await openDraft({ state: { threadsStamp: "a" } });
    await openThread(s);
    const box = await startEdit(s, "m1");
    box.value = "Make it Pottery, please";
    box.dispatchEvent(new Event("input"));
    surfaceState.threads = [answered()];
    surfaceState.threadsStamp = "b";
    draft.threads = "b";
    await beat();
    inRoot<HTMLButtonElement>(s.root, '[data-msg="m1"] .ft .row button.go').click();
    await settle();
    const text = allInRoot(s.root, ".pop .list > *").map((r) => r.textContent).join(" ");
    expect(text).toContain("Make it Pottery, please");
    expect(text).toContain("Done, v2");
  });

  test("a delete question stays open while the threads reload", async () => {
    draft.threads = "a";
    const s = await openDraft({ state: { threadsStamp: "a" } });
    await openThread(s);
    inRoot<HTMLButtonElement>(s.root, '[data-msg="m1"] .act button.del').click();
    await tick();
    expect(s.root.querySelector('[data-msg="m1"] .ask')).not.toBeNull();
    surfaceState.threads = [answered()];
    surfaceState.threadsStamp = "b";
    draft.threads = "b";
    await beat();
    expect(allInRoot(s.root, ".pop .list > *").map((r) => r.textContent).join(" ")).toContain("Done, v2");
    expect(s.root.querySelector('[data-msg="m1"] .ask')).not.toBeNull();
  });

  test("a delete question stays open while an edit asks about its own text", async () => {
    draft.threads = "a";
    const s = await openDraft({ state: { threadsStamp: "a" } });
    await openThread(s);
    inRoot<HTMLButtonElement>(s.root, '[data-msg="m2"] .act button.del').click();
    await tick();
    const box = await startEdit(s, "m1");
    box.value = "changed";
    box.dispatchEvent(new Event("input"));
    inRoot<HTMLButtonElement>(s.root, '[data-msg="m1"] .ft .row button:not(.go)').click();
    await tick();
    expect(s.root.querySelector('[data-msg="m1"] .ask.dis')).not.toBeNull();
    const kept = answered();
    const messages = kept.messages as Record<string, unknown>[];
    messages.splice(1, 0, { id: "m2", author: "Maxim", mine: true, guest: false, createdAt: "2026-08-19T11:06:30.000Z", body: "And the subtitle too" });
    surfaceState.threads = [kept];
    surfaceState.threadsStamp = "b";
    draft.threads = "b";
    await beat();
    expect(s.root.querySelector('[data-msg="m2"] .ask:not(.dis)')).not.toBeNull();
  });

  test("unsent text in a thread holds a reload until it is gone", async () => {
    const s = await openDraft({ onScreen: WITH_SCRIPT });
    draft.page = WITH_SCRIPT;
    await openThread(s);
    const box = inRoot<HTMLTextAreaElement>(s.root, ".pop textarea");
    box.value = "unsent reply";
    await beat();
    draft.stamp = "s2";
    draft.page = WITH_SCRIPT.replace("Ceramics", "Pottery");
    await beat();
    expect(reloads).toBe(0);
    box.value = "";
    await beat();
    expect(reloads).toBe(1);
  });
});
