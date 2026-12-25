// The Birta menu: what stands on the page in place of the old bubble.
// Collapsed it is the logo and the count of open threads; expanded it carries "Comment",
// "Threads", the access button and a round "Done". It can be dragged anywhere and keeps
// its place per site in this browser. Its windows — the list of threads, the access
// window and the request window — open above it, from its start.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure. The access and request windows' contents are access-window.js's.
/* eslint-disable @typescript-eslint/no-unused-vars */

// Whether this version still takes remarks. A past version shows no
// menu, pins or threads — only a notice that sends the reader on.
let actual = true;
// The project's address: where the notice about a newer version sends
// the reader, at the page they are on.
let projectLink = null;
let pastNotice = null;
// What the server says the menu is for this reader.
// `makeOwn` is the panel's chat, for a reader with no project of their own.
let menu = { role: "view", signedIn: false, access: "private", makeOwn: null };
let expanded = false;
let menuEl = null;
let doneEl = null;
// The one window the menu has open: { kind, el } — the list of threads, the access
// window or the request window. A thread opened from the list is the remark window
// (`popup`), beside it.
let menuWin = null;
// The tab the list of threads shows, kept while the page is open.
let listTab = "open";
// Where the reader put the menu, as they left it — never the clamped spot, so a window
// that grows again gets the menu back where it was.
let menuSpot = null;

// Kept per site: every host of ours is one project's.
const MENU_SPOT = "birta-menu-spot";
// How far the pointer has to travel before a press on the logo is a drag, not a click.
const DRAG_SLOP = 4;
// Clear of the screen's edges, as the windows are.
const EDGE = 12;

/**
 * Birta's mark as an SVG element the menu can hold: the compact cut — a mass with the
 * horizon knocked out and a hair either side — built from LOGO_MARK, which asset.ts
 * hands in from the brand's own geometry.
 */
function logoMark() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = D.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("class", "ic");
  svg.setAttribute("aria-hidden", "true");
  const path = D.createElementNS(ns, "path");
  path.setAttribute("d", LOGO_MARK.mass);
  path.setAttribute("fill-rule", "evenodd");
  svg.appendChild(path);
  const y = String(30 - LOGO_MARK.hair / 2);
  for (const x of ["1.6", "35.6"]) {
    const hair = D.createElementNS(ns, "rect");
    hair.setAttribute("x", x);
    hair.setAttribute("y", y);
    hair.setAttribute("width", "10.8");
    hair.setAttribute("height", String(LOGO_MARK.hair));
    svg.appendChild(hair);
  }
  return svg;
}

/** Whether the reader's role writes remarks — "view" gets only Comment and Done. */
function menuComments() {
  return viewer.canComment === true;
}

/** Raise the menu and its round Done button; called once from build(). */
function buildMenu() {
  menuEl = make("div", "menu");
  doneEl = make("button", "mdone", S.ui.done);
  doneEl.addEventListener("click", () => {
    if (blocked()) return;
    // Done folds everything; unsent text is asked about first.
    requestClose(() => {
      closeMenuWin();
      if (shown) setShown(false);
      expanded = false;
      paintMenu();
    });
  });
  menuSpot = readSpot();
  W.addEventListener("resize", () => placeMenu());
}

/** Redraw the menu from state: collapsed or expanded, and what each part says. */
function paintMenu() {
  if (!menuEl || !actual) return;
  menuEl.textContent = "";
  menuEl.classList.toggle("open", expanded);
  // Folded, the handle carries its name beside the mark: a lone mark reads as a stray icon.
  const logo = make("button", expanded ? "logo" : "logo named");
  logo.appendChild(logoMark());
  if (!expanded) logo.appendChild(make("span", "name", S.ui.menuTools));
  // Folded, the visible label names the button; expanded, the bare mark needs a name.
  if (expanded) logo.setAttribute("aria-label", S.ui.menuName);
  logo.setAttribute("aria-expanded", expanded ? "true" : "false");
  dragOrClick(logo);
  menuEl.appendChild(logo);
  // Collapsed: the number of open threads, if there are any — never for "view".
  if (!expanded && menuComments() && openCount > 0) menuEl.appendChild(make("span", "n", String(openCount)));
  if (expanded) {
    menuEl.appendChild(menuPart("comment", "commentPlus", S.ui.menuComment, shown, onComment));
    if (menuComments()) {
      const part = menuPart("threads", "threads", S.ui.menuThreads, menuWin !== null && menuWin.kind === "threads", onThreads);
      part.appendChild(make("span", "n", String(threads.length)));
      menuEl.appendChild(part);
      menuEl.appendChild(make("span", "sep"));
      menuEl.appendChild(
        menuPart("access", accessGlyph(), accessLabel(), menuWin !== null && menuWin.kind === "access", onAccess),
      );
    }
    if (menu.makeOwn) {
      menuEl.appendChild(make("span", "sep ownsep"));
      menuEl.appendChild(makeOwnPart(menu.makeOwn));
    }
  }
  if (!menuEl.isConnected) shadow.appendChild(menuEl);
  if (expanded && !doneEl.isConnected) shadow.appendChild(doneEl);
  if (!expanded && doneEl.isConnected) doneEl.remove();
  placeMenu();
}

/** One part of the expanded menu, its glyph before the word; the active one is lit. */
function menuPart(kind, icon, label, active, onClick) {
  const part = make("button", "part " + kind + (active ? " on" : ""));
  part.appendChild(glyph(icon));
  part.appendChild(D.createTextNode(label));
  part.addEventListener("click", () => {
    if (blocked()) return;
    onClick();
  });
  return part;
}

/**
 * "Make your own page": a plain link to the panel's chat in a new tab, so the page the
 * reader came to see stays open and the menu as it was. Not a menu part with a window
 * or a mode — nothing here changes state.
 */
function makeOwnPart(url) {
  const part = make("a", "part makeown");
  part.href = url;
  part.target = "_blank";
  part.rel = "noopener";
  // Named apart from its text: on a narrow screen the text folds away (see placeMenu).
  part.setAttribute("aria-label", S.ui.menuMakeOwn);
  part.title = S.ui.menuMakeOwn;
  part.appendChild(glyph("plus"));
  part.appendChild(make("span", "t", S.ui.menuMakeOwn));
  return part;
}

/** The access button's glyph, matching its label: lock, link or key. */
function accessGlyph() {
  if (menu.access === "password") return "key";
  return menu.access === "link" ? "link" : "lock";
}

/** The access button's label: the general access in one word. */
function accessLabel() {
  if (menu.access === "password") return S.ui.accessPassword;
  return menu.access === "link" ? S.ui.accessLink : S.ui.accessPrivate;
}

/**
 * "Comment" switches show mode on and off. The view role asks for access instead: the mode
 * stays off and the request window opens.
 */
function onComment() {
  if (!menuComments()) {
    if (menuWin && menuWin.kind === "request") closeMenuWin();
    else openMenuWin("request");
    return;
  }
  if (!shown) {
    setShown(true);
    return;
  }
  requestClose(() => setShown(false));
}

/** "Threads" opens the list; a second click closes it and the thread opened from it. */
function onThreads() {
  if (menuWin && menuWin.kind === "threads") {
    requestClose(() => closeMenuWin());
    return;
  }
  requestClose(() => openMenuWin("threads"));
}

/** The access button opens the access window, or closes it when it is the one open. */
function onAccess() {
  if (menuWin && menuWin.kind === "access") {
    closeMenuWin();
    return;
  }
  requestClose(() => openMenuWin("access"));
}

// --- dragging ---------------------------------------------------------

/**
 * A press on the logo drags the menu once it moves; a press that does not move is a
 * click, which folds or unfolds it. Dragging never folds or unfolds anything.
 */
function dragOrClick(handle) {
  handle.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    const rect = menuEl.getBoundingClientRect();
    const dx = down.clientX - rect.left;
    const dy = down.clientY - rect.top;
    let dragging = false;
    const move = (event) => {
      if (!dragging && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_SLOP) return;
      dragging = true;
      menuSpot = { x: event.clientX - dx, y: event.clientY - dy };
      placeMenu();
    };
    const up = () => {
      W.removeEventListener("pointermove", move);
      W.removeEventListener("pointerup", up);
      if (dragging) {
        writeSpot(menuSpot);
        return;
      }
      toggleMenu();
    };
    W.addEventListener("pointermove", move);
    W.addEventListener("pointerup", up);
  });
  // A key press on the logo arrives as a click with no pointer behind it (detail 0);
  // a pointer's own click was already handled on pointerup.
  handle.addEventListener("click", (event) => {
    if (event.detail === 0) toggleMenu();
  });
}

/**
 * Unfold the menu, or fold it — folding by the logo is folding, as Done is.
 * Unfolding turns show mode on for whoever may comment; "Comment" then
 * switches it off and on again.
 */
function toggleMenu() {
  if (blocked()) return;
  if (!expanded) {
    expanded = true;
    if (menuComments() && !shown) setShown(true);
    paintMenu();
    return;
  }
  requestClose(() => {
    expanded = false;
    closeMenuWin();
    if (shown) setShown(false);
    paintMenu();
  });
}

/** The saved spot, or null — refused storage reads as the default corner. */
function readSpot() {
  try {
    const raw = W.localStorage.getItem(MENU_SPOT);
    const spot = raw ? JSON.parse(raw) : null;
    return spot && typeof spot.x === "number" && typeof spot.y === "number" ? spot : null;
  } catch {
    return null;
  }
}

/** Keep the spot for this site's other pages, where the browser allows it. */
function writeSpot(spot) {
  try {
    W.localStorage.setItem(MENU_SPOT, JSON.stringify(spot));
  } catch {
    // Refused storage: the menu stays where it was dropped until the page reloads.
  }
}

/**
 * Put the menu where the reader left it, held inside the visible screen; with no spot,
 * in the bottom-left corner. Done sits right after the menu, and whatever window is
 * open follows the menu.
 */
function placeMenu() {
  if (!menuEl) return;
  const box = viewBox();
  // A screen too narrow for the menu and Done side by side keeps the link to its glyph,
  // so Done — the only way to fold the menu by touch — stays on the screen; when even
  // the glyph does not fit, the link steps aside rather than push Done further off.
  menuEl.classList.remove("tight", "crowded");
  if (expanded && menuEl.querySelector(".makeown")) {
    const room = box.r - box.l - 2 * EDGE;
    const over = () => (menuEl.offsetWidth || 0) + (doneEl.offsetWidth || 64) + 8 > room;
    if (over()) menuEl.classList.add("tight");
    if (over()) menuEl.classList.add("crowded");
  }
  const width = menuEl.offsetWidth || 48;
  const height = menuEl.offsetHeight || 40;
  const doneWidth = expanded ? (doneEl.offsetWidth || 64) + 8 : 0;
  const want = menuSpot || { x: box.l + 16, y: box.b - 16 - height };
  const x = Math.max(box.l + EDGE, Math.min(want.x, box.r - EDGE - width - doneWidth));
  const y = Math.max(box.t + EDGE, Math.min(want.y, box.b - EDGE - height));
  menuEl.style.left = x + "px";
  menuEl.style.top = y + "px";
  if (expanded) {
    doneEl.style.left = x + width + 8 + "px";
    doneEl.style.top = y + (height - (doneEl.offsetHeight || height)) / 2 + "px";
  }
  if (menuWin) placeOverMenu(menuWin.el);
}

/** A menu window above the menu, from its start; below it when there is no room. */
function placeOverMenu(el) {
  const rect = menuEl.getBoundingClientRect();
  const box = viewBox();
  const height = el.offsetHeight || 240;
  const width = el.offsetWidth || 340;
  const above = rect.top - height - 10;
  el.style.left = Math.max(box.l + EDGE, Math.min(rect.left, box.r - EDGE - width)) + "px";
  el.style.top = (above >= box.t + EDGE ? above : Math.min(rect.bottom + 10, box.b - EDGE - height)) + "px";
}

// --- menu windows -----------------------------------------------------------

/** Open one of the menu's windows, replacing whichever was up. */
function openMenuWin(kind) {
  closeMenuWin();
  const el = make("div", "mwin " + kind);
  shadow.appendChild(el);
  // A window grows as its parts open (the password editor, a request); re-place it then,
  // or a window above the menu would grow down over it.
  const sized = typeof ResizeObserver === "function" ? new ResizeObserver(() => placeOverMenu(el)) : null;
  if (sized) sized.observe(el);
  menuWin = { kind: kind, el: el, sized: sized };
  if (kind === "threads") paintThreadList();
  else void paintAccessWindow(kind);
  paintMenu();
}

/** Close the menu's window and a thread opened from the list with it. */
function closeMenuWin() {
  if (!menuWin) return;
  closeChoice();
  const wasList = menuWin.kind === "threads";
  if (menuWin.sized) menuWin.sized.disconnect();
  menuWin.el.remove();
  menuWin = null;
  if (wasList && popup && popup.fromList) dropPopup();
  paintMenu();
}

/**
 * The list of every thread of the project on two tabs, each with its count, newest
 * first: number, first message, author, element and replies.
 */
function paintThreadList() {
  if (!menuWin || menuWin.kind !== "threads") return;
  const el = menuWin.el;
  el.textContent = "";
  const open = threads.filter((t) => !t.resolved);
  const done = threads.filter((t) => t.resolved);
  const tabs = make("div", "mtabs");
  for (const [key, label, count] of [
    ["open", S.ui.tabOpen, open.length],
    ["resolved", S.ui.tabResolved, done.length],
  ]) {
    const tab = make("button", "mtab" + (listTab === key ? " on" : ""), label);
    tab.appendChild(make("span", "n", String(count)));
    tab.addEventListener("click", () => {
      listTab = key;
      paintThreadList();
    });
    tabs.appendChild(tab);
  }
  el.appendChild(tabs);
  const list = make("div", "list");
  const shownList = (listTab === "open" ? open : done).slice().sort((a, b) => b.number - a.number);
  if (shownList.length === 0) list.appendChild(make("div", "empty", S.ui.noThreads));
  for (const thread of shownList) {
    const picked = popup && popup.threadId === thread.id;
    const item = make("button", "uitem" + (thread.resolved ? " done" : "") + (picked ? " on" : ""));
    item.appendChild(make("span", "no", String(thread.number)));
    const text = make("span", "ut");
    const first = thread.messages[0];
    text.appendChild(make("span", "ub", first ? firstLine(first) : ""));
    const where = thread.placed ? thread.label : S.ui.unplacedMark + " · " + thread.soughtPage;
    const author = first && first.author ? first.author + " · " : "";
    text.appendChild(make("span", "up", author + where + " · " + S.ui.replies + " " + Math.max(0, thread.messages.length - 1)));
    item.appendChild(text);
    item.addEventListener("click", () => void pickListed(thread.id, item));
    list.appendChild(item);
  }
  el.appendChild(list);
  placeOverMenu(el);
}

/**
 * Open a thread picked from the list, as it stands now: the state is read again first,
 * so a thread deleted while the list was up just leaves the list. It opens to
 * the right of the list, which stays; a pin on this page turns show mode on and is
 * scrolled to; a pin on another page opens that page.
 */
async function pickListed(threadId, item) {
  if (blocked()) return;
  const data = await loadPage();
  if (data && data.actual !== false) {
    adoptState(data);
    render();
  }
  const thread = threads.find((t) => t.id === threadId);
  if (!thread) {
    item.remove();
    return;
  }
  if (thread.placed && thread.page !== pageKey) {
    requestClose(() => location.assign(threadPageUrl(thread)));
    return;
  }
  requestClose(() => {
    const target = thread.placed ? elementFor(thread.selector) : null;
    if (target && !shown) setShown(true);
    if (target && target.scrollIntoView) target.scrollIntoView({ block: "center" });
    openThread(thread);
    if (!popup) return;
    popup.fromList = true;
    besideList(popup.el);
    paintThreadList();
  });
}

/** The thread window to the right of the list, or to its left when there is no room. */
function besideList(el) {
  if (!menuWin) return;
  const rect = menuWin.el.getBoundingClientRect();
  const box = viewBox();
  const width = el.offsetWidth || 360;
  const right = rect.right + 10;
  const left = right + width <= box.r - EDGE ? right : Math.max(box.l + EDGE, rect.left - width - 10);
  el.style.left = left + "px";
  el.style.top = Math.max(box.t + EDGE, Math.min(rect.top, box.b - EDGE - (el.offsetHeight || 220))) + "px";
}

/** The address of another page of this version, marked to open a thread on arrival. */
function threadPageUrl(thread) {
  const url = new URL(ROOT + thread.page, location.origin);
  url.hash = THREAD_HASH + thread.number;
  return url.pathname + url.search + url.hash;
}

// --- a past version ------------------------------------------------

/** The notice a past version shows where the menu would be, and its one action. */
function paintPastNotice() {
  if (pastNotice) return;
  pastNotice = make("div", "past");
  pastNotice.appendChild(make("span", null, S.ui.pastNotice));
  const go = make("a", "go", S.ui.pastAction);
  const path = pagePath();
  // The link names a page by its path; the site's front page is the link itself.
  const base = (projectLink || "").replace(/\/$/, "");
  go.href = base + (path === "/" ? "/" : path.startsWith("/?") ? path.slice(1) : path);
  pastNotice.appendChild(go);
  shadow.appendChild(pastNotice);
}

/** Take down everything a past version must not show, and put the notice up. */
function becomePast() {
  shown = false;
  dropPopup();
  closeMenuWin();
  clearPins();
  clearHover();
  hidePeek();
  if (catcher) catcher.remove();
  if (tip) tip.remove();
  if (menuEl) menuEl.remove();
  if (doneEl) doneEl.remove();
  if (namePlate) namePlate.remove();
  namePlate = null;
  drop(".toast");
  paintPastNotice();
}
