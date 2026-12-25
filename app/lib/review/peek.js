// The thread hint beside its pin: the first message, how many
// replies followed and the last one, shown while a mouse or a pen rests on the pin.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure. Its own file because widget.js is at the per-file line cap.
/* eslint-disable @typescript-eslint/no-unused-vars */

// How much of a message the hint shows; the thread itself has the rest.
const PEEK_CHARS = 140;

let peek = null;

/** A message cut to what a hint has room for. */
function clipped(text) {
  return text.length > PEEK_CHARS ? text.slice(0, PEEK_CHARS - 1).trimEnd() + "…" : text;
}

/** One message as the hint shows it: the signature line, then the text. */
function peekMessage(message) {
  const row = make("div", "pm");
  const who = make("div", "who");
  who.appendChild(make("span", "nm", signature(message)));
  if (message.agent) who.appendChild(make("span", "tag", S.ui.agent));
  else if (message.mine) who.appendChild(make("span", "tag", S.ui.you));
  else if (message.guest) who.appendChild(make("span", "tag", S.ui.guest));
  if (message.version != null) who.appendChild(make("span", "ver", "v" + message.version));
  row.appendChild(who);
  row.appendChild(make("div", "body", clipped(firstLine(message))));
  return row;
}

/**
 * Show a thread's hint beside its pin. Not while the widget waits on a question or
 * a send, and not for the thread already open in the window: it would only repeat it.
 */
function showPeek(thread, pinEl) {
  hidePeek();
  if (blocked() || (popup && popup.threadId === thread.id)) return;
  const messages = thread.messages;
  if (messages.length === 0) return;
  peek = make("div", "peek");
  peek.appendChild(peekMessage(messages[0]));
  if (messages.length > 1) {
    peek.appendChild(make("div", "pn", S.ui.replies + ": " + (messages.length - 1)));
    peek.appendChild(peekMessage(messages[messages.length - 1]));
  }
  shadow.appendChild(peek);
  // Beside the pin by preference, on its other side when the screen ends first.
  const rect = pinEl.getBoundingClientRect();
  const box = viewBox();
  const right = rect.right + 8;
  const left = right + peek.offsetWidth <= box.r - 8 ? right : rect.left - peek.offsetWidth - 8;
  peek.style.left = Math.max(box.l + 8, left) + "px";
  peek.style.top = Math.max(box.t + 8, Math.min(rect.top, box.b - peek.offsetHeight - 8)) + "px";
}

/** Take the hint down — the pointer left, the pin was clicked, or the pins redrawn. */
function hidePeek() {
  if (peek) peek.remove();
  peek = null;
}

/** Give a pin its hint: on a mouse or a pen resting on it, never on a touch. */
function peekOnHover(pinEl, thread) {
  pinEl.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    showPeek(thread, pinEl);
  });
  pinEl.addEventListener("pointerleave", hidePeek);
}
