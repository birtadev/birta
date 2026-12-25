// The panels the review widget opens: where one is placed, how it is
// dragged, the text box every remark and reply is written in, and the thread itself.
//
// A fragment, not a module — lib/review/asset.ts wraps this, selector.js, widget.js,
// closing.js and boot.js in one closure and serves the result as plain script. Split
// off because together they were past the per-file line cap, and the seam was already
// there. What a panel does when it is asked to CLOSE lives in closing.js.
//
// Its functions look unused to a linter reading this file alone: their callers are in
// widget.js, which shares this closure once asset.ts has joined the two.
/* eslint-disable @typescript-eslint/no-unused-vars */

/**
 * Take down whatever panel is open, unconditionally; there is only ever one. This one
 * asks nothing — it is what a close comes down to once requestClose() has established
 * there is nothing to lose, and what a successful send, a deleted thread and a page
 * changing under the widget all use directly.
 */
function dropPopup() {
  if (!popup) return;
  // The try-on goes with the window, whichever way it went.
  if (popup.onDrop) popup.onDrop();
  popup.el.remove();
  popup = null;
  // The "@" list stands over the window, outside it, so it goes with it here.
  for (const list of shadow.querySelectorAll(".mn")) list.remove();
  forgetEditors();
  markAnchor(null);
  // A change to the draft that waited for the window is shown now.
  liveWindowClosed();
}

/** Never cover the element being talked about, and never leave the screen. */
function place(el, rect) {
  const box = viewBox();
  const minX = box.l + 12;
  const minY = box.t + 12;
  const maxX = box.r - 12;
  const maxY = box.b - 12;
  const width = el.offsetWidth || 360;
  const height = el.offsetHeight || 220;
  let left = Math.min(rect.left, maxX - width);
  let top = rect.bottom + 10;
  if (top + height > maxY) {
    const above = rect.top - height - 10;
    if (above > minY) top = above;
    else {
      top = Math.max(minY, Math.min(rect.top, maxY - height));
      left = rect.right + 10;
      if (left + width > maxX) left = rect.left - width - 10;
    }
  }
  el.style.left = Math.max(minX, left) + "px";
  el.style.top = Math.max(minY, top) + "px";
}

/** Let the reviewer move a panel that happens to sit over what they are reading. */
function draggable(el, handle) {
  handle.addEventListener("mousedown", (event) => {
    // Nothing in the window answers while it is waiting for something,
    // and being dragged is something the window does.
    if (blocked() || event.target.tagName === "BUTTON") return;
    event.preventDefault();
    const rect = el.getBoundingClientRect();
    const dx = event.clientX - rect.left;
    const dy = event.clientY - rect.top;
    const move = (ev) => {
      const box = viewBox();
      el.style.left = Math.max(box.l, Math.min(ev.clientX - dx, box.r - rect.width)) + "px";
      el.style.top = Math.max(box.t, Math.min(ev.clientY - dy, box.b - 40)) + "px";
      if (popup) popup.anchor = null;
    };
    const up = () => {
      W.removeEventListener("mousemove", move, true);
      W.removeEventListener("mouseup", up, true);
    };
    W.addEventListener("mousemove", move, true);
    W.addEventListener("mouseup", up, true);
  });
}

/** The shell every panel shares: a draggable header with a title and a close button. */
function openPanel(anchor, title, extraButtons, number) {
  dropPopup();
  // The panel takes the pointer from the catcher, so the highlight under it would
  // otherwise stay frozen on whatever was hovered last. The subject keeps an outline
  // of its own instead, for as long as the panel is up.
  clearHover();
  markAnchor(anchor);
  const el = make("div", "pop");
  const head = make("div", "hd");
  // Drawn as the pin it was opened from, so the panel and the mark on the page are
  // plainly the same thing.
  if (number != null) head.appendChild(make("span", "no", String(number)));
  head.appendChild(make("span", "t", title));
  for (const button of extraButtons || []) head.appendChild(button);
  const close = make("button", "x", "✕");
  close.title = S.ui.close;
  close.setAttribute("aria-label", S.ui.close);
  close.addEventListener("click", () => requestClose(null));
  head.appendChild(close);
  el.appendChild(head);
  shadow.appendChild(el);
  popup = { el: el, anchor: anchor };
  draggable(el, head);
  return el;
}

/**
 * Put a finished panel where it fits. Called by the caller AFTER its content is in:
 * measured while the panel held only its header it would read a third of its real
 * height, decide it fits below the element, and put the Send button off the screen
 * for anything in the lower part of a page.
 */
function placePanel(el, anchor) {
  place(el, anchor ? anchor.getBoundingClientRect() : { left: 24, top: 24, right: 24, bottom: 24 });
}

/**
 * A text box with Send, and Cancel when the caller has somewhere to go back to — the
 * same control writes a remark, a reply and an edit. It hands back its own handle
 * rather than its element: what is typed in it is what every close has to ask about
 * first, so closing.js keeps a register of these.
 *
 * A new remark may carry an element change as well: `extra` is what the
 * tabs put together, and the box then counts it as something to send and to lose.
 * `allowEmpty` lets an edit save an empty text, for a remark whose change stands on its
 * own.
 *
 * The keys are not bound here. Enter and Shift+Enter belong to the widget as a whole
 * while one of its boxes has the focus, and onKey() in closing.js is where that is
 * decided — one owner for the keyboard rather than one per box.
 */
function composer(options) {
  const foot = make("div", "ft");
  const area = D.createElement("textarea");
  // A new remark and a reply may call an agent; an edit does not.
  const callsAgents = (options.kind === "remark" || options.kind === "reply") && viewer.mention;
  area.placeholder = callsAgents && options.mentionPlaceholder ? options.mentionPlaceholder : options.placeholder;
  // Set before the button reads it: assigning .value fires no input event, so a box
  // filled afterwards would sit there with Send greyed out over real text.
  area.value = options.initial || "";
  // On a phone the on-screen keyboard offers one key where a desktop has two, and it
  // is this one: it sends, and the key says so.
  area.setAttribute("enterkeyhint", "send");
  const row = make("div", "row");
  const error = make("div", "err");
  error.style.display = "none";
  row.appendChild(make("span", "sp"));
  if (options.onCancel) {
    const cancel = make("button", null, S.ui.cancel);
    cancel.addEventListener("click", () => options.onCancel(editor));
    row.appendChild(cancel);
  }
  const send = make("button", "go", options.sendLabel || S.ui.send);
  const extra = options.extra || null;
  // Nothing to send: no words, and no change either — a value that will not do is not
  // nothing but an error, said when Send is pressed.
  const nothing = () =>
    area.value.trim() === "" && !options.allowEmpty && !(extra && (extra.dirty() || extra.invalid()));
  let frozenNow = false;
  // Whether THIS box is the one in the air. Kept apart from the widget-wide `busy`:
  // that one says no send may start at all, while this only greys a button out — and
  // the other box of the same window must not grey out with it.
  let sending = false;
  // Nothing to send is shown rather than refused: the button is simply not available
  // until there is something in the box, instead of a click that appears to do nothing.
  send.disabled = nothing();
  area.addEventListener("input", () => {
    editor.breakOk = false;
    if (!sending) send.disabled = nothing();
  });
  const submit = async () => {
    const body = area.value.trim();
    // Whitespace alone is nothing to send, and a send already in flight is the
    // widget's to wait out — by key exactly as by button.
    if (blocked()) return;
    // Refused here, before anything leaves the page: the field and its tab are marked
    // already, and this says why nothing went.
    if (extra && extra.invalid()) return showError("bad_style");
    if (nothing()) return;
    sending = true;
    busy = true;
    send.disabled = true;
    // In a window with tabs nothing it holds changes while the send is out.
    if (extra) {
      extra.freeze(true);
      area.readOnly = true;
    }
    let failure;
    try {
      failure = await options.onSend(body, extra ? extra.payload() : null);
    } finally {
      // Released whatever the outcome: an in-flight send that never ended would leave
      // the window unclosable and the mode unleavable.
      busy = false;
      sending = false;
      if (extra) {
        extra.freeze(false);
        area.readOnly = frozenNow;
      }
    }
    send.disabled = nothing();
    if (!failure) {
      // Emptied here, not by a rebuild: a reply refreshes the list in place and the
      // box below it survives, so leaving the text would show the remark twice and
      // let the next click post it again.
      area.value = "";
      if (mention) mention.close();
      send.disabled = true;
      error.style.display = "none";
      return;
    }
    showError(failure);
  };
  /** A refusal under the window's buttons, whichever tab is up. */
  const showError = (code) => {
    error.textContent = S.errors[code] || S.errors.generic;
    error.style.display = "block";
  };
  send.addEventListener("click", () => void submit());
  // A line break nobody asked for is a send. On a phone the on-screen keyboard offers
  // one key where a desktop has two, and some of those keys put the break in without a
  // keydown this script can recognise as Enter — so the break itself is caught here and
  // turned into what that key does here. The one break the widget DID
  // authorise, Shift+Enter, is marked by onKey and passes through untouched.
  area.addEventListener("beforeinput", (event) => {
    if (event.inputType !== "insertLineBreak") return;
    const asked = editor.breakOk;
    editor.breakOk = false;
    if (asked) return;
    event.preventDefault();
    if (blocked()) return;
    void submit();
  });
  row.appendChild(send);
  foot.appendChild(area);
  foot.appendChild(row);
  foot.appendChild(error);
  const mention = callsAgents ? mentionPicker(area) : null;
  setTimeout(() => area.focus(), 0);
  const editor = {
    kind: options.kind,
    // Carried for an edit only: what the thread has to put the box back on when a
    // reply redraws the list under it.
    messageId: options.messageId,
    area: area,
    foot: foot,
    row: row,
    error: error,
    gone: false,
    /**
     * Out of service while the widget waits for an answer. Not just
     * unresponsive: a button that still looks pressable and does nothing reads as a
     * broken widget, so the buttons grey out — and the box the question is about goes
     * further and hands its whole row over to the question (see askDiscard).
     */
    freeze: (frozen) => {
      // Read-only rather than disabled: a disabled box loses the focus, and the answer
      // has to stay one keystroke away.
      area.readOnly = frozen;
      frozenNow = frozen;
      for (const button of row.querySelectorAll("button")) button.disabled = frozen;
      if (extra) extra.freeze(frozen);
      // Send goes back to what the box itself says, not to plain enabled: an empty box
      // or one still in the air must not come back out of the freeze pressable.
      if (!frozen) send.disabled = sending || nothing();
    },
    /** Read the box again after the tabs changed what there is to send. */
    refresh: () => {
      if (!sending && !frozenNow) send.disabled = nothing();
    },
    // Raised by onKey for the one line break the reviewer asked for, and cleared by
    // whoever reads it — see the beforeinput handler above.
    breakOk: false,
    // The "@" list of this box, whose keys onKey hands over while it is up.
    mention: mention,
    // Nothing to lose is measured against what is already stored: an empty remark or
    // reply, and an edit whose text differs from the saved one only at its edges.
    dirty: () =>
      area.value.trim() !== (options.initial || "").trim() || Boolean(extra && (extra.dirty() || extra.invalid())),
    submit: submit,
    discard: () => {
      editor.gone = true;
      if (options.onClose) options.onClose();
    },
  };
  return trackEditor(editor);
}

/** Open a brand-new thread on the element that was just clicked. */
function openComposer(target) {
  // Both read before any try-on: the thread is filed on the element as its version
  // has it, and its header names it by the text it has there.
  const label = labelOf(target);
  const selector = selectorOf(target);
  const el = openPanel(target, label, []);
  popup.selector = selector;
  let editor = null;
  let tabs = null;
  const edits = startEdits(target, () => {
    if (editor) editor.refresh();
    if (tabs) tabs.paintMarks();
  });
  editor = composer({
    kind: "remark",
    placeholder: S.ui.placeholder,
    mentionPlaceholder: S.ui.placeholderMention,
    extra: edits,
    onSend: async (body, change) => {
      const answer = await send("POST", "/threads", {
        // The key the server gave us for this page, not our own reading of the URL:
        // storing under one and matching under another loses the pin silently.
        page: pageKey,
        selector: selector,
        label: label,
        body: body,
        ...(change ? { change: change } : {}),
      });
      if (answer.error) return tooLongWhich(answer.error, body, change);
      threads.push(answer.data.thread);
      openCount = answer.data.openCount;
      dropPopup();
      render();
      return null;
    },
    // Cancel here closes the window, because the box IS the window — so it asks
    // first, like every other way of closing it.
    onCancel: () => requestClose(null),
  });
  el.appendChild(editor.foot);
  if (edits) {
    tabs = attachTabs(editor, edits);
    popup.tabs = tabs;
    popup.edits = edits;
    popup.onDrop = () => edits.drop();
  }
  placePanel(el, target);
}

/**
 * The thread itself: every message, the resolve switch and a reply box. A thread
 * without a place on this version opens over no element and says so in
 * its header; on a past version it opens to be read, with neither switch nor box.
 */
function openThread(thread) {
  // The threads are reloaded while the window is up, so whatever it does acts on the
  // thread as it stands now rather than on the copy it was opened with.
  const current = () => currentThread(thread);
  const target = thread.placed === false ? null : elementFor(thread.selector);
  // The window stands by its element, so a collapsed block hiding it opens.
  if (target) unfoldAround(target);
  // Whether a remark has been dealt with is the project's to say, so someone who
  // arrived by the link gets no switch at all rather than one that refuses — a control
  // that says no is worse than one that is not there.
  const toggle = viewer.canResolve && actual
    ? make("button", "tog" + (thread.resolved ? " done" : ""), thread.resolved ? S.ui.reopen : S.ui.resolve)
    : null;
  if (toggle) {
    toggle.addEventListener("click", () => {
      if (blocked()) return;
      void toggleResolved(current(), toggle);
    });
  }
  const title = thread.placed === false ? S.ui.notOnVersion : thread.label;
  const el = openPanel(target, title, toggle ? [toggle] : [], thread.number);
  // Which thread the window holds: its pin shows no thread hint while it is open.
  popup.threadId = thread.id;
  // What a page swap finds the window's element by again.
  if (target) popup.selector = thread.selector;
  // The chip in the header is the pin, so it carries the pin's state: bright while the
  // remark is open, quiet once it is closed.
  if (thread.resolved) el.querySelector(".no").classList.add("done");

  const list = make("div", "list");
  for (const message of thread.messages) list.appendChild(messageRow(thread, message));
  el.appendChild(list);
  if (!actual) {
    placePanel(el, target);
    return;
  }

  // No cancel of its own: a reply box is closed by closing the thread,
  // and that is what asks about whatever is in it.
  el.appendChild(
    composer({
      kind: "reply",
      placeholder: S.ui.replyPlaceholder,
      mentionPlaceholder: S.ui.replyPlaceholderMention,
      onSend: async (body) => {
        const answer = await send("POST", "/threads/" + thread.id + "/messages", { body: body });
        if (answer.error) return answer.error;
        const now = current();
        if (!now.messages.some((m) => m.id === answer.data.message.id)) now.messages.push(answer.data.message);
        refreshThread(now);
        return null;
      },
    }).foot,
  );
  placePanel(el, target);
  if (!target && thread.placed !== false) toast(S.ui.missing);
}

/** Close a thread or reopen it; the pin and the menu's number follow immediately. */
async function toggleResolved(thread, toggle) {
  const answer = await send("POST", "/threads/" + thread.id + "/resolve", { resolved: !thread.resolved });
  if (answer.error) return toast(S.errors[answer.error] || S.errors.generic);
  thread.resolved = answer.data.resolved;
  openCount = answer.data.openCount;
  render();
  // The switch is the only thing that changes, so it changes in place: reopening the
  // panel would put it back over its element and scroll the thread to the top, which
  // is what refreshThread exists to avoid.
  toggle.textContent = thread.resolved ? S.ui.reopen : S.ui.resolve;
  toggle.className = "tog" + (thread.resolved ? " done" : "");
}

/**
 * Which field a body over the server's read ceiling is about. That ceiling fits both
 * fields at their limit, so going over it means one of them is past its own — the
 * longer one; the server cannot tell them apart without reading the body.
 */
function tooLongWhich(code, body, change) {
  if (code !== "too_long" || !change || !change.text) return code;
  return Array.from(change.text).length > Array.from(body).length ? "text_too_long" : code;
}
