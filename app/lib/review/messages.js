// The messages of an open thread: how each one is signed, the
// author's own controls on it, and the thread redrawn in place under a started edit.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure. Split off panels.js together with the agent's signature and the
// version mark, which took that file past the per-file line cap.

/** Author time as the reviewer reads it: the clock today, the date before that. */
function when(iso) {
  const at = new Date(iso);
  const today = new Date().toDateString() === at.toDateString();
  /** @type {Intl.DateTimeFormatOptions} */
  const options = today
    ? { hour: "2-digit", minute: "2-digit" }
    : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
  try {
    return new Intl.DateTimeFormat(S.locale, options).format(at);
  } catch {
    return at.toISOString().slice(0, 16).replace("T", " ");
  }
}

/**
 * The name a message is signed with. An agent's carries the tool it connected through
 * and the person it wrote for, the word "Agent" standing in when the tool gave no name.
 */
function signature(message) {
  if (!message.agent) return message.author;
  return (message.agentName || S.ui.agentFallback) + " · " + message.author;
}

/** One stored message with its signature, and the author's own controls. */
function messageRow(thread, message) {
  const row = make("div", "msg");
  // Which message this row draws: a started edit is moved back onto it whenever the
  // thread is redrawn under it (see refreshThread).
  row.setAttribute("data-msg", message.id);
  const who = make("div", "who");
  who.appendChild(make("span", "nm", signature(message)));
  // One mark at most: "agent" for what an agent wrote for its person,
  // "you" for one's own, "guest" for a remark left by someone who came in by link. None
  // replaces the name — the owner reads a thread months later and the nickname is all that
  // is left of the person.
  if (message.agent) who.appendChild(make("span", "tag", S.ui.agent));
  else if (message.mine) who.appendChild(make("span", "tag", S.ui.you));
  else if (message.guest) who.appendChild(make("span", "tag", S.ui.guest));
  // The version it was left on: a thread that came over from the
  // version before carries its history, and this is how the two are told apart.
  if (message.version != null) who.appendChild(make("span", "ver", "v" + message.version));
  who.appendChild(make("span", null, when(message.createdAt)));
  if (message.editedAt) who.appendChild(make("span", null, S.ui.edited));
  who.appendChild(make("span", "sp"));
  const body = mentionText("body", message.body);
  const change = changeView(message.change);

  // Only on a version that still takes writes: a past version is read.
  // An agent's message is never edited, and only its person may delete it.
  if (message.mine && actual) {
    // Held back until the message is hovered or focused: shown always, two controls
    // per message turned a thread of two remarks into six things to read.
    const act = make("div", "act");
    if (!message.agent) {
      const edit = make("button", null, S.ui.edit);
      edit.addEventListener("click", () => startEdit(thread, message, row, body));
      act.appendChild(edit);
    }
    const remove = make("button", "del", S.ui.remove);
    remove.addEventListener("click", () => askRemove(thread, message, row));
    act.appendChild(remove);
    who.appendChild(act);
  }
  row.appendChild(who);
  row.appendChild(body);
  // Under the words, and outside the edit: what the element should become stays as
  // it was sent, whatever is done to the text.
  if (change) row.appendChild(change);
  // "Open vN" under an agent's answer: the draft it made the edit in.
  if (message.action) {
    const open = make("a", "mact", S.ui.openAction + " v" + message.action.version);
    open.href = message.action.url;
    open.target = "_blank";
    open.rel = "noopener";
    row.appendChild(open);
  }
  // Only ever sent to the author: why the agent they called did not answer here. A
  // code, worded in the reader's language like a refusal.
  if (message.notice) {
    row.appendChild(make("div", "mnote", S.errors[message.notice] || S.errors.generic));
  }
  return row;
}

/** Rewrite one's own message in place, so the thread keeps its shape while editing. */
function startEdit(thread, message, row, body) {
  // One at a time in a thread: a second box would give the reviewer two
  // unsent texts on the same screen with no way to tell which the question is about.
  if (blocked() || startedEdit()) return;
  body.style.display = "none";
  const editor = composer({
    kind: "edit",
    messageId: message.id,
    placeholder: S.ui.placeholder,
    sendLabel: S.ui.save,
    initial: message.body,
    // A remark that carries a change may lose its words and still say something.
    allowEmpty: Boolean(message.change),
    onSend: async (text) => {
      const answer = await send("PATCH", "/messages/" + message.id, { body: text });
      if (answer.error) return answer.error;
      // The threads may have been reloaded since the edit opened: the copy on screen now
      // is the one to change and redraw from.
      const now = currentThread(thread);
      const stored = now.messages.find((m) => m.id === message.id) || message;
      stored.body = text;
      stored.editedAt = answer.data.editedAt;
      // Spent before the redraw that takes its element away, so the rebuild below does
      // not carry an emptied box back onto the message it has just saved.
      editor.gone = true;
      refreshThread(now);
      return null;
    },
    // Cancel closes the edit, not the thread — and asks first if there is anything in
    // it that is not stored yet.
    onCancel: (self) => requestCloseEdit(self),
    onClose: () => {
      // The row is read now rather than captured when the edit opened: a reply sent
      // below moves this box onto a freshly built row (see restoreEdit), and showing
      // the old row's text again would leave the live one hidden.
      const on = editor.foot.parentElement;
      editor.foot.remove();
      const showing = on ? on.querySelector(".body") : body;
      if (showing) showing.style.display = "";
    },
  });
  // Where the text was, above the change the edit does not touch.
  row.insertBefore(editor.foot, body.nextSibling);
}

/**
 * Ask before deleting, in the panel itself. A browser dialog would throw the reviewer
 * out of the page they are reading and answer in the browser's language rather than
 * in the one the rest of this widget speaks.
 */
function askRemove(thread, message, row) {
  if (blocked() || row.querySelector(".ask")) return;
  const first = thread.messages[0] && thread.messages[0].id === message.id;
  const ask = askRow(
    "ask",
    first ? S.ui.confirmThread : S.ui.confirmMessage,
    S.ui.cancel,
    S.ui.remove,
    () => {
      if (blocked()) return;
      ask.remove();
    },
    () => {
      if (blocked()) return;
      void removeMessage(thread, message);
    },
  );
  row.appendChild(ask);
}

/** Delete one's own message; the first one takes the whole thread and its pin. */
async function removeMessage(opened, message) {
  const answer = await send("DELETE", "/messages/" + message.id, null);
  if (answer.error) return toast(S.errors[answer.error] || S.errors.generic);
  const thread = currentThread(opened);
  openCount = answer.data.openCount;
  if (answer.data.threadDeleted) {
    threads = threads.filter((t) => t.id !== thread.id);
    dropPopup();
    render();
    return;
  }
  thread.messages = thread.messages.filter((m) => m.id !== message.id);
  refreshThread(thread);
}

/** The thread as the widget holds it now: a reload replaces the copies windows opened with. */
function currentThread(thread) {
  return threads.find((t) => t.id === thread.id) || thread;
}

/**
 * Redraw the messages of the panel that is already open, in place. Reopening instead
 * would put the panel back over its element and scroll the thread to the top —
 * undoing, on every reply, whatever the owner had dragged it aside to read.
 */
function refreshThread(thread) {
  if (!popup) return;
  const list = popup.el.querySelector(".list");
  if (!list) return;
  const scrolled = list.scrollTop;
  // A started edit outlives the rebuild. Redrawn around it, the box — and whatever is
  // typed in it — would go without anyone having closed it, and the
  // only three things allowed to take unsent text silently; a reply below it is none
  // of them.
  const editing = startedEdit();
  // So does an open "delete?" question: the threads are reloaded under it whenever
  // anything in the project changes, and it must not vanish under the pointer.
  // Only a delete question sits right on a message row; the discard question of a
  // started edit lives in its box, and restoreEdit carries that.
  const asking = list.querySelector(":scope > [data-msg] > .ask:not(.dis)");
  const askedOn = asking && asking.parentElement ? asking.parentElement.getAttribute("data-msg") : null;
  list.textContent = "";
  for (const message of thread.messages) list.appendChild(messageRow(thread, message));
  if (editing) restoreEdit(list, editing);
  if (asking) {
    const row = [...list.children].find((r) => r.getAttribute("data-msg") === askedOn);
    // A message deleted elsewhere meanwhile takes its question with it.
    if (row) row.appendChild(asking);
  }
  list.scrollTop = scrolled;
}

/** Put a started edit back on its message once the thread has been redrawn. */
function restoreEdit(list, editing) {
  for (const row of list.children) {
    if (row.getAttribute("data-msg") !== editing.messageId) continue;
    const body = row.querySelector(".body");
    if (body) body.style.display = "none";
    row.insertBefore(editing.foot, body ? body.nextSibling : null);
    return;
  }
  // The message it was written against is gone — someone else deleted it while this
  // was open. There is nothing left to save the text onto.
  editing.discard();
}
