// The address a version is served on: the version's own unguessable
// identifier as the left-most label of a hostname on the base domain — no project
// address, no number, no double hyphen. It never changes: not on a rollback, not on a
// publish, not when a draft becomes a version.
//
// The readable form that came before it (`<project>-v<number>--<tail>`) is no
// longer served; a label shaped like it answers "nothing here", and
// isLegacyVersionLabel is what recognises one by the tail codec below.
//
// Kept pure — no env, no I/O — like lib/projects/name.ts next to it, so both halves
// (building an address, recognising one) are trivially testable and cannot drift.

// Crockford base32, lowercase: the digit alphabet without i, l, o and u, so a label
// survives being read out loud and typed back. 128 bits of token need 26 symbols at
// five bits each (130 bits, the top two of which are always zero).
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** How many symbols one token encodes to. Fixed: shortening it would cost entropy. */
export const VERSION_TAIL_LENGTH = 26;

// The tail as it may appear in a label. The alphabet is matched exactly — the
// traditional Crockford leniency (i and l read as 1, o as 0) is deliberately NOT
// applied: one version must live at one address, or every spelling would mint its
// own address.
const TAIL_RE = /^[0-9a-hjkmnp-tv-z]{26}$/;

// A version token as it is stored: what randomUUID() writes into publication.token.
const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** True for a value shaped like a stored version token — the one thing an address is built from. */
export function isVersionToken(value: string): boolean {
  return TOKEN_RE.test(value);
}

// Built with the constructor rather than written as 5n: the app compiles to a target
// older than BigInt literals, and the arithmetic below is the same either way.
const ZERO = BigInt(0);
const SYMBOL_BITS = BigInt(5);
const SYMBOL_MASK = BigInt(31);
const TOKEN_BITS = BigInt(128);

/**
 * Encode a version token as the address tail.
 *
 * Throws on anything that is not a stored token: a version row without one is a
 * broken invariant (the column is written in exactly one place, with randomUUID),
 * and an address built from a half-value would open onto nothing while looking fine.
 */
export function encodeVersionTail(token: string): string {
  if (!isVersionToken(token)) throw new Error("Version token is not a uuid");
  let value = BigInt(`0x${token.replace(/-/g, "")}`);
  const out = new Array<string>(VERSION_TAIL_LENGTH);
  // Filled back to front: the least significant five bits are the last symbol.
  for (let i = VERSION_TAIL_LENGTH - 1; i >= 0; i--) {
    out[i] = ALPHABET.charAt(Number(value & SYMBOL_MASK));
    value >>= SYMBOL_BITS;
  }
  return out.join("");
}

/**
 * Read a tail back into the token it was made from, or null when it is not one.
 *
 * Null covers three things at once — wrong length, a symbol outside the alphabet,
 * and a value that does not fit in 128 bits (the top two bits of the first symbol
 * must be zero). The last is what keeps the mapping one-to-one: without it, several
 * tails would decode to the same token and one version would have several addresses.
 */
export function decodeVersionTail(tail: string): string | null {
  if (!TAIL_RE.test(tail)) return null;
  let value = ZERO;
  for (const symbol of tail) {
    value = (value << SYMBOL_BITS) | BigInt(ALPHABET.indexOf(symbol));
  }
  if (value >> TOKEN_BITS) return null;
  const hex = value.toString(16).padStart(32, "0");
  return (
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
    `${hex.slice(16, 20)}-${hex.slice(20)}`
  );
}

/** The left-most label of a version's address: its token, as stored. */
export function versionAddressLabel(token: string): string {
  if (!isVersionToken(token)) throw new Error("Version token is not a uuid");
  return token;
}

/** The full hostname a version is served on. */
export function buildVersionAddress(token: string, baseDomain: string): string {
  return `${versionAddressLabel(token)}.${baseDomain}`;
}

/**
 * The token a label names, or null when it is not shaped like a version address at
 * all. Folded first: a hostname is case-insensitive, and the token is stored lower.
 */
export function parseVersionAddress(label: string): { token: string } | null {
  const folded = label.toLowerCase();
  return isVersionToken(folded) ? { token: folded } : null;
}

/** True for a string shaped like a version address; keeps crafted labels out of URLs. */
export function isVersionAddress(value: string): boolean {
  return parseVersionAddress(value) !== null;
}

/**
 * A label of the readable form versions used to have (`…--<tail>`), which the
 * edge still routes to the version handler so it can answer "nothing here" rather
 * than be read as a project address.
 */
export function isLegacyVersionLabel(label: string): boolean {
  return label.includes("--");
}
