// A block of Mermaid source as a diagram.
//
// The server cannot draw the picture — that takes a browser — so the page carries the
// diagram's place: the source, hidden while the visitor's browser draws it, a label to
// show above it if drawing fails, and the button that opens the diagram window. The
// script of the page draws it (page-script.js); the page's style shows the source on
// its own once drawing has taken too long, so a visitor without scripts still reads it.

import type { Element, ElementContent } from "hast";
import type { Code } from "mdast";
import { defaultHandlers, type Handler } from "mdast-util-to-hast";

import { icon } from "./icons";
import { BLOCK_ATTRIBUTE } from "./marks";

// The themes a diagram is drawn in and its label, the same in every interface language.
const DIAGRAM_LANGUAGE = /^mermaid$/i;
export const MAX_DIAGRAM_CHARS = 50_000;
export const EXPAND_LABEL = "Expand";
export const FAILED_LABEL = "This diagram could not be drawn.";

/** The attribute a diagram's place carries, which the page's script draws into. */
export const DIAGRAM_ATTRIBUTE = "data-birta-diagram";

/** The diagram's own source in the file: the fenced lines without the fence lines themselves. */
function innerPosition(node: Code, source: string): Element["position"] {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return undefined;
  const firstLineEnd = source.indexOf("\n", start);
  if (firstLineEnd < 0 || firstLineEnd >= end) return undefined;
  const from = firstLineEnd + 1;
  // The closing fence, when the block has one, is the last line of the block — behind
  // the indent and quote marks of whatever list or quote the block sits in.
  const lastLineStart = source.lastIndexOf("\n", end - 1) + 1;
  const closed = lastLineStart > from && /^[ \t>]*(`{3,}|~{3,})[ \t]*$/.test(source.slice(lastLineStart, end));
  let to = closed ? lastLineStart : end;
  while (to > from && (source[to - 1] === "\n" || source[to - 1] === "\r")) to -= 1;
  return { start: { line: 1, column: 1, offset: from }, end: { line: 1, column: 1, offset: to } };
}

/** One element with plain properties. */
function h(tagName: string, properties: Element["properties"], children: ElementContent[] = []): Element {
  return { type: "element", tagName, properties, children };
}

/**
 * A code handler that turns a Mermaid block into a diagram's place and leaves every
 * other block to the usual code handler. `source` is the text positions point into.
 */
export function diagramHandler(source: string): Handler {
  return (state, node: Code) => {
    if (node.lang === null || node.lang === undefined || !DIAGRAM_LANGUAGE.test(node.lang)) {
      return defaultHandlers.code(state, node);
    }
    // An empty diagram shows nothing at all.
    if (node.value.trim() === "") return undefined;
    const tooLong = node.value.length > MAX_DIAGRAM_CHARS;
    const expand = h("button", { type: "button", dataBirtaControl: "expand", hidden: true }, [
      icon("expand", "dg-icon"),
      { type: "text", value: EXPAND_LABEL },
    ]);
    const figure = h(
      "figure",
      { [BLOCK_ATTRIBUTE]: "", [DIAGRAM_ATTRIBUTE]: tooLong ? "failed" : "" },
      [
        expand,
        h("div", { className: ["dg-canvas"] }),
        // One wrapper, so the style can keep the label and the source out of sight
        // while drawing and show them together when it fails or takes too long.
        h("div", { className: ["dg-fallback"] }, [
          h("p", { className: ["dg-failed"] }, [{ type: "text", value: FAILED_LABEL }]),
          h("pre", { className: ["dg-source"] }, [h("code", {}, [{ type: "text", value: node.value }])]),
        ]),
      ],
    );
    figure.position = innerPosition(node, source);
    return figure;
  };
}
