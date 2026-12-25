// Small line icons drawn into a document page: the value kinds of the
// property table and the controls of a diagram. Paths are Lucide's, written out here
// because a page of ours loads nothing it does not carry.

import type { Element, ElementContent } from "hast";

type Shape = [tag: string, attributes: Record<string, string>];

const SHAPES = {
  check: [["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }], ["path", { d: "m9 12 2 2 4-4" }]],
  hash: [["path", { d: "M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" }]],
  calendar: [["path", { d: "M8 2v4M16 2v4M3 10h18" }], ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2" }]],
  clip: [["path", { d: "m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" }]],
  text: [["path", { d: "M21 5H3M15 12H3M17 19H3" }]],
  tag: [
    ["path", { d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" }],
    ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor" }],
  ],
  tree: [["path", { d: "M8 5h13M13 12h8M13 19h8M3 10a2 2 0 0 0 2 2h3M3 5v12a2 2 0 0 0 2 2h3" }]],
  chevron: [["path", { d: "m6 9 6 6 6-6" }]],
  expand: [["path", { d: "M15 3h6v6M21 3l-7 7M3 21l7-7M9 21H3v-6" }]],
  minus: [["path", { d: "M5 12h14" }]],
  plus: [["path", { d: "M5 12h14M12 5v14" }]],
  close: [["path", { d: "M18 6 6 18M6 6l12 12" }]],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof SHAPES;

/** One icon as an element, hidden from assistive technology: the text beside it says what it is. */
export function icon(name: IconName, className: string): Element {
  const children: ElementContent[] = SHAPES[name].map(([tag, attributes]) => ({
    type: "element",
    tagName: tag,
    properties: { ...attributes },
    children: [],
  }));
  return {
    type: "element",
    tagName: "svg",
    properties: {
      className: [className],
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "2",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      ariaHidden: "true",
    },
    children,
  };
}
