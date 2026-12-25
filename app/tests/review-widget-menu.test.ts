// The Birta menu on the page: what each role finds in it, where it
// stands, and the access and request windows it opens.

import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import { allInRoot, inRoot, openMenu, openStage, tick, type Stage } from "./helpers/review-stage";

const releaseDom = borrowDom("https://p1.birta.site/");

let stage: Stage | null = null;

afterEach(() => {
  stage?.teardown();
  stage = null;
  localStorage.clear();
});

afterAll(() => releaseDom());

/** Mount with state that differs from the stage's usual one. */
async function open(state: Record<string, unknown>): Promise<Stage> {
  stage = await openStage(undefined, state);
  return stage;
}

/** The owner's window as the server answers it. */
function ownerWindow(): Record<string, unknown> {
  return {
    role: "owner",
    access: "link",
    linkRole: "view",
    passwordOn: false,
    indexing: false,
    link: "https://p1.birta.site/",
    nextRole: null,
    owner: { email: "owner@example.com", name: "Owner", you: true },
    members: [{ email: "anna@example.com", name: "Anna", role: "comment", you: false }],
    invites: [{ email: "new@example.com", role: "edit" }],
    requests: [{ id: "r1", email: "bob@example.com", name: "Bob", currentRole: "view", requestedRole: "comment" }],
    requestPending: false,
  };
}

/** The view role's state: no threads, no count, "Comment" and Done only. */
const VIEW_ONLY = {
  viewer: { name: "", guest: false, canResolve: false, canComment: false },
  menu: { role: "view", signedIn: true, access: "link" },
  threads: [],
  openCount: 0,
};

describe("the view role", () => {
  test("gets Comment and Done only, and no count when folded", async () => {
    const s = await open(VIEW_ONLY);
    expect(s.root.querySelector(".menu .n")).toBeNull();
    openMenu(s);
    expect(allInRoot(s.root, ".menu .part").map((el) => el.textContent)).toEqual(["Comment"]);
    expect(s.root.querySelector(".mdone")).not.toBeNull();
  });

  test("Comment opens the request window instead of show mode", async () => {
    const s = await open({
      ...VIEW_ONLY,
      accessWindow: { role: "view", access: "link", linkRole: "view", passwordOn: false, indexing: false, link: "x", nextRole: "comment", requestPending: false },
    });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.comment").click();
    await tick();
    await tick();
    expect(s.root.querySelector(".catch")).toBeNull();
    const win = inRoot(s.root, ".mwin.request");
    expect(win.querySelector(".wh b")?.textContent).toBe("You can't comment");
    // No role to pick: the owner chooses it.
    expect(win.querySelector("select, .ch")).toBeNull();
    inRoot<HTMLButtonElement>(s.root, ".mwin.request .ab.go").click();
    await tick();
    const asked = s.calls.find((call) => call.url.endsWith("/_review/access/request"));
    expect(asked?.method).toBe("POST");
    expect(asked?.body).toEqual({});
  });

  test("a request already waiting says so instead of offering another", async () => {
    const s = await open({
      ...VIEW_ONLY,
      accessWindow: { role: "view", access: "link", linkRole: "view", passwordOn: false, indexing: false, link: "x", nextRole: "comment", requestPending: true },
    });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.comment").click();
    await tick();
    await tick();
    expect(inRoot(s.root, ".mwin.request .sent").textContent).toBe("Request sent.");
    expect(s.root.querySelector(".mwin.request .ab.go")).toBeNull();
  });
});

describe("a guest asking for access", () => {
  test("is offered sign-in first, which comes back to the window", async () => {
    const s = await open({
      ...VIEW_ONLY,
      viewer: { name: "Fox", guest: true, canResolve: false, canComment: false },
      menu: { role: "view", signedIn: false, access: "link" },
      accessWindow: {
        role: "view", access: "link", linkRole: "view", passwordOn: false, indexing: false, link: "x",
        nextRole: "comment", signIn: "https://instance.example/site-access/p1.birta.site?signin=1",
      },
    });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.comment").click();
    await tick();
    await tick();
    inRoot<HTMLButtonElement>(s.root, ".mwin.request .ab.go").click();
    // Nothing is sent: a guest's request starts with signing in.
    expect(s.calls.some((call) => call.url.includes("/access/request"))).toBe(false);
    expect(inRoot(s.root, ".mwin.request .ask .q").textContent).toBe("Sign in to request access.");
  });
});

describe("the access window", () => {
  test("labels the access button by the general access", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "password" } });
    openMenu(s);
    expect(inRoot(s.root, ".menu .part.access").textContent).toBe("Password");
  });

  test("the owner sees the people, the invites and the requests, and changes them here", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "link" }, accessWindow: ownerWindow() });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    const people = allInRoot(s.root, ".mwin.access .people .person .who").map((el) => el.textContent);
    expect(people).toEqual(["Owneryou", "Annaanna@example.com", "new@example.cominvite sent"]);
    expect(inRoot(s.root, ".mwin.access .rq b").textContent).toBe("bob@example.com");
    // The window's head wears the access label, its foot the address.
    expect(inRoot(s.root, ".mwin.access .wh .chip").textContent).toBe("Link");
    expect(inRoot(s.root, ".mwin.access .wf .addr").textContent).toBe("p1.birta.site");

    // An invitation goes out with the role picked beside it.
    const field = inRoot<HTMLInputElement>(s.root, ".mwin.access input[type=email]");
    field.value = "zoe@example.com";
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .invite .ab.go").click();
    await tick();
    expect(s.calls.find((call) => call.url.endsWith("/access/invite"))?.body).toEqual({
      email: "zoe@example.com",
      role: "edit",
    });

    // No password set yet: the switch is off and there is nothing to copy.
    expect(inRoot(s.root, ".mwin.access .nest .sw").getAttribute("aria-checked")).toBe("false");
    expect(s.root.querySelector(".mwin.access .pwbox")).toBeNull();
  });

  test("the owner picks who opens the site from a list with a tick", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "link" }, accessWindow: ownerWindow() });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .gline .ch.lead").click();
    const items = allInRoot<HTMLButtonElement>(s.root, ".chl .chi");
    expect(items.map((el) => el.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    items[0].click();
    await tick();
    expect(s.calls.find((call) => call.url.endsWith("/access/general"))?.body).toEqual({ access: "invited" });
    expect(s.root.querySelector(".chl")).toBeNull();
  });

  test("a real press inside the list does not close it before its click; one on the page does", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "link" }, accessWindow: ownerWindow() });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    // The site's root is closed: the document sees a press inside it retargeted to the
    // host, without the nodes inside. The stage opens the root, so the press says so.
    const root = s.root;
    const press = (el: Element): void => {
      const event = new Event("pointerdown", { bubbles: true, composed: true });
      Object.defineProperty(event, "composedPath", {
        value(this: Event): EventTarget[] {
          const path = Event.prototype.composedPath.call(this).flatMap((node) => (node ? [node] : []));
          if (this.currentTarget !== document) return path;
          return path.filter((node) => !(node instanceof Node) || !root.contains(node));
        },
      });
      el.dispatchEvent(event);
    };
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .gline .ch.lead").click();
    const item = allInRoot<HTMLButtonElement>(s.root, ".chl .chi")[0];
    press(item);
    expect(s.root.querySelector(".chl")).not.toBeNull();
    item.click();
    await tick();
    expect(s.calls.find((call) => call.url.endsWith("/access/general"))?.body).toEqual({ access: "invited" });

    inRoot<HTMLButtonElement>(s.root, ".mwin.access .gline .ch.lead").click();
    press(document.body);
    expect(s.root.querySelector(".chl")).toBeNull();
  });

  test("switching the password on asks for its value first", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "link" }, accessWindow: ownerWindow() });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .nest .sw").click();
    expect(s.calls.some((call) => call.url.endsWith("/access/password"))).toBe(false);
    inRoot<HTMLInputElement>(s.root, ".mwin.access input.pw").value = "open-sesame";
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .pwedit .ab.go").click();
    await tick();
    expect(s.calls.find((call) => call.url.endsWith("/access/password"))?.body).toEqual({ on: true, password: "open-sesame" });
  });

  test("the owner sees the current password and copies it", async () => {
    const window = { ...ownerWindow(), access: "link", passwordOn: true, password: "open-sesame" };
    const s = await open({ menu: { role: "owner", signedIn: true, access: "password" }, accessWindow: window });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    expect(inRoot(s.root, ".mwin.access .pwbox span").textContent).toBe("open-sesame");
    expect(inRoot(s.root, ".mwin.access .pwbox .ib").getAttribute("aria-label")).toBe("Copy the password");
  });

  test("taking someone's access away asks first", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "link" }, accessWindow: ownerWindow() });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    // The member's role list ends with "Remove access", which asks first.
    allInRoot<HTMLButtonElement>(s.root, ".mwin.access .person .ch")[0].click();
    inRoot<HTMLButtonElement>(s.root, ".chl .chi.bad").click();
    expect(s.calls.some((call) => call.url.endsWith("/access/remove"))).toBe(false);
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .ask button.yes").click();
    await tick();
    expect(s.calls.find((call) => call.url.endsWith("/access/remove"))?.body).toEqual({ email: "anna@example.com" });
  });

  test("a refusal is said in the window, which stays", async () => {
    const s = await open({ menu: { role: "owner", signedIn: true, access: "link" }, accessWindow: ownerWindow() });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    s.refuse("already_invited");
    inRoot<HTMLInputElement>(s.root, ".mwin.access input[type=email]").value = "new@example.com";
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .invite .ab.go").click();
    await tick();
    await tick();
    // The stage's strings have no word for this code, so the generic one stands in.
    expect(inRoot(s.root, ".mwin.access .err").textContent).toBe("Something went wrong.");
    expect(s.root.querySelector(".mwin.access .people")).not.toBeNull();
  });

  test("a member sees the list read-only", async () => {
    const window = { ...ownerWindow(), role: "comment", nextRole: "edit", requests: [] };
    const s = await open({ menu: { role: "comment", signedIn: true, access: "link" }, accessWindow: window });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    expect(s.root.querySelector(".mwin.access .ch")).toBeNull();
    expect(s.root.querySelector(".mwin.access input")).toBeNull();
    expect(inRoot(s.root, ".mwin.access .req .ab.go").textContent).toBe("Request access to the project");
    expect(allInRoot(s.root, ".mwin.access .person .pr").map((el) => el.textContent)).toContain("Can comment");
  });

  /** The window of someone who opened the project by link: no people list. */
  function linkWindow(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      role: "comment", access: "link", linkRole: "comment", passwordOn: false, indexing: false,
      link: "https://p1.birta.site/", nextRole: "edit", requestPending: false, ...extra,
    };
  }

  async function openLinkWindow(window: Record<string, unknown>, signedIn: boolean): Promise<Stage> {
    const s = await open({ menu: { role: "comment", signedIn, access: "link" }, accessWindow: window });
    openMenu(s);
    inRoot<HTMLButtonElement>(s.root, ".menu .part.access").click();
    await tick();
    await tick();
    return s;
  }

  test("an account by link sees the access, its role by link and a personal request", async () => {
    const s = await openLinkWindow(linkWindow(), true);
    const body = inRoot(s.root, ".mwin.access .wb");
    // The access first, then the role with the request beside it, then what the request is.
    expect(Array.from(body.children).map((el) => el.className)).toEqual(["ga", "arow", "mute"]);
    expect(inRoot(s.root, ".mwin.access .arow .sl").textContent).toBe("Your role by linkCan comment");
    expect(inRoot(s.root, ".mwin.access .wb > .mute").textContent).toBe("The request is personal.");
    expect(s.root.querySelector(".mwin.access .people")).toBeNull();
    expect(body.textContent).not.toContain("Managed by the owner.");
  });

  test("a guest by link is told it signs in first, and the question stands under the role row", async () => {
    const s = await openLinkWindow(linkWindow({ signIn: "https://instance.example/site-access/p1.birta.site?signin=1" }), false);
    expect(inRoot(s.root, ".mwin.access .wb > .mute").textContent).toBe("Sign in first.");
    inRoot<HTMLButtonElement>(s.root, ".mwin.access .req .ab.go").click();
    expect(s.calls.some((call) => call.url.includes("/access/request"))).toBe(false);
    const ask = inRoot(s.root, ".mwin.access .ask");
    expect(ask.previousElementSibling?.className).toBe("arow");
    expect(ask.parentElement?.classList.contains("wb")).toBe(true);
  });
});

describe("the menu's handle", () => {
  test("folded, it says Tools beside the mark and is named by it; unfolded, the mark alone is named", async () => {
    const s = await open({});
    const folded = inRoot<HTMLButtonElement>(s.root, ".menu .logo");
    expect(folded.classList.contains("named")).toBe(true);
    expect(inRoot(s.root, ".menu .logo .name").textContent).toBe("Tools");
    expect(folded.hasAttribute("aria-label")).toBe(false);
    openMenu(s);
    const unfolded = inRoot<HTMLButtonElement>(s.root, ".menu .logo");
    expect(unfolded.querySelector(".name")).toBeNull();
    expect(unfolded.getAttribute("aria-label")).toBe("Review menu");
  });
});

describe("where the menu stands", () => {
  test("a drag moves it and the spot is kept; a click without moving unfolds it", async () => {
    const s = await open({});
    const logo = inRoot<HTMLButtonElement>(s.root, ".menu .logo");
    logo.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: 20, clientY: 700, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 300, clientY: 400 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 300, clientY: 400 }));
    expect(localStorage.getItem("birta-menu-spot")).not.toBeNull();
    expect(inRoot(s.root, ".menu").classList.contains("open")).toBe(false);

    logo.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: 300, clientY: 400, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 300, clientY: 400 }));
    expect(inRoot(s.root, ".menu").classList.contains("open")).toBe(true);
  });
});

describe("Make your own page", () => {
  const CHAT = "https://instance.example/chat";

  test("a reader with nothing of their own gets it last, opening the chat in a new tab", async () => {
    const s = await open({ ...VIEW_ONLY, menu: { ...VIEW_ONLY.menu, makeOwn: CHAT } });
    openMenu(s);
    const parts = allInRoot(s.root, ".menu .part");
    expect(parts.map((el) => el.textContent)).toEqual(["Comment", "Make your own page"]);
    const link = parts.at(-1) as HTMLAnchorElement;
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(CHAT);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener");
    // A separator stands between it and the review controls.
    expect(link.previousElementSibling?.classList.contains("sep")).toBe(true);
  });

  test("a guest who may comment gets it after their own controls", async () => {
    const s = await open({
      viewer: { name: "Fox", guest: true, canResolve: false, canComment: true },
      menu: { role: "comment", signedIn: false, access: "link", makeOwn: CHAT },
    });
    openMenu(s);
    const link = allInRoot<HTMLAnchorElement>(s.root, ".menu .part").at(-1);
    expect(link?.textContent).toBe("Make your own page");
    expect(link?.getAttribute("href")).toBe(CHAT);
  });

  test("is not there without the link", async () => {
    const s = await open(VIEW_ONLY);
    openMenu(s);
    expect(s.root.querySelector(".menu .makeown")).toBeNull();
  });

  test("is not there while the menu is folded", async () => {
    const s = await open({ ...VIEW_ONLY, menu: { ...VIEW_ONLY.menu, makeOwn: CHAT } });
    expect(s.root.querySelector(".menu .makeown")).toBeNull();
  });
  test("on a narrow screen it keeps to its glyph, so Done stays on the screen", async () => {
    const s = await open({ ...VIEW_ONLY, menu: { ...VIEW_ONLY.menu, makeOwn: CHAT } });
    openMenu(s);
    const menu = inRoot<HTMLElement>(s.root, ".menu");
    const link = inRoot<HTMLAnchorElement>(s.root, ".menu .makeown");
    // No layout here: give the menu a phone's width and the window a phone's screen.
    Object.defineProperty(menu, "offsetWidth", { configurable: true, get: () => 385 });
    const doc = document.documentElement;
    const screen = (w: number): void => {
      Object.defineProperty(doc, "clientWidth", { configurable: true, get: () => w });
      window.dispatchEvent(new Event("resize"));
    };
    screen(375);
    expect(menu.classList.contains("tight")).toBe(true);
    // The link is still named for a screen reader and on hover.
    expect(link.getAttribute("aria-label")).toBe("Make your own page");
    expect(link.title).toBe("Make your own page");
    screen(1280);
    expect(menu.classList.contains("tight")).toBe(false);
    delete (doc as unknown as Record<string, unknown>).clientWidth;
  });

  test("when even its glyph does not fit, it steps aside rather than push Done off", async () => {
    // A reader who can comment has Threads and Access too: a phone has no room left.
    const s = await open({ ...VIEW_ONLY, menu: { role: "comment", signedIn: true, access: "link", makeOwn: CHAT } });
    openMenu(s);
    const menu = inRoot<HTMLElement>(s.root, ".menu");
    // No layout here: the menu measures wide until the link is gone from it.
    Object.defineProperty(menu, "offsetWidth", {
      configurable: true,
      get: () => (menu.classList.contains("crowded") ? 300 : menu.classList.contains("tight") ? 370 : 420),
    });
    const doc = document.documentElement;
    Object.defineProperty(doc, "clientWidth", { configurable: true, get: () => 375 });
    window.dispatchEvent(new Event("resize"));
    expect(menu.classList.contains("crowded")).toBe(true);
    Object.defineProperty(doc, "clientWidth", { configurable: true, get: () => 1280 });
    window.dispatchEvent(new Event("resize"));
    expect(menu.classList.contains("crowded")).toBe(false);
    expect(menu.classList.contains("tight")).toBe(false);
    delete (doc as unknown as Record<string, unknown>).clientWidth;
  });
});
