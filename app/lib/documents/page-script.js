// The diagrams of a document page: drawn in the visitor's browser,
// fitted to the width of the text, and opened larger in the diagram window.
//
// A fragment, not a module — lib/documents/page-script.ts wraps it in one closure with
// SETTINGS in front and puts it on the page only when the page has a diagram. The
// drawing library itself arrives as its own script from the product's address; when it
// never does, every diagram reads as its source, exactly as a failed one does.
/* global SETTINGS, mermaid */

const D = document;
const FIGURES = Array.prototype.slice.call(D.querySelectorAll("figure[data-birta-diagram]"));
const STATE = "data-birta-diagram";
const SVG = "http://www.w3.org/2000/svg";
const XHTML = "http://www.w3.org/1999/xhtml";
// Wider than this by less than a pixel still fits: rounding is not an overflow.
const SLACK = 0.5;

let sequence = 0;
// Set once a drawing overruns its time: the library draws one at a time, so every
// diagram after a stuck one would only wait out its own limit behind it.
let stuck = false;
let windowEl = null;
let opened = null;

/** The page's own colours, so a diagram reads as part of the page in either scheme. */
function palette() {
  const css = getComputedStyle(D.documentElement);
  const read = (name) => css.getPropertyValue(name).trim();
  return {
    background: read("--bg"),
    primaryColor: read("--bg"),
    primaryBorderColor: read("--muted"),
    primaryTextColor: read("--fg"),
    secondaryColor: read("--soft"),
    tertiaryColor: read("--soft"),
    lineColor: read("--muted"),
    textColor: read("--fg"),
    noteBkgColor: read("--soft"),
    noteTextColor: read("--fg"),
    noteBorderColor: read("--line"),
    fontFamily: getComputedStyle(D.body).fontFamily,
  };
}

/** Mark a diagram as one that could not be drawn: its source shows under the fixed label. */
function fail(figure) {
  figure.setAttribute(STATE, "failed");
  const button = figure.querySelector("[data-birta-control=expand]");
  if (button) button.hidden = true;
}

/** Give up after the time a diagram may take; whichever settles first wins. */
function withinLimit(promise) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), SETTINGS.drawLimitMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** The natural size of a drawn diagram, from the box it was drawn in. */
function naturalSize(svg) {
  const box = svg.viewBox && svg.viewBox.baseVal;
  if (box && box.width > 0 && box.height > 0) return { width: box.width, height: box.height };
  const rect = svg.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

/**
 * Links and click actions written into a diagram do nothing on the page:
 * each link gives up its children and goes, and nothing is shown as clickable.
 */
function disarm(svg) {
  for (const link of Array.prototype.slice.call(svg.querySelectorAll("a"))) {
    // A link in a label's own HTML becomes a span, so its text still shows.
    const group = link.namespaceURI === XHTML ? D.createElement("span") : D.createElementNS(SVG, "g");
    // The link may carry the node's place (a transform); everything but the address stays.
    for (const attr of Array.prototype.slice.call(link.attributes)) {
      if (!/(^|:)(href|target)$/.test(attr.name)) group.setAttribute(attr.name, attr.value);
    }
    while (link.firstChild) group.appendChild(link.firstChild);
    link.replaceWith(group);
  }
  for (const el of Array.prototype.slice.call(svg.querySelectorAll(".clickable"))) el.classList.remove("clickable");
}

/** Show a diagram at its own size when it fits the text, scaled to the text with the button otherwise. */
function fit(figure) {
  const svg = figure.querySelector(".dg-canvas > svg");
  if (!svg) return;
  const size = naturalSize(svg);
  const room = figure.querySelector(".dg-canvas").clientWidth;
  const wide = size.width > room + SLACK;
  svg.setAttribute("width", String(size.width));
  svg.setAttribute("height", String(size.height));
  svg.style.maxWidth = "100%";
  svg.style.height = "auto";
  figure.querySelector("[data-birta-control=expand]").hidden = !wide;
  figure.toggleAttribute("data-birta-wide", wide);
}

/** Draw one diagram into its place, or fall back to its source. */
async function draw(figure) {
  if (figure.getAttribute(STATE) === "failed") return;
  if (stuck) return fail(figure);
  const source = figure.querySelector(".dg-source").textContent || "";
  try {
    sequence += 1;
    const drawn = await withinLimit(mermaid.render("birta-diagram-" + sequence, source));
    const canvas = figure.querySelector(".dg-canvas");
    canvas.innerHTML = drawn.svg;
    const svg = canvas.querySelector("svg");
    if (!svg) throw new Error("nothing drawn");
    disarm(svg);
    figure.setAttribute(STATE, "drawn");
    fit(figure);
  } catch (error) {
    if (error instanceof Error && error.message === "timeout") stuck = true;
    fail(figure);
  }
}

/** Draw every diagram on the page in turn: one failing never stops the rest. */
async function drawAll() {
  if (typeof mermaid === "undefined" || !mermaid || typeof mermaid.render !== "function") {
    for (const figure of FIGURES) fail(figure);
    return;
  }
  try {
    const colours = palette();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      themeVariables: colours,
      fontFamily: colours.fontFamily,
      // The author may colour a node or a link; the look of the page stays ours.
      secure: SETTINGS.secureKeys,
    });
  } catch {
    for (const figure of FIGURES) fail(figure);
    return;
  }
  for (const figure of FIGURES) {
    if (figure.getAttribute(STATE) !== "failed") figure.setAttribute(STATE, "drawing");
  }
  for (const figure of FIGURES) await draw(figure);
}

// --- the diagram window ---------------------------------------------------

/** The text of the nearest heading before a diagram, or "" when nothing heads it. */
function headingBefore(figure) {
  const headings = D.querySelectorAll("[data-birta-doc] :is(h1,h2,h3,h4,h5,h6)");
  let title = "";
  for (const heading of headings) {
    if (heading.compareDocumentPosition(figure) & Node.DOCUMENT_POSITION_FOLLOWING) {
      title = (heading.textContent || "").trim();
    }
  }
  return title;
}

/** One element with a class and, optionally, text. */
function make(tag, className, text) {
  const el = D.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** A button of the window's bar, carrying its own icon. */
function barButton(control, label, iconSvg, text) {
  const button = make("button", "dg-btn" + (text ? "" : " dg-icon-only"));
  button.type = "button";
  button.setAttribute("data-birta-control", control);
  if (!text) button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = iconSvg;
  if (text) button.appendChild(D.createTextNode(text));
  return button;
}

/** Build the window once; it stays in the page, hidden, between openings. */
function buildWindow() {
  const root = make("div", "dg-window");
  root.setAttribute("data-birta-diagram-window", "");
  root.hidden = true;
  const backdrop = make("div", "dg-backdrop");
  backdrop.setAttribute("data-birta-control", "close");
  const dialog = make("div", "dg-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  const bar = make("div", "dg-bar");
  const title = make("span", "dg-title");
  const zoomOut = barButton("zoom-out", SETTINGS.labels.zoomOut, SETTINGS.icons.minus);
  const zoom = make("span", "dg-zoom");
  const zoomIn = barButton("zoom-in", SETTINGS.labels.zoomIn, SETTINGS.icons.plus);
  const fitButton = barButton("fit", SETTINGS.labels.fit, "", SETTINGS.labels.fit);
  const close = barButton("close", SETTINGS.labels.close, SETTINGS.icons.close);
  bar.append(title, zoomOut, zoom, zoomIn, fitButton, make("span", "dg-sep"), close);
  const stage = make("div", "dg-stage");
  dialog.append(bar, stage);
  root.append(backdrop, dialog);
  D.body.appendChild(root);

  backdrop.addEventListener("click", closeWindow);
  close.addEventListener("click", closeWindow);
  zoomIn.addEventListener("click", () => step(1));
  zoomOut.addEventListener("click", () => step(-1));
  fitButton.addEventListener("click", () => setZoom(fitZoom()));
  return { root, dialog, title, zoom, zoomIn, zoomOut, stage };
}

/** The scale at which the whole diagram fits the window, never above its own size. */
function fitZoom() {
  const stage = windowEl.stage;
  const style = getComputedStyle(stage);
  const width = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  return Math.min(1, width / opened.size.width, height / opened.size.height);
}

/** Show the diagram in the window at a scale, and the bar as that scale allows. */
function setZoom(zoom) {
  opened.zoom = zoom;
  opened.svg.setAttribute("width", String(opened.size.width * zoom));
  opened.svg.setAttribute("height", String(opened.size.height * zoom));
  windowEl.zoom.textContent = Math.round(zoom * 100) + "%";
  const steps = SETTINGS.zoomSteps;
  windowEl.zoomIn.disabled = !steps.some((s) => s > zoom + 1e-9);
  windowEl.zoomOut.disabled = !steps.some((s) => s < zoom - 1e-9);
}

/** Move to the nearest step above or below the current scale, whatever that scale is. */
function step(direction) {
  const steps = SETTINGS.zoomSteps;
  const zoom = opened.zoom;
  const next = direction > 0 ? steps.find((s) => s > zoom + 1e-9) : steps.slice().reverse().find((s) => s < zoom - 1e-9);
  if (next !== undefined) setZoom(next);
}

/** Open a drawn diagram in the window: its own size, or fitted when that does not fit. */
function openWindow(figure) {
  const svg = figure.querySelector(".dg-canvas > svg");
  if (!svg) return;
  if (!windowEl) windowEl = buildWindow();
  // The copy keeps the drawing's id: the library scopes the drawing's own style to it.
  const copy = svg.cloneNode(true);
  copy.style.maxWidth = "none";
  copy.style.height = "";
  windowEl.stage.replaceChildren(copy);
  const title = headingBefore(figure);
  windowEl.title.textContent = title;
  if (title) windowEl.dialog.setAttribute("aria-label", title);
  else windowEl.dialog.removeAttribute("aria-label");
  windowEl.root.hidden = false;
  D.documentElement.classList.add("dg-locked");
  opened = { figure: figure, svg: copy, size: naturalSize(svg), zoom: 1 };
  announce();
  setZoom(Math.min(1, fitZoom()));
  windowEl.root.querySelector("[data-birta-control=close].dg-btn").focus();
}

/** Close the window; nothing about it is remembered for the next opening. */
function closeWindow() {
  if (!opened) return;
  const button = opened.figure.querySelector("[data-birta-control=expand]");
  opened = null;
  windowEl.root.hidden = true;
  windowEl.stage.replaceChildren();
  D.documentElement.classList.remove("dg-locked");
  announce();
  if (button && !button.hidden) button.focus();
}

/** Tell the review widget the window opened or closed: it steps aside while it is up. */
function announce() {
  D.dispatchEvent(new Event("birta:diagram-window"));
}

/** Esc closes the window — the review widget takes the key first when its own window is up. */
function onKey(event) {
  if (event.key !== "Escape" || !opened || event.defaultPrevented) return;
  event.preventDefault();
  closeWindow();
}

/** Re-decide which diagrams fit when the text gets wider or narrower. */
function onResize() {
  for (const figure of FIGURES) if (figure.getAttribute(STATE) === "drawn") fit(figure);
}

/** Start everything once the page and the drawing library are both in. */
function start() {
  for (const figure of FIGURES) {
    const button = figure.querySelector("[data-birta-control=expand]");
    if (button) button.addEventListener("click", () => openWindow(figure));
  }
  D.addEventListener("keydown", onKey);
  let pending = 0;
  window.addEventListener("resize", () => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      onResize();
    });
  });
  void drawAll();
}

if (D.readyState === "loading") D.addEventListener("DOMContentLoaded", start);
else start();
