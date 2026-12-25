/**
 * Putting something of ours at the end of somebody else's page — the review widget on
 * a version and the "made with Birta" mark on a live site.
 *
 * Bytes in, bytes out. Decoding would assume UTF-8, and a page stored as
 * windows-1251 or latin-1 would come back with every byte the decoder did not
 * recognise replaced — inside its own script literals as much as in its prose. The
 * splice needs nothing but the position of an ASCII tag, so the page's own encoding
 * is never anyone's business here.
 *
 * Known limit: a page that sets a strict nonce- or hash-based Content-Security-Policy
 * of its own refuses what is spliced in, and it silently does not appear — the policy
 * is the site's, written before we had anything to inject, and we do not rewrite it.
 */

// The closing body tag, as bytes. `</body>` is ASCII in every encoding a web page is
// served in, so the search never has to know which one this page uses.
const CLOSING_BODY = [0x3c, 0x2f, 0x62, 0x6f, 0x64, 0x79];
const GREATER_THAN = 0x3e;
// Space, tab, CR, LF — what may sit between "</body" and ">".
const SPACE = new Set([0x20, 0x09, 0x0d, 0x0a]);

// The ASCII letters, as lowercase byte values — the only bytes the case fold applies
// to. Folding everything would make 0x1C match "<" and 0x0F match "/", so a control
// sequence in the middle of a page could pass for a closing tag.
const LOWER_A = 0x61;
const LOWER_Z = 0x7a;

/**
 * Above this a page is streamed as it is, with nothing injected. Injection needs the
 * document in memory, and the publish limits allow a file far larger than any page a
 * person reads — this is the line between "a page" and "a file that happens to end
 * in .html".
 */
export const MAX_INJECTED_BYTES = 2 * 1024 * 1024;

/** Whether the ASCII pattern sits at this offset, ignoring case on letters only. */
function matchesAt(bytes: Uint8Array, at: number, pattern: number[]): boolean {
  for (let i = 0; i < pattern.length; i++) {
    const expected = pattern[i] ?? 0;
    const actual = bytes[at + i] ?? 0;
    if (actual === expected) continue;
    // ASCII letters differ only in bit 5.
    const foldable = expected >= LOWER_A && expected <= LOWER_Z;
    if (!foldable || (actual | 0x20) !== expected) return false;
  }
  return true;
}

/**
 * Offset of the LAST closing body tag, or -1 — a page may quote one before closing.
 * Scanned from the end, where it sits in every real document, so an ordinary page
 * costs a handful of comparisons rather than one per byte.
 */
export function lastClosingBody(bytes: Uint8Array): number {
  for (let at = bytes.length - CLOSING_BODY.length - 1; at >= 0; at--) {
    if (!matchesAt(bytes, at, CLOSING_BODY)) continue;
    let end = at + CLOSING_BODY.length;
    while (end < bytes.length && SPACE.has(bytes[end] ?? 0)) end++;
    if (bytes[end] === GREATER_THAN) return at;
  }
  return -1;
}

/**
 * Splice markup in just before the page's closing body tag — out of the way of the
 * site's own rendering, and after everything it lays out. A document without a
 * closing tag still gets it, at the end.
 */
export function injectBeforeBody(page: Uint8Array, markup: string): Uint8Array<ArrayBuffer> {
  const tag = new TextEncoder().encode(markup);
  const at = lastClosingBody(page);
  const cut = at < 0 ? page.length : at;
  const out = new Uint8Array(page.length + tag.length);
  out.set(page.subarray(0, cut), 0);
  out.set(tag, cut);
  out.set(page.subarray(cut), cut + tag.length);
  return out;
}

// The opening head tag's name, as bytes.
const OPENING_HEAD = [0x3c, 0x68, 0x65, 0x61, 0x64];

/** Offset just past the first opening head tag, or -1 when the page has none. */
function afterOpeningHead(bytes: Uint8Array): number {
  for (let at = 0; at + OPENING_HEAD.length < bytes.length; at++) {
    if (!matchesAt(bytes, at, OPENING_HEAD)) continue;
    const next = bytes[at + OPENING_HEAD.length] ?? 0;
    // "<header" is not the head.
    if (next !== GREATER_THAN && !SPACE.has(next)) continue;
    const close = bytes.indexOf(GREATER_THAN, at + OPENING_HEAD.length);
    return close < 0 ? -1 : close + 1;
  }
  return -1;
}

/**
 * Splice markup in at the start of the page's head, ahead of the page's own scripts —
 * for what has to be in place before they run. A page with no head tag gets
 * it before its closing body tag instead.
 */
export function injectIntoHead(page: Uint8Array, markup: string): Uint8Array<ArrayBuffer> {
  const at = afterOpeningHead(page);
  if (at < 0) return injectBeforeBody(page, markup);
  const tag = new TextEncoder().encode(markup);
  const out = new Uint8Array(page.length + tag.length);
  out.set(page.subarray(0, at), 0);
  out.set(tag, at);
  out.set(page.subarray(at), at + tag.length);
  return out;
}
