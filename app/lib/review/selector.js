// How the review widget names an element and finds it again.
//
// A fragment, not a module: lib/review/asset.ts wraps this and widget.js in one
// closure and serves the result as a plain script. It is kept apart because it is
// the part that has to keep working across a redeploy — a pin is only as good as the
// address it was stored under — and that deserves its own tests.
//
// Its functions look unused to a linter reading this file alone: their only caller is
// widget.js, which shares this closure once asset.ts has joined the two.
/* eslint-disable @typescript-eslint/no-unused-vars */

// Selectors cross OPEN shadow roots with this step; closed roots are unreachable
// for anyone, including us.
const SHADOW_STEP = " >>> ";
const MAX_SHADOW_HOPS = 20;
const LABEL_CHARS = 60;
// Attributes worth quoting when an element has no text of its own.
const LABEL_ATTRS = ["alt", "aria-label", "placeholder", "title", "value"];

/** Escape a value for use inside a selector, on browsers old enough to lack CSS.escape. */
function cssEscape(value) {
  return window.CSS && window.CSS.escape
    ? window.CSS.escape(value)
    : String(value).replace(/[^\w-]/g, "\\$&");
}

/** Whether a selector picks out exactly one element — what makes it an address. */
function isUnique(root, selector) {
  try {
    return root.querySelectorAll(selector).length === 1;
  } catch {
    return false;
  }
}

/**
 * A selector for one element inside one root. An id or a test id wins when it is
 * unique — those survive a rewrite of the markup around them; otherwise the
 * structural path is what is left, and :nth-of-type is only spent where siblings
 * actually collide, so the result stays as short as the page allows.
 */
function pathIn(el, root) {
  if (el.id && isUnique(root, "#" + cssEscape(el.id))) return "#" + cssEscape(el.id);
  const testId = el.getAttribute && el.getAttribute("data-testid");
  if (testId) {
    const attr = '[data-testid="' + testId.replace(/["\\]/g, "\\$&") + '"]';
    if (isUnique(root, attr)) return attr;
  }
  const parts = [];
  let cur = el;
  while (cur && cur.nodeType === 1 && cur !== root) {
    const parent = cur.parentElement;
    // Siblings come from the parent element, or from the root itself when there is
    // none — a shadow root's own children have a parentNode but no parent ELEMENT,
    // and stopping there would return an empty selector, which addresses nothing.
    const siblings = parent ? parent.children : cur.parentNode && cur.parentNode.children;
    if (!siblings) break;
    const tag = cur.tagName.toLowerCase();
    const twins = Array.prototype.filter.call(siblings, (c) => c.tagName === cur.tagName);
    parts.unshift(twins.length > 1 ? tag + ":nth-of-type(" + (twins.indexOf(cur) + 1) + ")" : tag);
    if (!parent) break;
    cur = parent;
  }
  return parts.join(" > ");
}

// A markdown document page holds the document in one marked element, and
// marks every block a remark may sit on. These must match lib/documents/render.ts.
const DOC_ROOT = "[data-birta-doc]";
const DOC_BLOCK = "[data-birta-block]";

/** The element holding the document when this is a document page, else null. */
function docRoot() {
  return document.querySelector(DOC_ROOT);
}

/**
 * What a pointer over this element picks. On an ordinary page — the element itself.
 * On a document page — the innermost block around it (a paragraph inside a list item,
 * not the whole item), and nothing at all outside the blocks.
 */
function pickable(el) {
  const root = docRoot();
  if (!root) return el;
  const block = el.closest(DOC_BLOCK);
  return block && root.contains(block) ? block : null;
}

/**
 * A block's address on a document page: its place in the document alone, a position
 * among same-tag siblings at every step, counted from the document's own element. No
 * ids — a heading's id is its text, and a heading corrected over a remark has to keep
 * it. The server resolves exactly this form against the stored source to hand the
 * agent the block's text (lib/documents/blocks.ts).
 */
function docPathOf(el, root) {
  const parts = [];
  let cur = el;
  while (cur && cur !== root) {
    const parent = cur.parentElement;
    if (!parent) return "";
    const tag = cur.tagName.toLowerCase();
    const twins = Array.prototype.filter.call(parent.children, (c) => c.tagName === cur.tagName);
    parts.unshift(tag + ":nth-of-type(" + (twins.indexOf(cur) + 1) + ")");
    cur = parent;
  }
  return [DOC_ROOT].concat(parts).join(" > ");
}

/** The stored address of an element, hopping out of any open shadow roots on the way. */
function selectorOf(el) {
  const root = docRoot();
  if (root && root !== el && root.contains(el)) return docPathOf(el, root);
  const chain = [];
  let cur = el;
  let hops = 0;
  while (cur && hops++ < MAX_SHADOW_HOPS) {
    const root = cur.getRootNode();
    const shadow = Boolean(window.ShadowRoot && root instanceof window.ShadowRoot);
    // A closed root cannot be re-entered from outside — `host.shadowRoot` is null for
    // everyone, including us — so the deepest thing that stays findable on the next
    // load is the host itself. Everything collected inside it is dropped rather than
    // stored: a selector nothing can resolve is a pin that silently never comes back.
    if (shadow && root.mode === "closed") {
      chain.length = 0;
      cur = root.host;
      continue;
    }
    chain.unshift(pathIn(cur, root === document ? document : root));
    if (shadow) cur = root.host;
    else break;
  }
  return chain.join(SHADOW_STEP);
}

/** Find the element a stored selector points at, or null when it is gone. */
function elementFor(selector) {
  if (!selector) return null;
  const parts = String(selector).split(SHADOW_STEP);
  /** @type {Document | ShadowRoot} */
  let root = document;
  let el = null;
  for (let i = 0; i < parts.length; i++) {
    try {
      el = root.querySelector(parts[i]);
    } catch {
      return null;
    }
    if (!el) return null;
    if (i < parts.length - 1) {
      if (!el.shadowRoot) return null;
      root = el.shadowRoot;
    }
  }
  return el;
}

/**
 * Collapse whitespace and cut to length, marking the cut. Cut FIRST, generously: this
 * runs on every mouse move, and the text of a section on a long page is tens of
 * kilobytes to normalize for a label sixty characters wide.
 */
function clip(value, max) {
  const text = String(value).slice(0, max * 8).replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  // Code points, not UTF-16 units: cutting mid-pair leaves half an emoji, which the
  // database stores as a replacement character in the thread's own title.
  return Array.from(text).slice(0, max).join("") + "…";
}

/**
 * How a thread is titled: the tag plus whatever the element actually says, so the
 * owner recognises the pin in a list and the agent knows what was meant.
 */
function labelOf(el) {
  const tag = el.tagName.toLowerCase();
  const text = clip(labelText(el), LABEL_CHARS);
  if (text) return tag + " · «" + text + "»";
  for (const name of LABEL_ATTRS) {
    const value = el.getAttribute && el.getAttribute(name);
    if (value) return tag + " · «" + clip(value, LABEL_CHARS) + "»";
  }
  return tag;
}
