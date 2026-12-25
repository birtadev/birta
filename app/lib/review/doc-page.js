// What the widget does differently on a document page: the page's own
// controls keep working in show mode, the diagram window has the pointer and the keys
// while it is up, and a thread hidden in a collapsed block is shown on its heading row.
// A fragment of the widget, assembled by lib/review/asset.ts into one closure; its own
// file because widget.js is at the per-file line cap.
/* eslint-disable @typescript-eslint/no-unused-vars */

/** The topmost element of the site under a point, our own overlay aside. */
function topmost(x, y) {
  const list = D.elementsFromPoint ? D.elementsFromPoint(x, y) : [D.elementFromPoint(x, y)];
  for (const el of list) {
    if (!el || el === host || el.nodeType !== 1) continue;
    if (el.tagName === "HTML" || el.tagName === "BODY") continue;
    return el;
  }
  return null;
}

/**
 * The document page's own control an element sits in, if any: the heading row of a
 * collapsible block, the collapsed row of the property table, a diagram's button. These
 * keep working in show mode.
 */
function pageControl(el) {
  return el.closest("[data-birta-doc] summary, [data-birta-doc] [data-birta-control]");
}

/** Whether the document page's diagram window is up over the page. */
function diagramWindowOpen() {
  const win = D.querySelector("[data-birta-diagram-window]");
  return win instanceof HTMLElement && !win.hidden;
}

/**
 * While the diagram window is up, the catcher steps aside: nothing in the window is a
 * block, and its own buttons, scrolling and keys belong to it.
 */
function syncCatcher() {
  if (!catcher) return;
  const open = diagramWindowOpen();
  catcher.style.display = open ? "none" : "";
  if (open) clearHover();
}

/** The diagram window opened or closed: the catcher and the pins follow it. */
function onDiagramWindow() {
  syncCatcher();
  layout();
}

/**
 * The text a block of a document page is known by: a diagram by its source, not by its
 * button and drawing; a property row as "field: value", not the two glued together.
 */
function labelText(el) {
  if (el.matches && el.matches("[data-birta-doc] figure[data-birta-diagram]")) {
    const source = el.querySelector(".dg-source");
    return source ? source.textContent || "" : "";
  }
  if (el.matches && el.matches("[data-birta-doc] tr[data-birta-prop-kind]")) {
    const th = el.querySelector(":scope > th");
    const name = th ? th.textContent || "" : "";
    const kind = el.getAttribute("data-birta-prop-kind");
    // Read like the collapsed row: a list by its items, a nested value by its field alone.
    if (kind === "nested") return name;
    const value = el.querySelector(":scope > [data-birta-prop-value]");
    if (!value) return name;
    const pills = Array.prototype.slice.call(value.querySelectorAll(".prop-pill"));
    const text = kind === "list" ? pills.map((pill) => pill.textContent).join(", ") : value.textContent;
    return name + ": " + text;
  }
  return el.textContent || "";
}

/**
 * Where a thread's element can be seen: the element itself, or — while a collapsed
 * block hides it — the heading row of the outermost collapsed block around it.
 */
function shownPlace(el) {
  let place = el;
  for (let cur = el.parentElement; cur; cur = cur.parentElement) {
    if (cur.tagName !== "DETAILS" || cur.open) continue;
    const summary = cur.querySelector(":scope > summary");
    // The heading row itself is in sight; only what is under it is folded away.
    if (summary && summary.contains(el)) continue;
    place = summary || cur;
  }
  return place;
}

/** Unfold every collapsed block around an element, so a thread opened on it shows it. */
function unfoldAround(el) {
  for (let cur = el.parentElement; cur; cur = cur.parentElement) {
    if (cur.tagName === "DETAILS" && !cur.open) cur.open = true;
  }
}
