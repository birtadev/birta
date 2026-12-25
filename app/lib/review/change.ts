// The element change a remark may carry: the new text of the element and
// the new values of the style properties the reviewer changed. Only what to change —
// never how the element looked, which the agent reads off the version itself.
//
// The property names are fixed and the same in every language: they are what the
// agent receives, so they are the CSS names themselves rather than the words the
// widget shows. Those words live here too, beside the names they translate, because
// two surfaces need them — the widget and the summary email.

import { msg } from "@lingui/core/macro";
import type { I18n, MessageDescriptor } from "@lingui/core";

import type { ReviewRefusal } from "./refusals";

/** The style properties the Style tab offers, in the order it lists them. */
export const STYLE_NAMES = [
  "color",
  "background-color",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "padding",
  "margin",
  "border-radius",
] as const;

export type StyleName = (typeof STYLE_NAMES)[number];

export interface StyleValue {
  name: StyleName;
  value: string;
}

export interface ElementChange {
  text?: string;
  style?: StyleValue[];
}

/** How the reviewer sees each property named. */
export const STYLE_LABELS: Record<StyleName, MessageDescriptor> = {
  color: msg`Text color`,
  "background-color": msg`Background`,
  "font-size": msg`Font size`,
  "font-weight": msg`Weight`,
  "line-height": msg`Line height`,
  "text-align": msg`Align`,
  padding: msg`Padding`,
  margin: msg`Margin`,
  "border-radius": msg`Corner radius`,
};

/**
 * The values the two list fields offer. The value is what travels and what the
 * agent gets, the same in every language; the label is what a person reads.
 */
export const STYLE_PRESETS: Partial<Record<StyleName, { value: string; label: MessageDescriptor }[]>> = {
  "font-weight": [
    { value: "400", label: msg`Regular` },
    { value: "600", label: msg`Semibold` },
    { value: "700", label: msg`Bold` },
  ],
  "text-align": [
    { value: "left", label: msg`Left` },
    { value: "center", label: msg`Center` },
    { value: "right", label: msg`Right` },
    { value: "justify", label: msg`Justify` },
  ],
};

// A value is something a person typed into one field: a colour code, a size, or four
// of them. Anything longer is not a value the widget could have produced.
const MAX_VALUE_LENGTH = 200;

// What a value of these nine properties is made of: keywords, numbers with units, colour
// codes and functions such as calc(), rgb() or var() — a closed ASCII alphabet. Quotes,
// colons, semicolons, braces, backslashes and every non-ASCII character (U+2028 among
// them) are not part of any of them, so a value cannot forge structure in what the
// agent reads — a line break, a "style: x = y" entry, a quoted instruction.
const STYLE_VALUE = /^[A-Za-z0-9#.,%()/*+\- ]+$/;

// The bare words in a value are keywords: four sides of "auto", or "in srgb, red,
// white" inside color-mix(). More than that is a sentence, not a value. A function's
// name and a number's unit ("1rem") are not counted.
const MAX_VALUE_WORDS = 4;

/** Whether a value reads as CSS rather than as words addressed to the agent. */
function isStyleValue(value: string): boolean {
  if (!STYLE_VALUE.test(value)) return false;
  const words = value.match(/(?<![A-Za-z0-9-])[A-Za-z][A-Za-z0-9-]*(?![A-Za-z0-9(-])/g) ?? [];
  return words.length <= MAX_VALUE_WORDS;
}

/** Narrows a name a request sent to one the Style tab offers. */
function isStyleName(name: string): name is StyleName {
  return (STYLE_NAMES as readonly string[]).includes(name);
}

/** The same guard api-shapes.ts keeps privately; this module must not reach into it. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read the change a request carries. Absent or empty reads as no change at all (null);
 * a change that is not one the widget could have sent is a bad request; a new text over
 * the message ceiling has its own refusal, because the reviewer can act on it.
 */
export function parseChange(raw: unknown, maxLength: number): ElementChange | null | ReviewRefusal {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) return "bad_request";
  const change: ElementChange = {};
  if (Object.hasOwn(raw, "text") && raw.text !== undefined && raw.text !== null) {
    if (typeof raw.text !== "string") return "bad_request";
    const text = raw.text.replaceAll("\u0000", "").trim();
    if (Array.from(text).length > maxLength) return "text_too_long";
    if (text !== "") change.text = text;
  }
  if (Object.hasOwn(raw, "style") && raw.style !== undefined && raw.style !== null) {
    if (!Array.isArray(raw.style)) return "bad_request";
    const seen = new Set<string>();
    const style: StyleValue[] = [];
    for (const entry of raw.style) {
      if (!isRecord(entry) || typeof entry.name !== "string" || typeof entry.value !== "string") {
        return "bad_request";
      }
      const name = entry.name;
      const value = entry.value.trim();
      if (!isStyleName(name) || seen.has(name)) return "bad_request";
      if (value === "" || value.length > MAX_VALUE_LENGTH) return "bad_request";
      if (!isStyleValue(value)) return "bad_request";
      seen.add(name);
      style.push({ name, value });
    }
    if (style.length > 0) change.style = style;
  }
  return change.text === undefined && change.style === undefined ? null : change;
}

/**
 * The line that stands in for a remark with no text of its own: the new text,
 * or — when the text was left alone — the names of the changed properties.
 */
export function changeLine(i18n: I18n, change: ElementChange): string {
  if (change.text !== undefined) return i18n._(msg`New text: ${change.text}`);
  const names = (change.style ?? []).map((entry) => i18n._(STYLE_LABELS[entry.name])).join(", ");
  return i18n._(msg`New style: ${names}`);
}
