// The anchor of a heading on a document page. An agent that never sees
// the page builds the same anchor from the heading's text, so the rule is this
// list and nothing more: letters lower-cased in any alphabet, digits kept, a hyphen
// or underscore inside the heading kept, whitespace runs turned into one hyphen, any
// other character dropped; a repeat on one page gets "-2", "-3", … in order.

/** The anchor a heading's text gives on its own, before repeats are told apart. */
export function headingAnchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/gu, "-");
}

/**
 * One page's anchors, handed out in heading order. A repeat takes the next free
 * number from 2 — free, because a heading may itself read "Intro 2", and two
 * headings sharing an anchor would leave the second one unreachable.
 */
export function anchorAllocator(): (text: string) => string {
  const taken = new Set<string>();
  // Where each base's search for a free number resumes, so a thousand repeats of one
  // heading cost a thousand steps, not half a million.
  const nextNumber = new Map<string, number>();
  return (text) => {
    const base = headingAnchor(text);
    let anchor = base;
    let n = nextNumber.get(base) ?? 2;
    while (taken.has(anchor)) {
      anchor = `${base}-${n}`;
      n += 1;
    }
    if (anchor !== base) nextNumber.set(base, n);
    taken.add(anchor);
    return anchor;
  };
}
