// The "@" list of a text box: typing "@" — or "@" and the start of a short
// name — at the edge of a word offers the agents this viewer may call, the built-in one
// first, then their own. Picking one puts "@name " into the text, which is all a mention
// is: typed by hand in the same form it counts the same.
//
// A fragment, not a module — lib/review/asset.ts wraps it with panels.js, which builds
// the box, and closing.js, whose onKey hands it the keys while the list is up.
/* eslint-disable @typescript-eslint/no-unused-vars */

// "@" and what follows it up to the caret, when the "@" starts a word: not inside an
// email or a longer word — the same edges the server reads a mention by.
const MENTION_AT_CARET = /(?:^|[^\p{L}\p{N}_@.+-])@([a-z0-9-]*)$/iu;

// A mention in a message's text: the same edges, and a short name after the "@".
const MENTION_IN_TEXT = /(^|[^\p{L}\p{N}_@.+-])@([a-z0-9][a-z0-9-]*)/giu;

// The box's styles a copy needs to wrap its text the way the box does.
const MIRRORED = [
  "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
  "textTransform", "wordSpacing", "tabSize",
];

/**
 * Where on the screen the box's caret is: a hidden copy of the box wraps the text up to
 * the caret the same way, and the end of that text is where the caret stands.
 */
function caretPoint(area, at) {
  const copy = make("div");
  const style = getComputedStyle(area);
  for (const name of MIRRORED) copy.style[name] = style[name];
  copy.style.position = "fixed";
  copy.style.visibility = "hidden";
  copy.style.whiteSpace = "pre-wrap";
  copy.style.overflowWrap = "break-word";
  copy.style.top = "0";
  copy.style.left = "-9999px";
  copy.textContent = area.value.slice(0, at);
  const mark = make("span", null, "​");
  copy.appendChild(mark);
  shadow.appendChild(copy);
  const line = parseFloat(style.lineHeight) || 20;
  const x = mark.offsetLeft;
  const y = mark.offsetTop;
  copy.remove();
  const rect = area.getBoundingClientRect();
  return { x: rect.left + x - area.scrollLeft, top: rect.top + y - area.scrollTop, bottom: rect.top + y - area.scrollTop + line };
}

/** The short names a message's "@" is drawn as a mention for: the built-in one and the viewer's own. */
function mentionHandles() {
  const handles = new Set(["birta"]);
  if (viewer.mention) for (const agent of viewer.mention.agents) handles.add(agent.handle);
  return handles;
}

/** A message's text with each "@name" of a known agent drawn as a mention. */
function mentionText(className, text) {
  const node = make("div", className);
  const handles = mentionHandles();
  let last = 0;
  for (const match of text.matchAll(MENTION_IN_TEXT)) {
    if (!handles.has(match[2].toLowerCase())) continue;
    const start = match.index + match[1].length;
    node.appendChild(D.createTextNode(text.slice(last, start)));
    node.appendChild(make("span", "mt", "@" + match[2]));
    last = start + 1 + match[2].length;
  }
  node.appendChild(D.createTextNode(text.slice(last)));
  return node;
}

/**
 * An agent's avatar in the list: the built-in one wears Birta's mark, a known tool its
 * own mark, and any other tool the initial of its name.
 */
function agentAvatar(agent) {
  const avatar = make("span", "av" + (agent.own ? "" : " b"));
  // Own keys only: a tool that calls itself "constructor" is not one of the table's.
  const known = Object.hasOwn(AGENT_MARKS, agent.handle) ? AGENT_MARKS[agent.handle] : null;
  if (!agent.own) {
    avatar.appendChild(logoMark());
  } else if (known) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = D.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", known.viewBox);
    svg.setAttribute("aria-hidden", "true");
    const path = D.createElementNS(ns, "path");
    path.setAttribute("d", known.d);
    if (known.evenOdd) path.setAttribute("fill-rule", "evenodd");
    svg.appendChild(path);
    avatar.appendChild(svg);
  } else {
    avatar.textContent = agent.label.slice(0, 1).toUpperCase();
  }
  return avatar;
}

/** Attach the list to one box, or nothing for a viewer whose "@" stays text. */
function mentionPicker(area) {
  const agents = viewer.mention ? viewer.mention.agents : null;
  if (!agents || agents.length === 0) return null;
  // Over the window rather than inside it: the window clips what leaves its edges, and
  // the list stands at the caret, wherever that is.
  const list = make("div", "mn");
  list.setAttribute("role", "listbox");
  let shown = [];
  let active = 0;
  // Where the "@" being completed starts in the text.
  let from = -1;

  const close = () => {
    list.remove();
    shown = [];
    from = -1;
  };
  const paint = (typed) => {
    list.textContent = "";
    // The heading only while the whole list is up: filtered, the names speak for themselves.
    if (typed === "") list.appendChild(make("div", "ml", S.ui.agents));
    shown.forEach((agent, index) => {
      const item = make("div", "mi" + (index === active ? " on" : ""));
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(index === active));
      item.appendChild(agentAvatar(agent));
      item.appendChild(make("span", "nm", agent.label));
      const handle = make("span", "hn");
      // Only what was typed after the "@" is marked; a bare "@" marks nothing.
      if (typed !== "") handle.appendChild(make("b", null, "@" + agent.handle.slice(0, typed.length)));
      handle.appendChild(D.createTextNode((typed === "" ? "@" : "") + agent.handle.slice(typed.length)));
      item.appendChild(handle);
      if (!agent.own) item.appendChild(make("span", "tg", S.ui.builtInAgent));
      // Pressed, not clicked: a click would take the focus out of the box first.
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        choose(index);
      });
      list.appendChild(item);
    });
    const keys = make("div", "mk");
    for (const [key, label] of [["↑↓", S.ui.mentionMove], ["↵", S.ui.mentionPick], ["esc", S.ui.mentionClose]]) {
      const hint = make("span");
      hint.append(make("kbd", null, key), " " + label);
      keys.appendChild(hint);
    }
    list.appendChild(keys);
  };
  /** Stand the list under the "@", or over it when the screen runs out below. */
  const place = () => {
    const point = caretPoint(area, from);
    const box = viewBox();
    const width = list.offsetWidth || 264;
    const height = list.offsetHeight || 140;
    list.style.left = Math.max(box.l + EDGE, Math.min(point.x - 8, box.r - EDGE - width)) + "px";
    const below = point.bottom + 6;
    list.style.top = (below + height <= box.b - EDGE ? below : Math.max(box.t + EDGE, point.top - 6 - height)) + "px";
  };
  const update = () => {
    const before = area.value.slice(0, area.selectionStart);
    const match = MENTION_AT_CARET.exec(before);
    if (!match || area.selectionStart !== area.selectionEnd) return close();
    const typed = match[1].toLowerCase();
    shown = agents.filter((agent) => agent.handle.startsWith(typed));
    if (shown.length === 0) return close();
    from = before.length - typed.length - 1;
    active = Math.min(active, shown.length - 1);
    paint(typed);
    if (!list.isConnected) shadow.appendChild(list);
    place();
  };
  const choose = (index) => {
    const agent = shown[index];
    if (!agent || from < 0) return close();
    const insert = "@" + agent.handle + " ";
    const caret = area.selectionStart;
    area.value = area.value.slice(0, from) + insert + area.value.slice(caret);
    const at = from + insert.length;
    area.setSelectionRange(at, at);
    area.focus();
    // The box hears an edit, so Send wakes up; the text before the caret now ends in a
    // space, so the list closes on the same event.
    area.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const typedNow = () => {
    const match = MENTION_AT_CARET.exec(area.value.slice(0, area.selectionStart));
    return match ? match[1].toLowerCase() : "";
  };

  area.addEventListener("input", () => {
    active = 0;
    update();
  });
  area.addEventListener("click", update);
  area.addEventListener("scroll", () => {
    if (list.isConnected) place();
  });
  area.addEventListener("blur", close);

  return {
    close: close,
    /** Take a key while the list is up; true when it was the list's. */
    key: (event) => {
      if (!list.isConnected) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        active = (active + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
        paint(typedNow());
        return true;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        choose(active);
        return true;
      }
      if (event.key === "Escape") {
        close();
        return true;
      }
      return false;
    },
  };
}
