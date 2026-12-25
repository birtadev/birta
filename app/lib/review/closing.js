// Closing things in the review widget, and the keyboard that asks for it.
//
// A fragment, not a module — lib/review/asset.ts wraps this and the other fragments
// in one closure and serves the result as plain script (see README.md here).
//
// Two subjects, and they are the same subject seen twice. The keyboard is how a
// reviewer asks for a close without reaching for the mouse, and the question is what
// stands between unsent text and losing it. So every way to close — the exit
// key, the cross in the header, the cancel button, leaving show mode by the menu, a
// click on the page or on a pin — goes through requestClose(), and happens for real
// only once there is nothing left in the window to lose.
//
// Its functions look unused to a linter reading this file alone: the callers are in
// panels.js, widget.js and boot.js, which share this closure once asset.ts has
// joined the fragments.
/* eslint-disable @typescript-eslint/no-unused-vars */

// Every text box the open window holds, in the order they were opened; panels.js
// registers them as it builds them. Dropped with the window itself, because unsent
// text exists for exactly as long as the window it was typed in.
let editors = [];
// A send is in flight. One flag for the whole widget rather than one per box: while
// something is in the air the widget waits for its outcome, and neither a second send
// nor any close starts — not by key, not by button.
let busy = false;
// The discard question that is up, if one is, and the box it is about. While it is up
// the widget answers nothing else at all.
let pending = null;

/** Whether the widget is waiting for something, and every other input must wait too. */
function blocked() {
  return busy || pending !== null;
}

/** Register a text box with the window holding it; composer() in panels.js calls it. */
function trackEditor(editor) {
  editors.push(editor);
  return editor;
}

/** Forget the boxes of a window that has gone; nothing about them outlives it. */
function forgetEditors() {
  editors = [];
  pending = null;
}

/**
 * The boxes still standing. A box whose element has left the document is spent — a
 * saved edit is redrawn away by its own thread, and asking about it later would ask
 * about text that is already stored.
 */
function liveEditors() {
  return editors.filter((editor) => !editor.gone && editor.foot.isConnected);
}

/** The started edit, if the reviewer has one open; there is at most one. */
function startedEdit() {
  return liveEditors().find((editor) => editor.kind === "edit") || null;
}

/**
 * The boxes with something to lose, in the order the reviewer is asked about them:
 * the edit first, then the reply or the remark. What "something" means is the
 * box's own business — see composer(): whitespace alone is nothing, and so is an edit
 * that differs from what is stored only at its edges.
 */
function dirtyEditors() {
  const live = liveEditors().filter((editor) => editor.dirty());
  return live
    .filter((editor) => editor.kind === "edit")
    .concat(live.filter((editor) => editor.kind !== "edit"));
}

/**
 * Close the open window, and then do the thing the close was for — leave show mode,
 * open another element's window. `after` runs only if the close actually happened, so
 * a reviewer who keeps their text also keeps the mode and the window they were in.
 */
function requestClose(after) {
  if (blocked()) return;
  if (popup) {
    const dirty = dirtyEditors();
    // One question at a time: answering it re-enters here, where the box just thrown
    // away no longer counts and the next one is asked about.
    if (dirty.length) return askDiscard(dirty[0], () => requestClose(after));
    dropPopup();
  }
  if (after) after();
}

/** Close one started edit; the thread it is in stays open. */
function requestCloseEdit(editor) {
  if (blocked() || editor.gone) return;
  if (!editor.dirty()) return editor.discard();
  askDiscard(editor, null);
}

/**
 * Ask, in the window itself, whether what is in this box may go. The question takes
 * the place of the box's own buttons rather than standing under them: Cancel and Send
 * would otherwise sit there looking pressable while the widget answers nothing, which
 * reads as a broken window rather than as a question. The focus stays where the
 * reviewer left it, so both answers are one keystroke away.
 */
function askDiscard(editor, onDiscarded) {
  const ask = askRow(
    "ask dis",
    editor.kind === "edit" ? S.ui.discardEdit : S.ui.discardRemark,
    S.ui.keep,
    S.ui.discard,
    keepText,
    discardText,
  );
  // Exactly where the row of buttons was: same slot in the footer, above the refusal.
  editor.row.style.display = "none";
  editor.foot.insertBefore(ask, editor.error);
  pending = { ask: ask, editor: editor, onDiscarded: onDiscarded || null };
  freezeBoxes(true);
  // A started edit sits in the thread's own scrolling list, so the question can land
  // out of sight — and a question nobody can see is a widget that has stopped
  // answering for no reason. Guarded: it is someone else's page and someone else's
  // browser.
  if (ask.scrollIntoView) ask.scrollIntoView({ block: "nearest" });
  if (editor.focusAsk) editor.focusAsk(ask);
  else editor.area.focus();
}

/** Take the question down, give the box its buttons back and let the widget respond. */
function closeQuestion() {
  if (!pending) return;
  pending.ask.remove();
  pending.editor.row.style.display = "";
  pending = null;
  freezeBoxes(false);
}

/** "Keep" — the question goes, the text stays, and the close it interrupted is off. */
function keepText() {
  if (!pending) return;
  const editor = pending.editor;
  closeQuestion();
  if (!editor.area.isConnected) return;
  // Back to the tab the reviewer was on, or to the box itself.
  if (editor.focusMain) editor.focusMain();
  else editor.area.focus();
}

/**
 * "Discard" — the text goes with whatever was being closed, and that close carries on
 * from the rung it stopped at. Reached by the button or by pressing the exit key
 * again, which is why the ladder does not stall on a window holding unsent text.
 */
function discardText() {
  if (!pending) return;
  const editor = pending.editor;
  const onDiscarded = pending.onDiscarded;
  closeQuestion();
  editor.discard();
  if (onDiscarded) onDiscarded();
}

/** Every box of the window goes out of service while the question is up. */
function freezeBoxes(frozen) {
  for (const editor of liveEditors()) editor.freeze(frozen);
}

/**
 * The widget's keyboard, in one place. In hide mode with none of the widget's windows
 * up the page owns every key — that mode's whole promise is that the version behaves
 * exactly as a visitor's. In show mode, or while a menu window or a thread opened from
 * the list is up, the exit key is the widget's, and the send and newline
 * keys are its while one of its boxes has the focus; every other key stays the page's.
 *
 * Heard on the window in the capture phase, which is the earliest this script can be:
 * a published page may bind the exit key itself, and a reviewer closing a remark must
 * not trip over it.
 */
function onKey(event) {
  if (!shown && !popup && !menuWin) return;
  // A key pressed while an IME candidate is up belongs to whoever is composing the
  // word — the exit key takes their candidate list down and Enter confirms it. Neither
  // is about the remark, which is not finished yet.
  if (event.isComposing) return;
  // An open "@" list takes its keys first: the arrows walk it, Enter and Tab pick, and
  // the exit key closes the list alone — not the window under it.
  const typing = focusedEditor();
  if (typing && typing.mention && !blocked() && typing.mention.key(event)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (event.key === "Escape") {
    // With nothing of ours open, the key closes the document's diagram window, which
    // the page itself listens for; our own windows go first.
    if (!busy && !pending && !popup && !startedEdit() && diagramWindowOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    // A held key repeats by itself, and the answer to the question must be a decision,
    // not the tail of the press that raised it: auto-repeat stops at the question and
    // only a fresh press goes through the text.
    if (pending && event.repeat) return;
    onEscape();
    return;
  }
  // In the new-remark window the tab key moves between its tabs, wherever the focus is.
  // The question keeps the key for its buttons; a send in the air keeps the key from doing
  // anything at all.
  if (event.key === "Tab" && popup && popup.tabs && !pending) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    popup.tabs.step(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.key !== "Enter") return;
  const editor = focusedEditor();
  if (!editor) return;
  event.stopPropagation();
  editor.breakOk = false;
  // The one Enter that is not a send. Propagation is stopped all the same — the key is
  // the widget's while its box is open — but the browser's own default is what puts
  // the break in, so the box is told to let that one through (see composer()).
  if (event.shiftKey) {
    // Not while the widget is waiting: a frozen box takes no break, so the mark would
    // stand until the next send key and be spent on THAT one instead — a send turned
    // into a line break by a question answered a minute ago.
    // Only a box of many lines takes the break: a one-line Style box never spends the
    // mark, which would then turn the next phone send from the new text into a break.
    if (!blocked() && shadow.activeElement.tagName === "TEXTAREA") editor.breakOk = true;
    return;
  }
  event.preventDefault();
  if (blocked()) return;
  void editor.submit();
}

/**
 * One rung per press, and always the thing opened last: the question about unsent
 * text, then a started edit, then the window, and only when nothing is left open —
 * show mode itself.
 *
 * A window holding unsent text puts one extra rung in the way rather than a wall: the
 * key raises the question, and pressing it again answers "Discard", so the close goes
 * on from where it stopped. Only a fresh press does — see onKey() on auto-repeat. The
 * question before a deletion is not a rung at all: the key steps straight past it to
 * the next one.
 */
function onEscape() {
  if (busy) return;
  // An open choice list of the access window is the nearest rung.
  if (closeChoice()) return;
  if (pending) return discardText();
  const edit = startedEdit();
  if (edit) return requestCloseEdit(edit);
  if (popup) return requestClose(null);
  // The menu's window is the next rung: the list of threads, or the access window.
  if (menuWin) return closeMenuWin();
  setShown(false);
}

/** The box the keyboard is in, when it is one of ours; the shadow root is our own. */
function focusedEditor() {
  const active = shadow && shadow.activeElement;
  if (!active) return null;
  // The new-text box of the Text tab and the boxes of the Style tab send the window
  // they belong to, as its own box does.
  const typed = (active.tagName === "INPUT" && active.type === "text") || active.tagName === "TEXTAREA";
  return liveEditors().find((editor) => editor.area === active || (typed && editor.foot.contains(active))) || null;
}
