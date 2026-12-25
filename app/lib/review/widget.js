// Review widget for a version address.
//
// Plain browser script, no build step and no dependencies: it is served onto a page
// the owner published, so it must not assume anything about that page — hence a
// CLOSED shadow root for every pixel it draws and not a single write into the site's
// own DOM. It is one of the fragments lib/review/asset.ts assembles into one script;
// README.md in this folder says what each of them holds and how they fit together.
//
// All it does on the page: a menu that toggles two modes
// (the menu itself is menu.js).
// In "show" it paints pins, highlights the element under the cursor and swallows the
// page's own clicks so a link cannot carry the reviewer away mid-remark. Everything
// that CLOSES one of those things — the exit key, the menu on the way out, a click
// that moves to another element — goes through closing.js first.
//
// Some of what it declares looks unused to a linter reading this file alone: the
// callers are in panels.js and boot.js, which share this closure once asset.ts has
// joined the fragments.
/* eslint-disable @typescript-eslint/no-unused-vars */

const D = document;
const W = window;
// The path the site sits under: empty on its own host, the site's path and its viewer
// key on an instance of one address, read off the widget's own tag.
const ROOT = (function () {
  const tag = document.querySelector("script[data-birta-root]");
  return tag === null ? "" : tag.getAttribute("data-birta-root") || "";
})();
const API = ROOT + "/" + REVIEW_PREFIX;
// Whether the page runs in the panel's frame on an instance of one address:
// leaving the page then means leaving the panel's page around it too.
const FRAMED = ROOT.indexOf("/~") >= 0 && window.parent !== window;

// What proves, on an instance of one address, that this page is the one the panel framed
// for its reader: sent with every call to the menu. Only the panel's page
// around the frame holds it, and hands it over when asked; empty on a site's own host.
// A page opened some other way gets none, and its menu calls are refused.
let PROOF = "";
const PROOF_READY = !FRAMED
  ? Promise.resolve()
  : new Promise((resolve) => {
      addEventListener("message", (e) => {
        if (e.source !== parent || !e.data || e.data.birta !== "proof" || typeof e.data.proof !== "string") return;
        PROOF = e.data.proof;
        resolve();
      });
      // The key in this page's own address is what the panel's page checks before answering.
      parent.postMessage({ birta: "proof?", root: ROOT }, "*");
      // A frame no panel page answers stays without: its calls are refused, not held.
      setTimeout(resolve, 5000);
    });

/** The headers of a call to the menu: the body's type, and the proof when there is one. */
function apiHeaders(json) {
  const headers = json ? { "Content-Type": "application/json" } : {};
  if (PROOF !== "") headers["X-Birta-Proof"] = PROOF;
  return headers;
}
// The widget's own tag in a fetched copy of the page, split where its digest goes.
const WIDGET_TAG = ROOT === "" ? WIDGET_TAG_PLAIN : WIDGET_TAG_ROOTED.split("\u0001").join(ROOT).split("\u0000");

/** Go to an address in the whole tab: a sign-in cannot happen inside the panel's frame. */
function openInTab(url) {
  if (FRAMED) window.open(url, "_top");
  else location.assign(url);
}

/** The page's path inside the site, without the root it is served under. */
function sitePath(pathname) {
  if (ROOT === "" || !pathname.startsWith(ROOT)) return pathname;
  return pathname.slice(ROOT.length) || "/";
}
// How long one call to the review surface may take before it is abandoned. Long
// enough for a phone on a bad connection, short enough that a widget waiting out a
// send comes back to life while the reviewer is still looking at it.
const CALL_TIMEOUT = 20000;

let S = { locale: "en", ui: {}, errors: {} };
// Who the server says is reading: the name their remarks are signed with, whether
// that name is a nickname it issued them, and whether they may close a
// thread. No id — telling one's own messages apart is answered per message, by the
// server, because this script shares an origin with whatever the published page runs.
// Read by panels.js too, which shares this closure once asset.ts has joined them.
let viewer = { name: "", guest: false, canResolve: false };
let threads = [];
let openCount = 0;
let shown = false;

let host = null;
let shadow = null;
let catcher = null;
let hoverBox = null;
let tip = null;
let pins = [];
let hoverEl = null;
let frameJob = 0;
let popup = null;
let anchorBox = null;
let anchorEl = null;
let hinted = false;
let namePlate = null;
// The page key as the SERVER spelled it. Threads are stored against it, so this is
// what the pins are matched on — the widget's own idea of the path only ever travels
// as a question.
let pageKey = "/";
// Set when the page's own markup has changed since pins were last placed, so a lost
// element is looked for again — and only then.
let domMoved = true;

/**
 * The page to ASK about — the browser's own view of where it is. What comes back is
 * the key the server actually files threads under (`pageKey`), which is what pins are
 * matched on; this only has to be close enough to name the same page. The trailing
 * index.html is dropped because the edge adds it on the way in, and a doubled leading
 * slash because a URL parser reads it as protocol-relative.
 */
function pagePath() {
  // A folder's start document names the page its remarks live under, so the folder
  // and ".../index.md" are one page — as the folder and its index.html are.
  const filed = document.querySelector("[data-birta-doc][data-birta-page]");
  const named = filed === null ? null : filed.getAttribute("data-birta-page");
  if (named) return named + location.search;
  const trimmed = sitePath(location.pathname).replace(/(^|\/)index\.html$/, "$1");
  // Collapsed the way the server collapses it: a doubled leading slash is
  // protocol-relative to a URL parser, so a remark left on "//promo/" is stored on
  // "/" — and a key that did not agree would look for pins that are filed elsewhere.
  const pathname = trimmed.startsWith("//") ? "/" : trimmed;
  const query = new URLSearchParams(location.search).toString();
  return (pathname === "" ? "/" : pathname) + (query ? "?" + query : "");
}

/** Threads whose pin is on the page currently open. */
function here() {
  return threads.filter((t) => t.placed && t.page === pageKey);
}

// --- viewport -------------------------------------------------------------

/**
 * Where the visible screen sits, in the coordinate space getBoundingClientRect
 * uses. On a page wider than the phone, position:fixed resolves against the layout
 * viewport rather than against what can be seen, so corner-anchored UI lands off
 * screen; the host's own rect plus visualViewport is the difference.
 */
function viewBox() {
  const rect = host ? host.getBoundingClientRect() : null;
  if (!rect || !rect.width) {
    const doc = D.documentElement;
    return { l: 0, t: 0, r: doc.clientWidth, b: doc.clientHeight, w: doc.clientWidth, h: doc.clientHeight, fl: 0, fb: doc.clientHeight };
  }
  const vv = W.visualViewport;
  const l = rect.left + (vv ? vv.offsetLeft : 0);
  const t = rect.top + (vv ? vv.offsetTop : 0);
  const w = vv ? vv.width : rect.width;
  const h = vv ? vv.height : rect.height;
  return { l: l, t: t, r: l + w, b: t + h, w: w, h: h, fl: rect.left, fb: rect.bottom };
}

/** Publish the gap between the fixed containing block and the visible screen. */
function frame() {
  if (!host) return;
  const box = viewBox();
  // Important, like the rest of the host's inline style: a site rule on the host
  // could otherwise set these custom properties under the widget.
  host.style.setProperty("--vl", Math.max(0, box.l - box.fl) + "px", "important");
  host.style.setProperty("--vb", Math.max(0, box.fb - box.b) + "px", "important");
  host.style.setProperty("--vw", box.w + "px", "important");
}

// --- shell ----------------------------------------------------------------

/** One element, in the shape nearly every piece of this widget wants it. */
function make(tag, className, text) {
  const el = D.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

/**
 * The two-button question both of this widget's confirmations are drawn as: what is
 * being asked, the way out and the way through. Inline rather than a browser dialog —
 * that would throw the reviewer out of the page they are reading and answer in the
 * browser's language rather than in the one the rest of this widget speaks.
 */
function askRow(className, question, noLabel, yesLabel, onNo, onYes) {
  const ask = make("div", className);
  ask.appendChild(make("span", "q", question));
  const no = make("button", null, noLabel);
  no.addEventListener("click", onNo);
  ask.appendChild(no);
  const yes = make("button", "yes", yesLabel);
  yes.addEventListener("click", onYes);
  ask.appendChild(yes);
  return ask;
}

/** Remove whatever matches inside the shadow root, if anything does. */
function drop(selector) {
  const el = shadow && shadow.querySelector(selector);
  if (el) el.remove();
}

/** Raise the shadow host and the two things that live in it from the first paint. */
function build() {
  host = D.createElement("div");
  host.setAttribute("data-birta-review", "");
  host.setAttribute("style", HOST_STYLE);
  shadow = host.attachShadow({ mode: "closed" });
  const style = D.createElement("style");
  style.textContent = STYLE;
  shadow.appendChild(style);

  catcher = make("div", "catch");
  catcher.addEventListener("mousemove", onMove);
  catcher.addEventListener("mouseleave", clearHover);
  catcher.addEventListener("click", onPick);
  // The catcher is never a place for the focus: a click on the page keeps it in the
  // window's field while the question is up, a send is in the air or the click lands
  // on the window's own element.
  catcher.addEventListener("mousedown", (event) => event.preventDefault());
  // The document page announces its diagram window opening and closing (page-script.js).
  D.addEventListener("birta:diagram-window", onDiagramWindow);
  // A block folding or unfolding moves the pins in it; the event does not bubble.
  D.addEventListener("toggle", onFrame, true);

  tip = make("div", "tip");
  tip.style.display = "none";

  // A past version shows no menu, only the notice render() puts up.
  buildMenu();

  D.body.appendChild(host);
  lift();
  // A popover or modal the site opens later lands above ours in the top layer.
  D.addEventListener("toggle", onSiteLayer, true);
  frame();
}

/**
 * The line telling a guest what they are signing with. Only for a guest
 * — anyone else knows their own name — and only in show mode, since hide mode's whole
 * promise is that the page looks exactly as a visitor gets it.
 */
function paintNamePlate() {
  if (namePlate) namePlate.remove();
  namePlate = null;
  if (shown && viewer.guest && S.ui.asGuest) {
    namePlate = make("div", "me", S.ui.asGuest);
    shadow.appendChild(namePlate);
  }
  // Marked on the host, where `:host(.plate)` can read it: the toast shares this
  // corner and has to move up out of the plate's slot while one is up.
  host.classList.toggle("plate", namePlate !== null);
}

// --- mode -----------------------------------------------------------------

/**
 * Switch between the two modes. In "hide" the page is exactly what a visitor gets:
 * the overlay, the pins and the hover highlight all leave, so nothing intercepts a
 * link or a form. The page always opens in "hide" — this is never persisted.
 */
function setShown(next) {
  shown = next;
  if (shown) {
    // Show mode is the lit "Comment" of the unfolded menu, however it
    // was turned on — the menu, a thread from the list, a thread named in the address.
    expanded = true;
    shadow.appendChild(catcher);
    syncCatcher();
    shadow.appendChild(tip);
    // Said once per page: in this mode a click writes a remark instead of
    // following the site's own link, which is worth one line of warning.
    // Not on a past version, where a click writes nothing.
    if (!hinted && actual) {
      hinted = true;
      toast(S.ui.pick);
    }
  } else {
    catcher.remove();
    tip.remove();
    clearHover();
    dropPopup();
    // The passing notice goes too. Hide mode's whole promise is that the page is
    // exactly what a visitor gets, and a notice sitting out its timer over a page that
    // is no longer ours breaks it — reachable in one keystroke now.
    drop(".toast");
  }
  render();
}

// --- pins -----------------------------------------------------------------

/**
 * Keep the element a panel is about outlined for as long as the panel is open. The
 * hover highlight leaves the moment the pointer does, so without this the reviewer
 * writes about an element they can no longer see — and a dragged panel would leave
 * nothing at all behind to say what it is for.
 *
 * Called from panels.js, which shares this closure once asset.ts has joined the two.
 */
function markAnchor(el) {
  anchorEl = el || null;
  if (anchorBox) anchorBox.remove();
  anchorBox = null;
  if (!anchorEl || !shadow) return;
  anchorBox = make("div", "anch");
  shadow.appendChild(anchorBox);
  placeAnchor();
}

/** Put that outline back on its element; it travels with the page like a pin does. */
function placeAnchor() {
  if (!anchorBox) return;
  if (!anchorEl || !anchorEl.isConnected) {
    anchorBox.style.display = "none";
    return;
  }
  const rect = anchorEl.getBoundingClientRect();
  anchorBox.style.cssText =
    "left:" + rect.left + "px;top:" + rect.top + "px;width:" + rect.width + "px;height:" + rect.height + "px";
}

/** Take every pin off the screen; render() puts back the ones that still belong. */
function clearPins() {
  hidePeek();
  for (const pin of pins) pin.el.remove();
  pins = [];
}

/** Redraw everything that depends on state: the menu and the pins. */
function render() {
  if (!shadow) return;
  // A fresh set of pins always resolves once, whatever the observers have seen.
  domMoved = true;
  if (!actual) return becomePast();
  paintMenu();
  if (menuWin && menuWin.kind === "threads") paintThreadList();
  paintNamePlate();
  // Pins already on screen are put back without their entrance: a redraw for someone
  // else's reply would otherwise replay the whole wave on every pin of the page.
  const standing = new Set(pins.map((pin) => pin.id));
  clearPins();
  if (!shown) return;
  // Their entrance is staggered by index, so a page with a dozen remarks reads as a
  // sequence rather than as everything appearing at once.
  let index = 0;
  // A resolved thread keeps no pin: it is reached from the list of all threads only,
  // and opening it from there still anchors the window to its element.
  for (const thread of here()) {
    if (thread.resolved) continue;
    const stays = standing.has(thread.id);
    const el = make("button", stays ? "pin stay" : "pin", String(thread.number));
    if (!stays) el.style.setProperty("--i", String(index++));
    el.title = thread.label;
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      hidePeek();
      if (blocked()) return;
      // Opening this thread closes whatever window is up, including this very pin's
      // own, so it asks about unsent text first.
      requestClose(() => openThread(thread));
    });
    peekOnHover(el, thread);
    shadow.appendChild(el);
    // The selector travels with the pin, not just its first resolution: a page can
    // render the element after this runs, or replace the node wholesale, and a pin
    // that remembered only the old node would be gone until the mode was toggled.
    pins.push({ id: thread.id, el: el, selector: thread.selector, target: elementFor(thread.selector) });
  }
  layout();
}

/** Put each pin back on its element's top-right corner, or hide it if that is gone. */
function layout() {
  const box = viewBox();
  // Pins that share a place — a collapsed block holding several threads — stand side by side.
  const taken = new Map();
  const covered = diagramWindowOpen(); // the page's pins stay under the diagram window
  for (const pin of pins) {
    // Looked up again when what we hold is gone AND the page has changed since we last
    // tried: the element may have arrived since, or been replaced by a re-render. The
    // guard is what keeps a page with a few dead selectors from paying for a
    // querySelector per pin on every frame of a scroll.
    if (domMoved && (!pin.target || !pin.target.isConnected)) {
      pin.target = elementFor(pin.selector);
    }
    const place = pin.target && pin.target.isConnected ? shownPlace(pin.target) : null;
    const rect = place ? place.getBoundingClientRect() : null;
    // Hidden when the element is gone, and equally when it is simply scrolled out of
    // sight: a pin clamped to the edge would pile up with every other off-screen one
    // and open threads for elements nobody can see.
    if (covered || !rect || (!rect.width && !rect.height) || !overlaps(rect, box)) {
      pin.el.style.display = "none";
      continue;
    }
    pin.el.style.display = "block";
    const before = taken.get(place) || 0;
    taken.set(place, before + 1);
    pin.el.style.left = Math.min(rect.right, box.r - 16) - before * 28 + "px";
    pin.el.style.top = Math.min(Math.max(rect.top, box.t + 14), box.b - 14) + "px";
  }
  domMoved = false;
}

/** Whether any part of an element's box is on the screen right now. */
function overlaps(rect, box) {
  return rect.right > box.l && rect.left < box.r && rect.bottom > box.t && rect.top < box.b;
}

/** Coalesce scroll and resize work into one frame — these fire in bursts. */
function onFrame() {
  if (frameJob) return;
  frameJob = requestAnimationFrame(() => {
    frameJob = 0;
    frame();
    layout();
    placeAnchor();
    // The outline is drawn from a rect that a scroll has just invalidated; without
    // this it hangs where the element used to be until the pointer moves again.
    if (hoverEl) paintHover(false);
    if (popup && popup.anchor) place(popup.el, popup.anchor.getBoundingClientRect());
  });
}

// --- hovering and picking -------------------------------------------------

/**
 * The topmost element of the site under a point, as a remark would pick it (on a
 * document page — its innermost block, see pickable); our own overlay never counts.
 */
function under(x, y) {
  const el = topmost(x, y);
  // A control of the page is pressed, never remarked on.
  if (!el || pageControl(el)) return null;
  return pickable(el);
}

/** Follow the cursor over the page beneath the catcher. */
function onMove(event) {
  // A past version starts no thread, so nothing is offered to pick.
  if (!actual) return;
  const next = under(event.clientX, event.clientY);
  // The label is the expensive part — it reads the element's whole subtree text — and
  // the cursor crosses hundreds of pixels inside one element. Recomputed only when the
  // element under it actually changes.
  const moved = next !== hoverEl;
  hoverEl = next;
  paintHover(moved);
}

/** Outline the element under the cursor and name it, so the click is never a guess. */
function paintHover(relabel) {
  if (!hoverEl) return clearHover();
  if (!hoverBox) {
    hoverBox = make("div", "hov");
    shadow.appendChild(hoverBox);
  }
  const rect = hoverEl.getBoundingClientRect();
  hoverBox.style.cssText =
    "left:" + rect.left + "px;top:" + rect.top + "px;width:" + rect.width + "px;height:" + rect.height + "px";
  if (relabel !== false) tip.textContent = labelOf(hoverEl);
  tip.style.display = "block";
  // The label belongs to the box, not to the cursor: carried under the hand it covers
  // the very text it is naming, and it never settles while the pointer crosses an
  // element. Above the outline by preference, below it when the top of the screen is
  // in the way.
  const box = viewBox();
  const above = rect.top - tip.offsetHeight - 6;
  tip.style.left = Math.max(box.l + 4, Math.min(rect.left, box.r - tip.offsetWidth - 8)) + "px";
  tip.style.top =
    (above >= box.t + 4 ? above : Math.min(rect.bottom + 6, box.b - tip.offsetHeight - 4)) + "px";
}

/** Drop the outline and its label — on leaving the page, and on opening a panel. */
function clearHover() {
  hoverEl = null;
  if (hoverBox) {
    hoverBox.remove();
    hoverBox = null;
  }
  if (tip) tip.style.display = "none";
}

/** A click in show mode opens a remark instead of following the site's own link. */
function onPick(event) {
  if (blocked() || !actual) return;
  const control = topmost(event.clientX, event.clientY);
  const pressed = control && pageControl(control);
  if (pressed) {
    pressed.click();
    return;
  }
  const target = under(event.clientX, event.clientY);
  if (!target) return;
  // In the window with tabs, the element it is about is part of the window: a click
  // on it lands in the open tab's main field instead of closing anything.
  if (popup && popup.tabs && ownClick(target, anchorEl)) {
    popup.tabs.focusMain();
    return;
  }
  requestClose(() => openComposer(target));
}

// --- server ---------------------------------------------------------------

/**
 * One call to the review surface. Refusals come back as a code, not as prose, so
 * the wording stays in the owner's language on this side.
 *
 * Given up on after CALL_TIMEOUT, because the widget waits out every send it starts:
 * nothing closes and no key answers while one is in the air. A request
 * that never settles — a captive portal, a dropped connection with no reset — would
 * leave a dead widget over a live page, and its overlay swallows the page's clicks.
 */
async function send(method, path, body) {
  // An AbortController and a timer rather than AbortSignal.timeout: this script runs
  // in whatever browser the reviewer opened the version in, and these two are older.
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), CALL_TIMEOUT);
  try {
    // In the panel's frame the proof comes from the page around it first.
    if (FRAMED) await PROOF_READY;
    const res = await fetch(API + path, {
      method: method,
      credentials: "same-origin",
      signal: giveUp.signal,
      headers: apiHeaders(body !== null),
      body: body === null ? undefined : JSON.stringify(body),
    });
    if (res.ok) return { data: await res.json(), error: null };
    const failure = await res.json().catch(() => ({}));
    // Access to the project went away under the open page: reload into
    // whatever opening the address afresh shows — sign-in, password or the request screen.
    // In the panel's frame, the panel's page decides afresh at the clean address.
    if (failure.code === "access_lost") {
      if (FRAMED) parent.postMessage({ birta: "reload" }, "*");
      else location.reload();
    }
    return { data: null, error: failure.code || "generic" };
  } catch {
    // The abort lands here too, and reads as what it is to the reviewer: the call did
    // not go through, and what they typed is still in the box.
    return { data: null, error: "generic" };
  } finally {
    clearTimeout(timer);
  }
}

/** Say one passing thing; there is never more than one on screen. */
function toast(text) {
  drop(".toast");
  const el = make("div", "toast", text);
  shadow.appendChild(el);
  setTimeout(() => el.remove(), 5000);
}
