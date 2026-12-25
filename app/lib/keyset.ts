// The transport form of a keyset cursor, shared by every paged list that walks a
// timestamp plus a tie-break key — the leads list and the overview feed. One codec,
// because both hand the value to a client and take it back from an address bar, where
// anything can arrive.

// Timestamp bounds the ::timestamptz cast accepts: JS parses dates (year 0, expanded
// years) that Postgres would raise on rather than paginate. A pre-1970 cursor is
// never legitimate; the ceiling is 9999-12-31.
const MAX_CURSOR_MS = 253402300799999;

/** Encode "<ISO timestamp>~<tie-break key>"; the key may not contain the separator. */
export function encodeKeyset(at: Date, key: string): string {
  return `${at.toISOString()}~${key}`;
}

/**
 * Split a transport cursor into its timestamp and its remaining parts, or null for
 * anything a query must not see. Garbage decodes to null so a tampered address serves
 * the first page instead of erroring.
 */
export function decodeKeyset(value: string | null, parts: number): [Date, ...string[]] | null {
  if (value === null) return null;
  const split = value.split("~");
  if (split.length !== parts + 1) return null;
  const [rawAt, ...rest] = split;
  if (rawAt === undefined || rest.some((part) => part === "")) return null;
  const at = new Date(rawAt);
  const ms = at.getTime();
  if (Number.isNaN(ms) || ms <= 0 || ms > MAX_CURSOR_MS) return null;
  return [at, ...rest];
}
