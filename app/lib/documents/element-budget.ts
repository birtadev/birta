// A ceiling on how many elements the HTML parser may create for one document.
//
// Raw HTML can make the parser multiply: every formatting element left open (<b>, <a>…)
// is created again in each block that follows, so a few kilobytes become hundreds of
// megabytes. What counts as "left open" is decided by the parser's own rules — quoting,
// comments, elements that hide their content — and a count made from the text beside it
// would have to repeat all of them to be trusted. So the count is taken where the
// elements are made: the parser's own element factory is wrapped once, and a document
// that asks for more than its budget is stopped there.
//
// The parser is constructed inside hast-util-raw, which offers no hook for this; the
// factory it uses is the shared `defaultTreeAdapter` of parse5, wrapped below. Parsing
// is synchronous, so one budget at a time is all there ever is.

import { defaultTreeAdapter } from "parse5";

/** Thrown when a document asks the parser for more elements than it was given. */
export class TooManyElements extends Error {}

const create = defaultTreeAdapter.createElement;
let left = Number.POSITIVE_INFINITY;
// An element is re-created with its attributes, so a long one costs as many elements;
// the short ones every element carries cost nothing.
const ATTRIBUTE_CHARS_PER_ELEMENT = 64;

defaultTreeAdapter.createElement = (...given: Parameters<typeof create>): ReturnType<typeof create> => {
  let written = 0;
  for (const attribute of given[2]) written += attribute.name.length + attribute.value.length;
  left -= 1 + Math.floor(written / ATTRIBUTE_CHARS_PER_ELEMENT);
  if (left < 0) throw new TooManyElements("the document asks for more elements than it may have");
  return create(...given);
};

/**
 * Run a parse that may create at most `budget` elements; past that it throws TooManyElements.
 * Not for nesting: the inner call would end the outer one's budget.
 */
export function withElementBudget<T>(budget: number, parse: () => T): T {
  left = budget;
  try {
    return parse();
  } finally {
    left = Number.POSITIVE_INFINITY;
  }
}
