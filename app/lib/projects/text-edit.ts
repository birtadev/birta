// Pure text operations behind the online-MCP file edits: windowed
// reads and fragment/line-range replacements. No I/O — the storage layer reads
// and writes the bytes; this module only transforms strings, so every branch is
// unit-testable without a bucket.

// A single read response never exceeds this many bytes, so a client cannot pull
// a whole large file at once (the failure this feature exists to prevent). The
// client controls the window with its requested line count; this only caps the
// response, returning as many whole lines as fit — but always at least one, so
// the client can always advance past a single very long line. An in-code tuning
// constant like HISTORY_WINDOW / MAX_DESCRIPTION_CHARS, not an env value.
export const MAX_READ_RESPONSE_BYTES = 64 * 1024;

/** A windowed slice of a file's lines, plus the totals the client needs to page on. */
export interface LineWindow {
  // The window's text (the returned lines joined by "\n"), never trailing-padded.
  text: string;
  // 1-based number of the first returned line.
  from: number;
  // How many lines were actually returned (may be fewer than requested).
  returned: number;
  // Total number of lines in the file, so the client knows when it has read all.
  totalLines: number;
}

/** Byte length of a string as UTF-8, so the cap matches the transported size. */
function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Split a file into lines the way a line-addressed editor does: a trailing
 * newline does not create a spurious empty final line, and an empty file is a
 * single empty line (so "read from line 1" always has something to return).
 */
export function splitLines(text: string): string[] {
  if (text === "") return [""];
  const lines = text.split("\n");
  // A file ending in "\n" splits to a trailing "" — drop it so the count matches
  // what an editor shows.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length === 0 ? [""] : lines;
}

/**
 * Read `count` lines starting at 1-based `from`, capped at MAX_READ_RESPONSE_BYTES.
 * Returns fewer lines when the file ends sooner or the cap is hit, but always at least the
 * first requested line so a client never stalls.
 */
export function windowLines(text: string, from: number, count: number): LineWindow {
  const lines = splitLines(text);
  const totalLines = lines.length;
  // Clamp the start into range; a start past the end yields an empty window at
  // the end (returned 0), which tells the client it has read everything.
  const start = Math.max(1, from);
  if (start > totalLines) {
    return { text: "", from: start, returned: 0, totalLines };
  }
  const wanted = Math.max(1, count);
  const end = Math.min(totalLines, start - 1 + wanted);

  const picked: string[] = [];
  let bytes = 0;
  for (let i = start - 1; i < end; i++) {
    const line = lines[i];
    // Account for the "\n" joiner between lines already taken.
    const added = byteLength(line) + (picked.length > 0 ? 1 : 0);
    // Always take the first line even if it alone exceeds the cap, so a single
    // huge line can still be read (as its own over-cap window) rather than stall.
    if (picked.length > 0 && bytes + added > MAX_READ_RESPONSE_BYTES) break;
    picked.push(line);
    bytes += added;
  }
  return { text: picked.join("\n"), from: start, returned: picked.length, totalLines };
}

/**
 * Render a window's lines with a 1-based number gutter (tab-separated), so a
 * client can feed those numbers straight into replace_lines without counting by
 * hand — the off-by-one that makes line-addressed edits risky. Only
 * meaningful for a non-empty window (returned > 0).
 */
export function numberWindow(window: LineWindow): string {
  return window.text
    .split("\n")
    .map((line, i) => `${window.from + i}\t${line}`)
    .join("\n");
}

/**
 * Outcome of a fragment replacement; the reason lets the tool word a clear
 * message. An ambiguous match carries the occurrence count and the distinct
 * 1-based lines it appears on, so the client can disambiguate without re-reading
 * the whole file (the server already scanned it here).
 */
/** One replaced stretch of the old text: [start, end) became `text` — what moves review pins along. */
export interface TextHunk {
  start: number;
  end: number;
  text: string;
}

export type FragmentResult =
  | { ok: true; text: string; hunks: TextHunk[] }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "ambiguous"; occurrences: number; lines: number[] };

/** Non-overlapping start offsets of every occurrence of `needle`, ascending. */
function allStartOffsets(text: string, needle: string): number[] {
  // An empty needle matches at every position; guard it so the caller can't spin
  // forever (indexOf("") never advances) — callers treat "" as no match anyway.
  if (needle === "") return [];
  const offsets: number[] = [];
  let idx = text.indexOf(needle);
  while (idx !== -1) {
    offsets.push(idx);
    idx = text.indexOf(needle, idx + needle.length);
  }
  return offsets;
}

/** Map ascending offsets to the distinct 1-based lines they fall on, in order. */
function distinctLinesOf(text: string, offsets: number[]): number[] {
  const lines: number[] = [];
  let cursor = 0;
  let line = 1;
  for (const off of offsets) {
    // Offsets ascend, so advance the newline counter forward to each one.
    for (; cursor < off; cursor++) if (text[cursor] === "\n") line++;
    if (lines[lines.length - 1] !== line) lines.push(line);
  }
  return lines;
}

/**
 * Replace exactly one occurrence of `oldText` with `newText`. Refuses
 * when the fragment is absent or appears more than once, so an edit never lands
 * in the wrong place — the client adds context or targets a line by number.
 */
export function replaceFragment(
  text: string,
  oldText: string,
  newText: string,
): FragmentResult {
  // An empty fragment "matches" everywhere and means nothing to replace; treat it
  // as not-found so the tool asks for a real fragment.
  if (oldText === "") return { ok: false, reason: "not-found" };
  const first = text.indexOf(oldText);
  if (first === -1) return { ok: false, reason: "not-found" };
  if (text.indexOf(oldText, first + oldText.length) === -1) {
    const end = first + oldText.length;
    return {
      ok: true,
      text: text.slice(0, first) + newText + text.slice(end),
      hunks: [{ start: first, end, text: newText }],
    };
  }
  // Ambiguous: name where the duplicates are so the client can fix it in one step.
  const offsets = allStartOffsets(text, oldText);
  return { ok: false, reason: "ambiguous", occurrences: offsets.length, lines: distinctLinesOf(text, offsets) };
}

/** Outcome of a replace-all: the new text and how many occurrences were replaced. */
export type ReplaceAllResult =
  | { ok: true; text: string; count: number; hunks: TextHunk[] }
  | { ok: false; reason: "not-found" };

/**
 * Replace every occurrence of `oldText` with `newText`. The opt-in
 * counterpart to replaceFragment for the legitimate "rename everywhere" edit;
 * still refuses an absent fragment so a typo doesn't silently no-op.
 */
export function replaceAllFragments(
  text: string,
  oldText: string,
  newText: string,
): ReplaceAllResult {
  const offsets = allStartOffsets(text, oldText);
  if (offsets.length === 0) return { ok: false, reason: "not-found" };
  // split/join replaces exactly the non-overlapping occurrences just counted.
  return {
    ok: true,
    text: text.split(oldText).join(newText),
    count: offsets.length,
    hunks: offsets.map((start) => ({ start, end: start + oldText.length, text: newText })),
  };
}

/** Outcome of a line-range replacement; out-of-range means the range left the file. */
export type LineRangeResult = { ok: true; text: string } | { ok: false; reason: "out-of-range" };

/**
 * Replace `count` lines starting at 1-based `from` with `replacement`.
 * The replacement may be any number of lines (including zero, which deletes the
 * range). Refuses a range that starts past the end of the file — except the line
 * just after it, which appends: assembling a large file from parts
 * otherwise has to resend the whole last line to add anything after it.
 */
export function replaceLineRange(
  text: string,
  from: number,
  count: number,
  replacement: string,
): LineRangeResult {
  const lines = splitLines(text);
  if (from < 1 || from > lines.length + 1) return { ok: false, reason: "out-of-range" };
  const wanted = Math.max(0, count);
  const before = lines.slice(0, from - 1);
  const after = lines.slice(from - 1 + wanted);
  const middle = replacement === "" ? [] : splitLines(replacement);
  return { ok: true, text: [...before, ...middle, ...after].join("\n") };
}
