// The Text tab of the new-remark window: the new text is
// typed into a box in the window and tried on the element as it is typed.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure. What is typed here is a try-on: it lives in this browser only, and
// the element gets its version's markup back the moment the window goes.
/* eslint-disable @typescript-eslint/no-unused-vars */

// What stands inside a line of text: links and words. Anything else inside the element —
// a picture, a paragraph, a block of its own — is another element.
const OWN_INLINE =
  "a,abbr,b,bdi,bdo,br,cite,code,data,del,dfn,em,font,i,ins,kbd,label,mark,q,s,samp,small,span,strong,sub,sup,time,u,var,wbr";
// Elements whose text is not markup a reviewer can rewrite as one text.
const NO_TEXT_TAGS = ["IMG", "PICTURE", "SVG", "VIDEO", "INPUT", "TEXTAREA", "SELECT", "IFRAME", "CANVAS"];

/** Whether an element offers the Text tab at all. */
function ownText(el) {
  if (NO_TEXT_TAGS.includes(el.tagName.toUpperCase())) return false;
  if ((el.textContent || "").trim() === "") return false;
  // Any block inside is text of another element: rewriting this one as one text would
  // flatten what the agent has to keep.
  return Array.from(el.querySelectorAll("*")).every((n) => n.matches(OWN_INLINE));
}

// Turns text-transform off while the text is read: innerText applies it, and the agent
// must get the words as typed into the source, not as CSS paints them.
const AS_WRITTEN = "data-birta-as-written";
let asWritten = null;

/** The element's text as a reader sees it, line breaks included, in its written case. */
function readText(el) {
  if (typeof el.innerText !== "string") return (el.textContent || "").replace(/ /g, " ");
  if (asWritten === null) {
    asWritten = D.createElement("style");
    asWritten.textContent = "[" + AS_WRITTEN + "], [" + AS_WRITTEN + "] * { text-transform: none !important; }";
  }
  (D.head || D.documentElement).appendChild(asWritten);
  el.setAttribute(AS_WRITTEN, "");
  const text = el.innerText;
  el.removeAttribute(AS_WRITTEN);
  asWritten.remove();
  return text.replace(/ /g, " ");
}

/**
 * The new text of one element, typed into a box in the window and
 * tried on the element as it is typed. The element itself never takes the caret: its
 * own nodes step aside for one text node while the new text is up, and go back the
 * moment it is not — restoring a string would lose the links and emphasis inside, and
 * fresh nodes would cut the page's own script off from the ones it holds.
 */
function textEdit(el, onChange) {
  // The initial text (Constraints): as the page showed it when the window
  // opened, in its written case.
  const before = readText(el).trim();
  let originals = null;
  // The one text node the try-on instances in; once the page's own script has taken it
  // out, what the element holds is the page's, not ours to swap back.
  let shown = null;
  const field = D.createElement("textarea");
  field.className = "nt";
  field.placeholder = S.ui.newText;
  field.value = before;
  // On a phone the one key under the thumb sends, as in the remark box.
  field.setAttribute("enterkeyhint", "send");

  /** Whether the try-on still stands in the element: nodes the page added beside it are the page's. */
  const ours = () => shown !== null && shown.parentNode === el;
  /** The element's own nodes back in the try-on's place, unless the page has re-rendered it meanwhile. */
  const putBack = () => {
    if (ours()) shown.replaceWith(...originals);
    originals = null;
    shown = null;
  };
  /** Show the field's text on the element, or the element's own when there is none. */
  const tryOn = () => {
    const now = field.value.trim();
    if (now === "" || now === before) return putBack();
    if (ours()) {
      shown.data = now;
      return;
    }
    originals = Array.from(el.childNodes);
    shown = D.createTextNode(now);
    el.replaceChildren(shown);
  };
  const changed = () => {
    tryOn();
    onChange();
  };
  field.addEventListener("input", changed);
  // A break the keydown never named — an on-screen keyboard's own key — is a send,
  // unless it is the Shift+Enter the widget authorised (tabs.js sets onBreak).
  field.addEventListener("beforeinput", (event) => {
    if (event.inputType !== "insertLineBreak" && event.inputType !== "insertParagraph") return;
    if (edit.onBreak && edit.onBreak()) return;
    event.preventDefault();
  });

  const edit = {
    field: field,
    /** The new text, trimmed at its edges; empty when nothing is left of it. */
    value: () => field.value.trim(),
    // Whitespace at the edges is no change, and neither is an erased text — removing
    // the element is asked for in words.
    dirty: () => {
      const now = edit.value();
      return now !== "" && now !== before;
    },
    /** Anything in the box but the initial text itself, an empty box included. */
    touched: () => field.value !== before,
    before: before,
    onBreak: null,
    /** The box takes the focus, the caret after its last character. */
    focus: () => {
      field.focus();
      const end = field.value.length;
      if (field.setSelectionRange) field.setSelectionRange(end, end);
    },
    restore: () => {
      field.value = before;
      changed();
      edit.focus();
    },
    // A send in the air or a question up: the box takes no typing.
    freeze: (on) => {
      field.readOnly = on;
      if (edit.back) edit.back.disabled = on;
    },
    back: null,
    /** The window is gone: the try-on goes with it. */
    drop: () => {
      field.removeEventListener("input", changed);
      putBack();
    },
  };
  return edit;
}

/** What the Text tab shows in the window: the box of the new text and the way back. */
function textPanel(edit) {
  const panel = make("div", "tp");
  panel.appendChild(edit.field);
  const back = make("button", "rs", S.ui.restoreText);
  back.addEventListener("click", () => {
    if (blocked()) return;
    edit.restore();
  });
  panel.appendChild(back);
  edit.back = back;
  const paint = () => {
    back.style.display = edit.touched() ? "" : "none";
  };
  edit.field.addEventListener("input", paint);
  const restore = edit.restore;
  edit.restore = () => {
    restore();
    paint();
  };
  paint();
  return panel;
}

/** Whether a click on the page landed on the window's own element: its
 * text, background, links and words — not a picture or a block of its own inside it. */
function ownClick(target, el) {
  if (!el || !target) return false;
  if (target !== el && !el.contains(target)) return false;
  for (let n = target; n && n !== el; n = n.parentNode) {
    if (n.nodeType === 1 && !n.matches(OWN_INLINE)) return false;
  }
  return true;
}
