// Blocks of a document page as a remark addresses them.
//
// On a document page the review widget names a block by its place in the document
// alone: a chain of tags with their position among same-tag siblings, counted from
// the element that holds the document — never by an id, since a heading's id is its
// text and a corrected heading has to keep its thread. That form is what lets the
// server find the same block again in the stored source: the page is drawn from the
// same tree, so the chain resolves against it without a browser.

import type { Element, Root } from "hast";

import { BLOCK_ATTRIBUTE, DOC_ATTRIBUTE, type DocumentTree } from "./render";

/** How every block address on a document page starts. */
export const DOC_SELECTOR_ROOT = `[${DOC_ATTRIBUTE}]`;

const STEP = /^([a-z][a-z0-9]*):nth-of-type\(([1-9][0-9]*)\)$/;

/** The element a document block address points at in this tree, or null. */
export function blockAt(tree: DocumentTree, selector: string): Element | null {
  const parts = selector.split(" > ").map((part) => part.trim());
  if (parts.shift() !== DOC_SELECTOR_ROOT || parts.length === 0) return null;
  let parent: Root | Element = tree.body;
  let found: Element | null = null;
  for (const part of parts) {
    const step = STEP.exec(part);
    if (step === null) return null;
    const [, tag, nth] = step;
    const children: Array<Root["children"][number]> = parent.children;
    const twins = children.filter(
      (child): child is Element => child.type === "element" && child.tagName === tag,
    );
    found = twins[Number(nth) - 1] ?? null;
    if (found === null) return null;
    parent = found;
  }
  return found !== null && BLOCK_ATTRIBUTE in found.properties ? found : null;
}

/** The block's text exactly as written in the stored source, or null when it has no place. */
export function blockSource(tree: DocumentTree, selector: string): string | null {
  const block = blockAt(tree, selector);
  const start = block?.position?.start.offset;
  const end = block?.position?.end.offset;
  if (start === undefined || end === undefined) return null;
  return tree.source.slice(start, end);
}

/** One block of a document: its address, its tag and its text in the stored source. */
export interface DocumentBlock {
  selector: string;
  tag: string;
  source: string;
}

/** Every block of a document in document order, each under the address the widget would give it. */
export function documentBlocks(tree: DocumentTree): DocumentBlock[] {
  const out: DocumentBlock[] = [];
  const walk = (parent: Root | Element, path: string): void => {
    const seen = new Map<string, number>();
    for (const child of parent.children) {
      if (child.type !== "element") continue;
      const nth = (seen.get(child.tagName) ?? 0) + 1;
      seen.set(child.tagName, nth);
      const selector = `${path} > ${child.tagName}:nth-of-type(${nth})`;
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (BLOCK_ATTRIBUTE in child.properties && start !== undefined && end !== undefined) {
        out.push({ selector, tag: child.tagName, source: tree.source.slice(start, end) });
      }
      walk(child, selector);
    }
  };
  walk(tree.body, DOC_SELECTOR_ROOT);
  return out;
}
