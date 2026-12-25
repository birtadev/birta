// The base64 codec behind binary files on the online MCP surface.
// Encoding exists only in the channel: a tool call carries plain JSON, so bytes
// cannot travel as a string (image bytes are not valid UTF-8 — they would come
// back as replacement characters). Storage keeps real bytes for every file, so
// this module is the whole difference between a binary file and a text one:
// decode on write, encode on read. No I/O — every branch is unit-testable.

// Encoded content is wrapped at this many characters per line, so a client reads
// it in windows like any other file. A multiple of 4 by design: one line is then
// exactly 768 bytes, so a whole number of lines is always decodable on its own —
// which is what lets a client send a large file as several line-addressed edits.
// An in-code tuning constant like MAX_READ_RESPONSE_BYTES, not an env value.
export const BASE64_LINE_WIDTH = 1024;

// Standard base64 with optional tail padding. Rejecting anything else is the
// point: Buffer.from(…, "base64") silently skips characters it does not know, so
// a stray line number, a JSON fragment or a truncated multi-byte character would
// decode to plausible-looking bytes and publish a corrupt image.
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

/** Render bytes as the encoded text a client reads and edits. */
export function encodeBinary(bytes: Uint8Array): string {
  const encoded = Buffer.from(bytes).toString("base64");
  const lines: string[] = [];
  for (let at = 0; at < encoded.length; at += BASE64_LINE_WIDTH) {
    lines.push(encoded.slice(at, at + BASE64_LINE_WIDTH));
  }
  // No trailing newline: splitLines treats the text as its line count, and an
  // empty file must read as one empty line, not two.
  return lines.join("\n");
}

/**
 * Bytes of an encoded representation, or null when the text is not one — the caller turns
 * null into the refusal the client sees, so a malformed transfer never reaches storage.
 */
export function decodeBinary(text: string): Uint8Array | null {
  // Line breaks are ours (encodeBinary adds them, the client edits by line), so
  // they are not content. Nothing else is stripped: a space or a tab inside the
  // text means the client sent something other than the encoded file — most
  // often a copied line-number gutter, whose digits are valid base64 and would
  // otherwise corrupt the image silently.
  const packed = text.replace(/[\r\n]/g, "");
  if (!BASE64_PATTERN.test(packed)) return null;
  // Measure the payload without padding: padding counts toward the length, so
  // checking the whole text would accept "QUJDQ=" and quietly drop the "Q".
  const core = packed.replace(/=+$/, "");
  const padding = packed.length - core.length;
  // A final group of one character encodes nothing. Two or three characters are
  // a valid tail — unpadded, so a client that split the encoded text keeps
  // working, or padded up to four, but not padded to anything else.
  const tail = core.length % 4;
  if (tail === 1) return null;
  if (padding > 0 && padding !== (4 - tail) % 4) return null;
  return new Uint8Array(Buffer.from(core, "base64"));
}
