// The access window's controls: the choice list every choice of the
// window opens, the switches, and its buttons — the panel's controls, drawn by hand.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure, after access-window.js, which draws with these.
/* eslint-disable @typescript-eslint/no-unused-vars */

// Lucide glyphs the menu and its windows draw, inline: the widget ships as one script.
const GLYPH = {
  chevron: "m6 9 6 6 6-6",
  check: "M20 6 9 17l-5-5",
  lock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4",
  link: "M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 1 1 0 10h-2M8 12h8",
  key: "M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8a6.5 6.5 0 1 0-4-4zM16.5 7.5h.01",
  eye: "M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  comment: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2",
  pencil: "M21.17 6.81a1 1 0 0 0-3.98-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5zM15 5l4 4",
  remove: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM22 11h-6",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 7l-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7",
  info: "M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zM12 16v-4M12 8h.01",
  commentPlus: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM12 7v6M9 10h6",
  plus: "M12 5v14M5 12h14",
  threads: "M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2zM18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1",
};

/** One stroked glyph as an SVG element. */
function glyph(name) {
  const svg = D.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "gl");
  svg.setAttribute("aria-hidden", "true");
  const path = D.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", GLYPH[name]);
  svg.appendChild(path);
  return svg;
}

// The one choice list that can be open, kept so a click elsewhere or the exit key
// closes it before anything else.
let choice = null;

/** Close the open choice list; true when there was one, so the exit key stops there. */
function closeChoice() {
  if (!choice) return false;
  D.removeEventListener("pointerdown", choice.outside, true);
  shadow.removeEventListener("pointerdown", choice.inside, true);
  choice.list.remove();
  choice.trigger.setAttribute("aria-expanded", "false");
  choice = null;
  return true;
}

/**
 * A quiet button with the current value that opens a one-of list with a tick — the
 * control every choice of the window uses, as the panel does. The list is fixed
 * to the screen rather than placed in the window, whose scrolling would clip it.
 * `extra` adds rows under a line: the owner's "Remove access".
 */
function choiceButton(label, options, chosen, onPick, extra, className) {
  const current = options.find((option) => option.value === chosen) || options[0];
  const trigger = make("button", "ch" + (className ? " " + className : ""));
  trigger.type = "button";
  trigger.setAttribute("aria-label", label);
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  trigger.appendChild(make("span", "cv", current.label));
  trigger.appendChild(glyph("chevron"));
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    if (blocked()) return;
    const wasMine = choice && choice.trigger === trigger;
    closeChoice();
    if (wasMine) return;
    const list = make("div", "chl");
    list.setAttribute("role", "menu");
    for (const option of options) {
      const item = make("button", "chi");
      item.type = "button";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(option.value === chosen));
      if (option.icon) item.appendChild(glyph(option.icon));
      const words = make("span", "chw", option.label);
      if (option.hint) words.appendChild(make("small", null, option.hint));
      item.appendChild(words);
      const tick = make("span", "tick");
      tick.appendChild(glyph("check"));
      item.appendChild(tick);
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        closeChoice();
        if (option.value !== chosen) onPick(option.value);
      });
      list.appendChild(item);
    }
    if (extra) {
      list.appendChild(make("div", "chs"));
      const item = make("button", "chi bad");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.appendChild(glyph(extra.icon));
      item.appendChild(make("span", "chw", extra.label));
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        closeChoice();
        extra.onPick();
      });
      list.appendChild(item);
    }
    shadow.appendChild(list);
    trigger.setAttribute("aria-expanded", "true");
    // A press anywhere but the list and its button closes it, on the page too. The
    // document sees a press in our closed root retargeted to the host, without the
    // nodes inside, so those are judged on the root itself and the page skips them.
    const inside = (e) => {
      const path = e.composedPath();
      if (!path.includes(list) && !path.includes(trigger)) closeChoice();
    };
    const outside = (e) => {
      if (!e.composedPath().includes(shadow.host)) closeChoice();
    };
    D.addEventListener("pointerdown", outside, true);
    shadow.addEventListener("pointerdown", inside, true);
    choice = { trigger: trigger, list: list, outside: outside, inside: inside };
    placeChoice(trigger, list, (className || "").split(" ").includes("end"));
  });
  return trigger;
}

/** Fix the list under its button, flipped above when the screen runs out below. */
function placeChoice(trigger, list, alignEnd) {
  const rect = trigger.getBoundingClientRect();
  const box = viewBox();
  const width = list.offsetWidth || 220;
  const height = list.offsetHeight || 120;
  const left = alignEnd ? rect.right - width : rect.left;
  list.style.left = Math.max(box.l + EDGE, Math.min(left, box.r - EDGE - width)) + "px";
  const below = rect.bottom + 4;
  list.style.top = (below + height <= box.b - EDGE ? below : Math.max(box.t + EDGE, rect.top - 4 - height)) + "px";
}

/** A switch: a button with a thumb, on or off, possibly held off with a reason. */
function switchControl(label, on, disabled, onFlip) {
  const button = make("button", "sw");
  button.type = "button";
  button.setAttribute("role", "switch");
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-checked", String(on));
  if (disabled) button.setAttribute("aria-disabled", "true");
  button.addEventListener("click", () => {
    if (disabled || blocked()) return;
    onFlip(!on);
  });
  return button;
}

/** A labelled row with a switch on the right and a quiet line under the label. */
function switchRow(label, hint, on, disabled, onFlip) {
  const row = make("div", "srow");
  const words = make("span", "sl", label);
  if (hint) words.appendChild(make("small", null, hint));
  row.appendChild(words);
  row.appendChild(switchControl(label, on, disabled, onFlip));
  return row;
}

/** A small button of the window. */
function windowButton(label, onClick, className) {
  const button = make("button", "ab" + (className ? " " + className : ""), label);
  button.type = "button";
  button.addEventListener("click", () => {
    if (blocked()) return;
    onClick();
  });
  return button;
}

/** A button that copies `text`, and says so — or shows it when the clipboard refuses. */
function copyButton(label, done, text) {
  return windowButton(label, async () => {
    try {
      await W.navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      toast(text);
    }
  });
}

