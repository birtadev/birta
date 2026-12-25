// Whether a document is too tangled to parse.
//
// The markdown parser has inputs whose cost grows with the square of their size, or
// worse: a paragraph packed with emphasis or link-closing delimiters, a document with
// thousands of table cells, containers nested hundreds deep. A small file of such text
// can hold the server for minutes, and the deepest nesting overflows the stack. A drawn
// page is kept (render.ts), so what is left to bound is the one parse per stored text;
// the budgets below keep that under a few tenths of a second. Ordinary writing is
// nowhere near them; a file that is reads as plain paragraphs — still a page.
//
// The count errs one way only: a line is taken as the parser might read it at its most
// expensive. Where this pass cannot be sure a paragraph ended, it assumes it did not.

// Delimiters whose pairing is quadratic within one paragraph — "*", "_", "~" and "]"
// (an opening "[" costs nothing on its own). 1024 of them cost about 0.01 s. Counted
// in quarters: an underscore inside a word (snake_case) costs a sixth of the others,
// and is weighed at a quarter.
const QUARTERS = 4;
const MAX_PARAGRAPH_DELIMITERS = 1024 * QUARTERS;
// The same delimiters inside fenced code, over the whole document. Code is never
// parsed for them, but a fence this pass takes for one may be text to the parser.
const MAX_FENCED_DELIMITERS = 8192 * QUARTERS;
const WORD = /[\p{L}\p{N}]/u;
// Table cell separators in the whole document: the table extension's cost grows with
// the square of all the cells (about 0.3 s at this many).
const MAX_TABLE_PIPES = 5000;
// How deep containers nest on one line: quote and list markers, and indentation, which
// nests a list inside the one above it.
const MAX_NESTING = 32;

// Raw tags in the whole document: closing the ones left open walks every open block for
// each. How far the parser multiplies them is bounded where it creates elements
// (element-budget.ts), not here.
const ANY_TAG = /<[a-z]/gi;
const MAX_RAW_TAGS = 5000;

/** Whether the text holds more raw tags than the passes before the parser can walk. */
function tooMuchRawHtml(text: string): boolean {
  return text.includes("<") && (text.match(ANY_TAG)?.length ?? 0) > MAX_RAW_TAGS;
}

// A table's delimiter row, quote marks and indentation aside: `|---|:--:|`.
const TABLE_DELIMITER = /^[\s>]*(?:[-*+]\s+|\d{1,9}[.)]\s+)?\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
// Cells of all tables once every row is as wide as its header: a row that names fewer
// cells is filled up to the header's width, so a wide header over thousands of one-cell
// rows is a large table written in a few kilobytes.
const MAX_TABLE_CELLS = 20_000;

/**
 * How many cells the document's tables hold once short rows are filled up. Every line up
 * to the next blank one is taken for a row, as the parser may.
 */
export function filledTableCells(text: string): number {
  let cells = 0;
  let columns = 0;
  for (const line of text.split("\n")) {
    if (line.replace(/[\s>]/g, "") === "") {
      columns = 0;
    } else if (line.includes("|") && TABLE_DELIMITER.test(line)) {
      // The header above it and this row itself.
      columns = line.split("|").filter((cell) => cell.includes("-")).length;
      cells += columns * 2;
    } else {
      cells += columns;
    }
    if (cells > MAX_TABLE_CELLS) return cells;
  }
  return cells;
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const ORDERED = /^\d{1,9}[.)]/;

/** Whether the character at `i` ends a marker: a blank, or the end of the line. */
function endsMarker(line: string, i: number): boolean {
  return i >= line.length || line[i] === " " || line[i] === "\t";
}

/**
 * How deep a line nests: every quote and list marker it opens with (a bullet, or a
 * number with "." or ")"), plus half its leading indentation once it holds a marker.
 */
function nestingOf(line: string): number {
  let markers = 0;
  let indent = 0;
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") {
      if (markers === 0) indent += c === "\t" ? 4 : 1;
      i += 1;
    } else if (c === ">") {
      markers += 1;
      i += 1;
    } else if ((c === "-" || c === "+" || c === "*") && endsMarker(line, i + 1)) {
      markers += 1;
      i += 1;
    } else {
      const number = ORDERED.exec(line.slice(i, i + 11));
      if (number === null || !endsMarker(line, i + number[0].length)) break;
      markers += 1;
      i += number[0].length;
    }
  }
  return markers === 0 ? 0 : markers + Math.floor(indent / 2);
}

/**
 * Whether a line surely opens a new paragraph: an ATX heading, or a bullet item with
 * text, each at most three blanks in (after any quote markers) — those interrupt a
 * paragraph wherever they stand. A deeper line may be a continuation, so it is not.
 */
function opensBlock(line: string): boolean {
  let i = 0;
  for (;;) {
    let blanks = 0;
    while (line[i] === " " && blanks < 4) {
      i += 1;
      blanks += 1;
    }
    if (blanks > 3) return false;
    if (line[i] !== ">") break;
    i += 1;
    if (line[i] === " ") i += 1;
  }
  const rest = line.slice(i);
  if (HEADING.test(rest)) return true;
  const c = rest[0];
  return (c === "-" || c === "+" || c === "*") && rest[1] === " " && rest.slice(2).trim() !== "";
}

/**
 * Where the code spans of one line are: a run of backticks opens one only if a run of
 * the same length follows, as the parser pairs them — an unpaired run is plain text,
 * and whatever follows it is still read for delimiters.
 */
function codeSpans(line: string): boolean[] {
  const runs: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < line.length; ) {
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    const start = i;
    while (line[i] === "`") i += 1;
    runs.push({ start, end: i });
  }
  // For each run, the next run of the same length, found in one pass from the end.
  const nextSame = new Array<number>(runs.length).fill(-1);
  const lastOfLength = new Map<number, number>();
  for (let r = runs.length - 1; r >= 0; r -= 1) {
    const run = runs[r];
    if (run === undefined) continue;
    const length = run.end - run.start;
    nextSame[r] = lastOfLength.get(length) ?? -1;
    lastOfLength.set(length, r);
  }
  const inCode = new Array<boolean>(line.length).fill(false);
  for (let r = 0; r < runs.length; ) {
    const close = nextSame[r] ?? -1;
    const open = runs[r];
    const shut = runs[close];
    if (open === undefined || shut === undefined) {
      r += 1;
      continue;
    }
    for (let i = open.start; i < shut.end; i += 1) inCode[i] = true;
    r = close + 1;
  }
  return inCode;
}

/** Whether the underscore at `i` stands inside a word, between two letters or digits. */
function inWord(line: string, i: number): boolean {
  return WORD.test(line[i - 1] ?? "") && WORD.test(line[i + 1] ?? "");
}

/** Delimiters of one line outside code spans, in quarters, and its cell separators (which split cells even inside one). */
function countLine(line: string): { delimiters: number; pipes: number } {
  let delimiters = 0;
  let pipes = 0;
  const inCode = line.includes("`") ? codeSpans(line) : null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === "|") pipes += 1;
    else if (inCode?.[i] === true) continue;
    else if (c === "_") delimiters += inWord(line, i) ? 1 : QUARTERS;
    else if (c === "*" || c === "~" || c === "]") delimiters += QUARTERS;
  }
  return { delimiters, pipes };
}

/** The leading indentation of a line, in columns. */
function indentOf(line: string): number {
  let columns = 0;
  for (const c of line) {
    if (c === " ") columns += 1;
    else if (c === "\t") columns += 4;
    else break;
  }
  return columns;
}

/** An open code fence: its marker, and how far in it stood. */
interface Fence {
  marker: string;
  indent: number;
}

/**
 * The fence a line opens, if the parser would take it for one: a backtick fence whose
 * info text holds a backtick is ordinary text.
 */
function fenceOpenedBy(line: string): Fence | null {
  const match = FENCE.exec(line);
  const [, blanks = "", marker = "", info = ""] = match ?? [];
  if (match === null || (marker[0] === "`" && info.includes("`"))) return null;
  return { marker, indent: blanks.length };
}

/**
 * Whether a line ends an open fence as far as this count is concerned: its closing
 * line, or — for a fence standing in from the margin, as one inside a list item does —
 * any line further out, where the item and its fence may already have ended.
 */
function endsFence(fence: Fence, line: string): boolean {
  if (fence.indent > 0 && line.trim() !== "" && indentOf(line) < fence.indent) return true;
  const close = FENCE.exec(line);
  const marker = close?.[2] ?? "";
  return marker[0] === fence.marker[0] && marker.length >= fence.marker.length;
}

/** Whether parsing this text as markdown would cost more than a page is worth. One pass. */
export function tooTangledToParse(text: string): boolean {
  if (tooMuchRawHtml(text) || filledTableCells(text) > MAX_TABLE_CELLS) return true;
  let paragraph = 0;
  let fenced = 0;
  let pipes = 0;
  let fence: Fence | null = null;
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    // The closing line is the fence's own; a line further out is read as text again.
    const closing = fence !== null && endsFence(fence, line) && FENCE.test(line);
    if (fence !== null && endsFence(fence, line)) fence = null;
    if (nestingOf(line) > MAX_NESTING) return true;
    const counted = countLine(line);
    pipes += counted.pipes;
    if (closing) {
      paragraph = 0;
    } else if (fence !== null) {
      // Code inside a fence is taken as written, but only so much of it: this pass may
      // have taken for a fence what the parser reads as text.
      fenced += counted.delimiters;
    } else if (line.trim() === "") {
      paragraph = 0;
    } else {
      const opened = fenceOpenedBy(line);
      if (opened !== null) {
        fence = opened;
        paragraph = 0;
      } else {
        if (opensBlock(line)) paragraph = 0;
        paragraph += counted.delimiters;
        if (paragraph > MAX_PARAGRAPH_DELIMITERS) return true;
        if (HEADING.test(line)) paragraph = 0;
      }
    }
    if (fenced > MAX_FENCED_DELIMITERS || pipes > MAX_TABLE_PIPES) return true;
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  return false;
}
