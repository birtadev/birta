// A version page with the review widget running on it, for the tests that drive it.
//
// The widget is plain script served onto someone else's page, so a test runs it the
// way the browser does — `new Function(source)()` — and then has to stand in for
// three things the browser would have provided: the version host that answers its
// calls, hit-testing (happy-dom has no layout, so nothing is ever "under the
// cursor"), and a way back out, because a mounted widget cannot unmount itself.
//
// The way out matters more than it looks. Every mount leaves listeners on the window,
// including the one that owns the exit key; leave them behind and a test that asserts
// the page gets a keystroke is answered by the widget of three tests ago. So the
// stage records what the mount registered and takes exactly that back off again.

import { reviewWidgetSource } from "@/lib/review/asset";

export interface ReviewCall {
  method: string;
  url: string;
  body: unknown;
  /** The widget's own way out of a call that never comes back. */
  signal: AbortSignal | null;
}

export interface Stage {
  /** Whatever the widget has drawn. */
  root: ShadowRoot;
  /** Every call it made to the version host, in order. */
  calls: ReviewCall[];
  /** Answer the calls from here on with this refusal code, or `null` to stop. */
  refuse: (code: string | null) => void;
  /** Hold every call in flight; the returned function lets them finish. */
  hold: () => () => void;
  /** What the widget finds under the cursor — there is no layout to ask. */
  pointAt: (el: Element | null) => void;
  /** Put the globals, the page and the widget's listeners back. */
  teardown: () => void;
}

export const STRINGS = {
  locale: "en",
  ui: {
    pick: "Click",
    placeholder: "What should change?",
    replyPlaceholder: "Reply",
    send: "Send",
    cancel: "Cancel",
    done: "Done",
    save: "Save",
    edit: "Edit",
    remove: "Delete",
    edited: "edited",
    resolve: "Resolve",
    reopen: "Reopen",
    confirmMessage: "Delete this message?",
    confirmThread: "Delete this remark?",
    close: "Close",
    discardRemark: "Discard this remark?",
    discardEdit: "Discard this edit?",
    keep: "Keep",
    discard: "Discard",
    missing: "Gone.",
    guest: "guest",
    you: "you",
    agent: "agent",
    agentFallback: "Agent",
    placeholderMention: "What should change? @ to call an agent",
    replyPlaceholderMention: "Reply… @ to call an agent",
    agents: "Agents",
    builtInAgent: "built-in",
    mentionMove: "select",
    mentionPick: "insert",
    mentionClose: "close",
    openAction: "Open",
    menuName: "Review menu",
    menuTools: "Tools",
    menuComment: "Comment",
    menuThreads: "Threads",
    menuMakeOwn: "Make your own page",
    accessPrivate: "Private",
    accessLink: "Link",
    accessPassword: "Password",
    tabOpen: "Open",
    tabResolved: "Resolved",
    noThreads: "No threads here yet.",
    accessTitle: "Project access",
    cantComment: "You can't comment",
    yourRole: "Your role",
    yourLinkRole: "Your role by link",
    requestHintGuest: "Sign in first.",
    requestHintLink: "The request is personal.",
    roleEdit: "Can edit",
    roleComment: "Can comment",
    roleView: "Can view",
    roleOwner: "owner",
    whoOpens: "Who opens the site",
    role: "Role",
    roleEditHint: "Edits",
    roleCommentHint: "Comments",
    roleViewHint: "Views",
    noteInvited: "Only people on the list.",
    notePassword: "By link and password.",
    noteLink: "Anyone with the link.",
    managedByOwner: "Managed by the owner.",
    invitedOnly: "Invited only",
    anyoneWithLink: "Anyone with the link",
    linkRole: "Role by link",
    passwordToggle: "Password",
    passwordPlaceholder: "New password",
    changePassword: "Change the password",
    indexing: "Search engine indexing",
    indexingInvited: "Not while invited only.",
    indexingPassword: "Not with a password.",
    indexingOn: "Can show up in search.",
    emailPlaceholder: "name@example.com",
    invite: "Invite",
    inviteRole: "Role for the invitation",
    inviteSent: "invite sent",
    removePerson: "Remove access",
    confirmRemove: "Remove this person's access?",
    asksForAccess: "asks for access",
    roleToGrant: "Role to grant",
    grant: "Grant",
    decline: "Decline",
    copyLink: "Copy link",
    copied: "Link copied",
    copyPassword: "Copy the password",
    passwordCopied: "Password copied",
    requestAccessProject: "Request access to the project",
    ownerChooses: "The owner will choose your role.",
    requestSent: "Request sent.",
    signInToRequest: "Sign in to request access.",
    signIn: "Sign in",
    unplacedMark: "unplaced",
    replies: "Replies",
    pastNotice: "This is a past version. Remarks go on the newer one.",
    pastAction: "Go to the newer version",
    notOnVersion: "Element not on this version",
    tabRemark: "Remark",
    tabText: "Text",
    tabStyle: "Style",
    restoreText: "Restore",
    resetValue: "Reset",
    ownValue: "Own value",
    pickColor: "Pick a color",
    newText: "New text",
    newStyle: "New style",
    "style:color": "Text color",
    "style:background-color": "Background",
    "style:font-size": "Font size",
    "style:font-weight": "Weight",
    "style:line-height": "Line height",
    "style:text-align": "Align",
    "style:padding": "Padding",
    "style:margin": "Margin",
    "style:border-radius": "Corner radius",
    "preset:font-weight:700": "Bold",
    "preset:text-align:center": "Center",
  },
  errors: {
    generic: "Something went wrong.",
    too_long: "Too long.",
    text_too_long: "The new text is too long.",
    bad_style: "Fix the marked values on the Style tab.",
    version_full: "This project has no room for more messages.",
  },
};

/** The thread the stage's version already holds: two messages, both the reader's. */
function thread(): unknown {
  return {
    id: "t1",
    number: 1,
    page: "/",
    placed: true,
    soughtPage: "/",
    resolved: false,
    selector: "html > body > main > h1",
    label: "h1 · «Ceramics»",
    messages: [
      {
        id: "m1",
        author: "Maxim",
        mine: true,
        guest: false,
        createdAt: "2026-08-19T11:06:00.000Z",
        body: "Headline runs to three lines",
      },
      {
        id: "m2",
        author: "Maxim",
        mine: true,
        guest: false,
        createdAt: "2026-08-19T11:09:00.000Z",
        body: "And the subtitle too",
      },
    ],
  };
}

/** What the version host puts in the body of each call the widget makes. */
function answerFor(url: string, method: string, state: Record<string, unknown>): unknown {
  // The menu's access window: every call answers with the window as the
  // test says it stands.
  if (url.includes("/_review/access")) return state.accessWindow ?? {};
  if (url.includes("/state")) {
    return {
      page: "/",
      strings: STRINGS,
      viewer: { name: "Maxim", guest: false, canComment: true, canResolve: true },
      menu: { role: "edit", signedIn: true, access: "link" },
      actual: true,
      projectLink: "https://instance.example/remarks/p1",
      openCount: 1,
      threads: [thread()],
      ...state,
    };
  }
  if (url.includes("/resolve")) return { resolved: true, openCount: 0 };
  if (method === "DELETE") return { openCount: 0, threadDeleted: true };
  if (method === "PATCH") return { editedAt: "2026-08-19T12:00:00.000Z" };
  if (url.includes("/threads/")) {
    return {
      message: {
        id: "m3",
        author: "Maxim",
        mine: true,
        guest: false,
        createdAt: "2026-08-19T12:01:00.000Z",
        body: "A reply",
      },
      openCount: 1,
    };
  }
  return {
    thread: {
      id: "t2",
      number: 2,
      page: "/",
      placed: true,
      soughtPage: "/",
      resolved: false,
      selector: "html > body > main > p",
      label: "p · «Sub»",
      messages: [],
    },
    openCount: 2,
  };
}

/** One turn of the event loop — what the widget's own deferred focus waits for. */
export function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** One element the widget drew, or a failure naming what was missing. */
export function inRoot<T extends Element>(root: ShadowRoot, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`the widget drew no ${selector}`);
  return el;
}

/** Every element matching, as an array a test can count and index. */
export function allInRoot<T extends Element>(root: ShadowRoot, selector: string): T[] {
  return [...root.querySelectorAll<T>(selector)];
}

/** Write in one of the widget's boxes, as a reviewer typing into it would. */
export function typeIn(area: HTMLTextAreaElement, text: string): void {
  area.focus();
  area.value = text;
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Press a key on the page. Dispatched on the body so it travels the whole way the
 * browser's would — the widget listens on the window, in the capture phase, which is
 * what lets it take a key away from the page before the page sees it.
 */
export function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  document.body.dispatchEvent(event);
  return event;
}

/** A click where the reviewer is pointing; the catcher reads the point, not the target. */
export function clickAt(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
}

/** A widget running on the page, and the way to take it back off again. */
export interface Mount {
  /** What it drew, or null when the test left its root sealed, as the page gets it. */
  root: ShadowRoot | null;
  /** Its listeners, its observers, its element and history's wrappers, all undone. */
  teardown: () => void;
}

/**
 * Run the widget the way the browser does. A test reaches for this directly only when
 * the mount itself is the subject — a root that has to stay sealed, a viewer with no
 * access at all; everything that drives the widget goes through openStage instead.
 */
export async function mountWidget(options: { sealed?: boolean } = {}): Promise<Mount> {
  // The widget seals its root against the page; a test has to be let in.
  const realAttach = Element.prototype.attachShadow;
  if (!options.sealed) {
    Element.prototype.attachShadow = function attach(this: Element) {
      return realAttach.call(this, { mode: "open" });
    } as typeof Element.prototype.attachShadow;
  }

  // Recorded so the mount can be undone: a widget cannot take its own listeners off,
  // nor disconnect its own observers — and both answer the next test's DOM otherwise.
  const listeners: [string, EventListenerOrEventListenerObject][] = [];
  const observers: { disconnect: () => void }[] = [];
  const realResize = window.ResizeObserver;
  const realMutation = window.MutationObserver;
  window.ResizeObserver = function (callback: ResizeObserverCallback) {
    const observer = new realResize(callback);
    observers.push(observer);
    return observer;
  } as unknown as typeof ResizeObserver;
  window.MutationObserver = function (callback: MutationCallback) {
    const observer = new realMutation(callback);
    observers.push(observer);
    return observer;
  } as unknown as typeof MutationObserver;
  const realAdd = window.addEventListener.bind(window);
  const realPush = history.pushState;
  const realReplace = history.replaceState;
  window.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    listeners.push([type, listener]);
    realAdd(type, listener, options);
  } as typeof window.addEventListener;

  new Function(reviewWidgetSource())();
  await tick();
  window.addEventListener = realAdd as typeof window.addEventListener;
  window.ResizeObserver = realResize;
  window.MutationObserver = realMutation;
  Element.prototype.attachShadow = realAttach;

  const host = document.querySelector("[data-birta-review]");
  return {
    root: host?.shadowRoot ?? null,
    teardown: () => {
      // Capture and bubble both, because the widget registers in both phases and a
      // listener left on the window answers the next test's keystrokes.
      for (const [type, listener] of listeners) {
        window.removeEventListener(type, listener, true);
        window.removeEventListener(type, listener, false);
      }
      for (const observer of observers) observer.disconnect();
      history.pushState = realPush;
      history.replaceState = realReplace;
      host?.remove();
    },
  };
}

/**
 * Mount the widget on a page of the given markup and hand back everything a test
 * needs to drive it. Always paired with `stage.teardown()` in an afterEach.
 */
export async function openStage(
  html = "<main><h1>Ceramics</h1><p>Sub</p></main>",
  // Fields of the version's state that differ from the stage's usual one.
  state: Record<string, unknown> = {},
): Promise<Stage> {
  document.body.innerHTML = html;

  const calls: ReviewCall[] = [];
  let refusal: string | null = null;
  let gate: Promise<void> | null = null;
  let under: Element | null = null;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    calls.push({
      method,
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      signal: init?.signal ?? null,
    });
    if (gate) await gate;
    if (refusal && !String(url).includes("/state")) {
      return new Response(JSON.stringify({ code: refusal }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify(answerFor(String(url), method, state)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;

  // No layout, so nothing is ever under a point: the test says what is.
  const realFromPoint = document.elementsFromPoint;
  document.elementsFromPoint = (): Element[] => (under ? [under] : []);

  const mount = await mountWidget();
  if (!mount.root) throw new Error("the widget did not mount");

  return {
    root: mount.root,
    calls,
    refuse: (code) => {
      refusal = code;
    },
    hold: () => {
      let release = (): void => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        gate = null;
        release();
      };
    },
    pointAt: (el) => {
      under = el;
    },
    teardown: () => {
      mount.teardown();
      globalThis.fetch = realFetch;
      document.elementsFromPoint = realFromPoint;
      document.body.innerHTML = "";
    },
  };
}

// --- driving it -----------------------------------------------------------
//
// The four ways into what the widget can hold open, in one place: the suites that
// exercise the keyboard and the discard question both start from these, and a copy
// each would mean one of them failing for a reason that is not its subject.

/** Unfold the Birta menu by its logo, unless it is already open. */
export function openMenu(stage: Stage): void {
  if (stage.root.querySelector(".menu.open")) return;
  inRoot<HTMLButtonElement>(stage.root, ".menu .logo").click();
}

/** Turn show mode on: unfolding the menu does it, "Comment" brings it back. */
export function show(stage: Stage): void {
  openMenu(stage);
  const comment = inRoot<HTMLButtonElement>(stage.root, ".menu .part.comment");
  if (!comment.classList.contains("on")) comment.click();
}

/** Open a brand-new remark on the paragraph, and hand back its box. */
export async function newRemark(stage: Stage): Promise<HTMLTextAreaElement> {
  show(stage);
  stage.pointAt(document.querySelector("p"));
  clickAt(inRoot(stage.root, ".catch"));
  await tick();
  return inRoot<HTMLTextAreaElement>(stage.root, ".pop textarea");
}

/** Open the thread the version already holds. */
export async function openThread(stage: Stage): Promise<void> {
  show(stage);
  inRoot<HTMLButtonElement>(stage.root, ".pin").click();
  await tick();
}

/** Start editing one of the reader's own messages, and hand back its box. */
export async function startEdit(stage: Stage, id: string): Promise<HTMLTextAreaElement> {
  inRoot<HTMLButtonElement>(stage.root, `[data-msg="${id}"] .act button`).click();
  await tick();
  return inRoot<HTMLTextAreaElement>(stage.root, `[data-msg="${id}"] .ft textarea`);
}
