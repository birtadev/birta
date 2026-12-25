// The Style tab of the new-remark window: the element's look in a few
// fields, filled with what it has now, and tried on the page as they change.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure and hands in STYLE_NAMES and STYLE_PRESET_VALUES, the fixed names and list
// values the server accepts, so the two cannot drift apart.
/* eslint-disable @typescript-eslint/no-unused-vars */

// How each property is typed in. A size takes a bare number as pixels; the line
// height does not, because a bare number is a value of its own there.
const STYLE_KINDS = {
  color: "color",
  "background-color": "color",
  "font-size": "size",
  "font-weight": "list",
  "line-height": "plain",
  "text-align": "list",
  padding: "quad",
  margin: "quad",
  "border-radius": "size",
};
// The four sides, in the order a shorthand lists them.
const SIDES = ["top", "right", "bottom", "left"];
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"];
// The list entry that opens a box for a value of one's own. Never a value itself: a
// value is trimmed, so it never starts with a space.
const OWN = " own";
// A negative value is a value nobody can apply — except an outer margin.
const NEGATIVE_OK = ["margin"];

// A 1×1 canvas that turns a colour of any space into sRGB pixels; false where none.
let paint = null;

/** A computed colour in sRGB, as rgba(): a browser may compute oklch() or lab() as is. */
function srgb(v) {
  if (v === "" || /^rgba?\(/.test(v) ||!(W.CSS && W.CSS.supports && W.CSS.supports("color", v))) return v;
  if (paint === null) {
    const canvas = D.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    paint = (canvas.getContext && canvas.getContext("2d", { willReadFrequently: true })) || false;
  }
  if (!paint) return v;
  paint.clearRect(0, 0, 1, 1);
  paint.fillStyle = v;
  paint.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
  return "rgba(" + r + ", " + g + ", " + b + ", " + a / 255 + ")";
}

/** A computed colour as a code the reviewer can read and type back. */
function hexColor(value) {
  const v = srgb(String(value).trim().toLowerCase());
  if (v === "transparent") return "#00000000";
  const m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!m) return v;
  const hex = (n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, "0");
  let alpha = "";
  if (m[4] !== undefined) {
    const a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    if (a < 1) alpha = hex(a * 255);
  }
  return "#" + hex(m[1]) + hex(m[2]) + hex(m[3]) + alpha;
}

/** A typed size with its unit: a bare number is read as pixels. */
function withUnits(value) {
  return value
    .trim()
    .split(/\s+/)
    .map((part) => (/^-?\d*\.?\d+$/.test(part) ? part + "px" : part))
    .join(" ");
}

/** Whether a value typed for a property is one the page could apply. */
function applicable(name, value) {
  if (value === "") return false;
  // A sign is a minus right before a number: the spaced one in calc() subtracts, and a
  // colour's negative hue is a colour like any other.
  const family = name.split("-")[0];
  const signed = STYLE_KINDS[name] !== "color" && !NEGATIVE_OK.includes(family);
  if (signed && /(^|[\s(,])-[\d.]/.test(value)) return false;
  if (W.CSS && typeof W.CSS.supports === "function") return W.CSS.supports(name, value);
  const probe = D.createElement("div").style;
  probe.setProperty(name, value);
  return probe.getPropertyValue(name) !== "";
}

/** What the element has now for one property, as its field shows it. */
function currentValue(computed, name) {
  const kind = STYLE_KINDS[name];
  if (kind === "color") return hexColor(computed.getPropertyValue(name));
  if (kind === "quad") return SIDES.map((side) => computed.getPropertyValue(name + "-" + side).trim()).join(" ");
  if (name === "border-radius") {
    const corners = CORNERS.map((c) => computed.getPropertyValue("border-" + c + "-radius").trim());
    // One number when the corners agree, all four when they differ.
    return corners.every((c) => c === corners[0]) ? corners[0] : corners.join(" ");
  }
  return computed.getPropertyValue(name).trim();
}

/** A text box of the Style tab. */
function styleInput(value, size) {
  const input = D.createElement("input");
  input.type = "text";
  input.value = value;
  input.spellcheck = false;
  if (size) input.size = size;
  return input;
}

/**
 * One property's field: its control, its way back, and what it says about itself.
 * Only a value the reviewer touched is ever checked — the one the element opened with
 * is never an error, not even a negative margin.
 */
function styleField(name, initial, onChange) {
  const kind = STYLE_KINDS[name];
  const row = make("div", "sr");
  row.appendChild(make("span", "sl", S.ui["style:" + name] || name));
  const ctl = make("span", "sc");
  row.appendChild(ctl);
  const inputs = [];
  let read;
  let swatch = null;
  let frozen = false;
  if (kind === "quad") {
    const parts = initial.split(" ");
    for (let i = 0; i < 4; i++) inputs.push(styleInput(parts[i] || "", 4));
    read = () => inputs.map((input) => withUnits(input.value)).join(" ");
  } else if (kind === "list") {
    const select = D.createElement("select");
    const known = (STYLE_PRESET_VALUES[name] || []).slice();
    for (const value of known) select.appendChild(option(value, S.ui["preset:" + name + ":" + value] || value));
    if (!known.includes(initial)) select.appendChild(option(initial, initial));
    select.appendChild(option(OWN, S.ui.ownValue));
    select.value = initial;
    const own = styleInput(initial);
    own.style.display = "none";
    select.addEventListener("change", () => {
      const mine = select.value === OWN;
      own.style.display = mine ? "" : "none";
      if (mine) own.focus();
    });
    inputs.push(select, own);
    read = () => (select.value === OWN ? own.value.trim() : select.value);
  } else {
    const input = styleInput(initial);
    inputs.push(input);
    read = () => (kind === "size" ? withUnits(input.value) : input.value.trim());
    if (kind === "color") {
      // The browser's own picker beside the code: it knows six digits only, so the
      // code box stays the field and the picker just writes into it.
      swatch = D.createElement("input");
      swatch.type = "color";
      swatch.className = "sw";
      if (/^#[0-9a-f]{6}/.test(initial)) swatch.value = initial.slice(0, 7);
      swatch.classList.toggle("none", /^#[0-9a-f]{6}00$/i.test(initial));
      swatch.title = S.ui.pickColor;
      swatch.addEventListener("input", () => {
        input.value = swatch.value;
        changed();
      });
      ctl.appendChild(swatch);
    }
  }
  for (const input of inputs) ctl.appendChild(input);
  const reset = make("button", "rs", S.ui.resetValue);
  row.appendChild(reset);

  const field = {
    name: name,
    row: row,
    first: inputs[0],
    value: () => read().toLowerCase() === initial.toLowerCase() ? initial : read(),
    // Changed means different from what the element opened with; typed back to it is
    // no change at all.
    changed: () => field.value() !== initial,
    invalid: () => {
      if (!field.changed()) return false;
      const value = field.value();
      if (kind !== "quad") return !applicable(name, value);
      const parts = value.split(" ");
      return parts.length !== 4 || parts.some((part, i) => !applicable(name + "-" + SIDES[i], part));
    },
    // A disabled control loses the focus, so the boxes go read-only and the list and the
    // picker turn their presses away instead: the focus stays put through a send.
    freeze: (on) => {
      frozen = on;
      for (const input of inputs) if (input.tagName === "INPUT") input.readOnly = on;
      reset.disabled = on;
    },
    paint: () => {
      reset.style.visibility = field.changed() ? "" : "hidden";
      row.classList.toggle("bad", field.invalid());
    },
  };
  for (const control of [...inputs, swatch]) {
    if (!control || control.tagName === "INPUT" && control.type === "text") continue;
    for (const type of ["mousedown", "click", "keydown"]) {
      control.addEventListener(type, (event) => {
        if (frozen && !(event instanceof KeyboardEvent && event.key === "Tab")) event.preventDefault();
      });
    }
  }
  const changed = () => {
    // The picker follows a code typed into the box, so the two never show different colours.
    if (swatch && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(inputs[0].value.trim())) {
      swatch.value = inputs[0].value.trim().slice(0, 7).toLowerCase();
      // A fully transparent code shows as the checkerboard, anything else as itself.
      swatch.classList.toggle("none", /^#[0-9a-f]{6}00$/i.test(inputs[0].value.trim()));
    }
    onChange();
  };
  for (const input of inputs) {
    input.addEventListener("input", changed);
    input.addEventListener("change", changed);
  }
  reset.addEventListener("click", () => {
    if (blocked()) return;
    if (kind === "quad") initial.split(" ").forEach((part, i) => (inputs[i].value = part));
    else if (kind === "list") {
      inputs[0].value = initial;
      inputs[1].style.display = "none";
    } else inputs[0].value = initial;
    changed();
  });
  return field;
}

/** One entry of a list field. */
function option(value, label) {
  const el = D.createElement("option");
  el.value = value;
  el.textContent = label;
  return el;
}

/** The longhands a property stands for, as the browser itself splits it: border-radius
 * is four corners whose names do not start with its own. */
function longhands(name) {
  const probe = D.createElement("div").style;
  probe.setProperty(name, "initial");
  const names = Array.from(probe);
  return names.length ? names : [name];
}

/**
 * The Style tab of one element: its fields, the try-on on the page and what goes to
 * the agent. Only the properties the try-on set are put back, from the element's own
 * declarations at the window's opening: whatever else the page's script writes into
 * the style attribute meanwhile stays.
 */
function styleEdit(el, onChange) {
  const hadStyle = el.hasAttribute("style");
  // The element's own inline declarations, longhands included, so a tried shorthand
  // such as padding gives back the one side the page had set.
  const own = Array.from(el.style, (name) => [name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]);
  const tried = new Set();
  const putBack = (name) => {
    const family = longhands(name);
    el.style.removeProperty(name);
    for (const [prop, value, priority] of own) {
      if (family.includes(prop)) el.style.setProperty(prop, value, priority);
    }
  };
  const computed = W.getComputedStyle(el);
  const panel = make("div", "stp");
  const fields = [];
  // Once the window is gone nothing is tried on again: taking a focused box out of the
  // page fires its change event after drop() has already put the element back.
  let dropped = false;
  const apply = () => {
    if (dropped) return;
    for (const field of fields) {
      if (field.changed() && !field.invalid()) {
        el.style.setProperty(field.name, field.value(), "important");
        tried.add(field.name);
      } else if (tried.delete(field.name)) {
        putBack(field.name);
      }
    }
    if (!hadStyle && el.getAttribute("style") === "") el.removeAttribute("style");
  };
  const changed = () => {
    apply();
    for (const field of fields) field.paint();
    onChange();
  };
  for (const name of STYLE_NAMES) {
    const field = styleField(name, currentValue(computed, name), changed);
    fields.push(field);
    panel.appendChild(field.row);
  }
  for (const field of fields) field.paint();
  return {
    panel: panel,
    focus: () => fields[0].first.focus(),
    dirty: () => fields.some((field) => field.changed() && !field.invalid()),
    invalid: () => fields.some((field) => field.invalid()),
    // Only the changed properties, with their new values.
    payload: () =>
      fields.filter((field) => field.changed()).map((field) => ({ name: field.name, value: field.value() })),
    freeze: (on) => {
      for (const field of fields) field.freeze(on);
    },
    drop: () => {
      dropped = true;
      for (const name of tried) putBack(name);
      tried.clear();
      if (!hadStyle && el.getAttribute("style") === "") el.removeAttribute("style");
    },
  };
}
