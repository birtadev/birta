// An element change as the thread shows it: the new text and the new
// values of the changed properties — only what to change, never how it looked.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure. The names and list values arrive fixed, the same in every language; this is
// where they turn into the viewer's words.
/* eslint-disable @typescript-eslint/no-unused-vars */

/** A property's value as a person reads it: a list value by its name, the rest as typed. */
function styleValueText(entry) {
  return S.ui["preset:" + entry.name + ":" + entry.value] || entry.value;
}

/** The change under a message's text, or null when the message carries none. */
function changeView(change) {
  if (!change) return null;
  const view = make("div", "chg");
  if (change.text !== undefined) {
    view.appendChild(make("div", "ch", S.ui.newText));
    view.appendChild(make("div", "cv", change.text));
  }
  if (change.style && change.style.length) {
    view.appendChild(make("div", "ch", S.ui.newStyle));
    for (const entry of change.style) {
      view.appendChild(make("div", "cv", (S.ui["style:" + entry.name] || entry.name) + ": " + styleValueText(entry)));
    }
  }
  return view;
}

/**
 * What a message says in one line — the thread hint and the list of all threads show
 * it. A remark with no words of its own reads as its change: the new text, or the
 * names of the changed properties.
 */
function firstLine(message) {
  if (message.body || !message.change) return message.body;
  const change = message.change;
  if (change.text !== undefined) return S.ui.newText + ": " + change.text;
  const names = (change.style || []).map((entry) => S.ui["style:" + entry.name] || entry.name);
  return S.ui.newStyle + ": " + names.join(", ");
}
