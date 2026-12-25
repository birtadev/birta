// The marks a document page carries for the review widget,
// shared by the drawing and by the parts that add blocks of their own.

/** The attribute every document block carries, so the review widget can pick it. */
export const BLOCK_ATTRIBUTE = "data-birta-block";
/** The attribute on the element that holds the document, which block addresses start from. */
export const DOC_ATTRIBUTE = "data-birta-doc";

// The blocks a remark can be pinned to, as the tags they render to.
export const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "tr", "pre", "blockquote", "img",
]);
