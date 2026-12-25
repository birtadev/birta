// The widget's host as the site sees it: the one element of ours in the
// page's DOM, and so the one the site's stylesheets can select.
//
// A fragment, not a module — lib/review/asset.ts joins it with widget.js, where `host`
// is declared, in one closure. Its own file because widget.js is at the per-file line cap.
/* eslint-disable @typescript-eslint/no-unused-vars */

// Every property that places or shows the host is forced inline with !important, which
// outranks any rule a stylesheet can write, and `all:initial` stops the page's
// inherited properties at the door. Inside the closed root the site reaches nothing.
// The font is here, not on :host, because a :host rule cannot beat `all` set inline.
const HOST_STYLE = [
  "all:initial", "display:block", "position:fixed", "inset:0", "z-index:2147483647",
  "pointer-events:none", "margin:0", "padding:0", "border:0", "width:auto", "height:auto",
  "max-width:none", "max-height:none", "overflow:visible", "background:transparent",
  "transform:none", "filter:none", "opacity:1", "visibility:visible", "clip-path:none",
  "font-family:system-ui,-apple-system,'Segoe UI',sans-serif",
].map((rule) => rule + "!important").join(";");

/**
 * Put the host in the top layer, out of the site's reach: there a transform, filter
 * or overflow on <html> or <body> no longer moves or clips it, and no z-index on the
 * page can climb over it. Where the browser has no popovers the fixed layer stays.
 */
function lift() {
  if (typeof host.showPopover !== "function") return;
  host.setAttribute("popover", "manual");
  // Leaving the top layer for a moment drops focus inside the root — a remark half
  // typed would lose its caret — so the focused field and its selection come back.
  const focused = shadow ? shadow.activeElement : null;
  const range = focused && typeof focused.selectionStart === "number"
    ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection]
    : null;
  if (host.matches(":popover-open")) host.hidePopover();
  host.showPopover();
  if (!focused || shadow.activeElement === focused) return;
  focused.focus({ preventScroll: true });
  if (range) focused.setSelectionRange(range[0], range[1], range[2] || "none");
}

/** Climb back over a top-layer element the site has just opened. */
function onSiteLayer(event) {
  const target = event.target;
  if (target === host || event.newState !== "open" || !(target instanceof Element)) return;
  if (!target.matches(":popover-open, dialog[open]")) return;
  lift();
}
