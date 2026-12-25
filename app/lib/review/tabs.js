// The tabs of the new-remark window: Remark, Text and Style, and the
// element change the last two put together.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure. The window itself is still the one composer() builds: its text box is the
// Remark tab, and its row of buttons and its refusal line stay under every tab, so a
// refusal is read where the reviewer pressed Send.
/* eslint-disable @typescript-eslint/no-unused-vars */

/**
 * What a new remark on this element can carry besides words, or null when it carries
 * words only: no Text tab for an element without its own text, no Style tab on a
 * document page, whose look is Birta's rather than the site's.
 */
function startEdits(target, onChange) {
  const written = textTarget(target);
  const text = written ? textEdit(written, onChange) : null;
  const style = docRoot() ? null : styleEdit(target, onChange);
  if (!text && !style) return null;
  return {
    text: text,
    style: style,
    dirty: () => Boolean((text && text.dirty()) || (style && style.dirty())),
    invalid: () => Boolean(style && style.invalid()),
    /** The element change as it goes to the server: only what changed. */
    payload: () => {
      const change = {};
      if (text && text.dirty()) change.text = text.value();
      const changed = style ? style.payload() : [];
      if (changed.length) change.style = changed;
      return change.text === undefined && change.style === undefined ? null : change;
    },
    freeze: (on) => {
      if (text) text.freeze(on);
      if (style) style.freeze(on);
    },
    drop: () => {
      if (text) text.drop();
      if (style) style.drop();
    },
  };
}

// Rows of the property table whose value is one piece of text.
const PLAIN_PROPERTY_KINDS = ["text", "number", "date", "link", "bool"];

/**
 * The element whose text the Text tab rewrites: the element itself, or for a row of a
 * document's property table its value — and no row whose value is a list or a nested one.
 */
function textTarget(target) {
  const kind = target.getAttribute("data-birta-prop-kind");
  if (kind === null) return ownText(target) ? target : null;
  if (!PLAIN_PROPERTY_KINDS.includes(kind)) return null;
  const value = target.querySelector("[data-birta-prop-value]");
  return value && ownText(value) ? value : null;
}

/**
 * Put the tab row over a remark box and let the edits share its window. What a tab
 * holds stays when the reviewer moves to another one; switching asks nothing.
 */
function attachTabs(editor, edits) {
  const names = ["remark"];
  if (edits.text) names.push("text");
  if (edits.style) names.push("style");
  const labels = { remark: S.ui.tabRemark, text: S.ui.tabText, style: S.ui.tabStyle };
  const panels = { remark: editor.area };
  if (edits.text) panels.text = textPanel(edits.text);
  if (edits.style) panels.style = edits.style.panel;

  const bar = make("div", "tabs");
  bar.setAttribute("role", "tablist");
  const buttons = {};
  for (const name of names) {
    const button = make("button", "tab");
    button.setAttribute("role", "tab");
    button.appendChild(make("span", null, labels[name]));
    button.appendChild(make("span", "mk"));
    button.addEventListener("click", () => {
      if (blocked()) return;
      show(name);
    });
    bar.appendChild(button);
    buttons[name] = button;
  }
  editor.foot.insertBefore(bar, editor.area);
  for (const name of names) {
    if (name !== "remark") editor.foot.insertBefore(panels[name], editor.row);
  }

  let active = "remark";
  /** Draw which tab is up, without moving the focus. */
  const paint = () => {
    for (const name of names) {
      panels[name].style.display = name === active ? "" : "none";
      buttons[name].classList.toggle("on", name === active);
      buttons[name].setAttribute("aria-selected", String(name === active));
    }
  };
  /** The tab's main field takes the focus. */
  const focusMain = () => {
    if (active === "remark") editor.area.focus();
    else if (active === "text") edits.text.focus();
    else edits.style.focus();
  };
  const show = (name) => {
    active = name;
    paint();
    focusMain();
  };
  paint();

  // A line break typed into the new text is a send, exactly as in the remark box —
  // the one Shift+Enter asked for passes through (see composer()).
  if (edits.text) {
    edits.text.onBreak = () => {
      const asked = editor.breakOk;
      editor.breakOk = false;
      if (asked) return true;
      if (!blocked()) void editor.submit();
      return false;
    };
  }
  // The tabs go out of service with the rest of the window.
  const freeze = editor.freeze;
  editor.freeze = (frozen) => {
    freeze(frozen);
    for (const name of names) buttons[name].disabled = frozen;
  };
  editor.focusMain = focusMain;
  // The question about unsent text takes the focus only where the reviewer cannot
  // reach its buttons otherwise: from a style field the keys would wander off.
  // The two text boxes keep it, as the remark box always has.
  editor.focusAsk = (ask) => {
    if (active === "remark") return editor.area.focus();
    if (active === "text") return edits.text.field.focus();
    const first = ask.querySelector("button");
    if (first) first.focus();
  };

  return {
    count: names.length,
    /** A click on the window's own element lands in the open tab's main field. */
    focusMain: focusMain,
    /** Move one tab along, round the end, skipping none that are there. */
    step: (direction) => {
      const at = names.indexOf(active);
      show(names[(at + direction + names.length) % names.length]);
    },
    /** The mark on Text and Style: a dot for a change, "!" for a value that will not do. */
    paintMarks: () => {
      if (buttons.text) markTab(buttons.text, edits.text.dirty() ? "dot" : "");
      if (buttons.style) markTab(buttons.style, edits.style.invalid() ? "bad" : edits.style.dirty() ? "dot" : "");
    },
  };
}

/** Set a tab's mark. */
function markTab(button, kind) {
  const el = button.querySelector(".mk");
  if (!el) return;
  el.className = "mk" + (kind ? " " + kind : "");
  el.textContent = kind === "bad" ? "!" : "";
}
