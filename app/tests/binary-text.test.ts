// The base64 codec behind binary files on the online MCP surface.
// Pure functions, so every branch is covered here without a bucket: the round
// trip must be exact (a published image is byte-for-byte what the client sent),
// and a malformed representation must be refused rather than decoded to
// plausible-looking bytes.

import { describe, expect, test } from "bun:test";

import { BASE64_LINE_WIDTH, decodeBinary, encodeBinary } from "@/lib/projects/binary-text";

/** Deterministic pseudo-bytes, so a failure is reproducible. */
function bytesOf(length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (i * 37 + 11) % 256;
  return out;
}

describe("binary-text", () => {
  // A whole number of lines must decode on its own — that is what lets a client
  // send a large file as several line-addressed edits.
  test("the line width is a multiple of 4", () => {
    expect(BASE64_LINE_WIDTH % 4).toBe(0);
  });

  test("encode/decode round-trips exactly, including across line boundaries", () => {
    const bytesPerLine = (BASE64_LINE_WIDTH / 4) * 3;
    for (const length of [0, 1, 2, 3, 64, bytesPerLine - 1, bytesPerLine, bytesPerLine + 1, bytesPerLine * 2]) {
      const original = bytesOf(length);
      const decoded = decodeBinary(encodeBinary(original));
      expect(decoded).not.toBeNull();
      expect(Array.from(decoded ?? [])).toEqual(Array.from(original));
    }
  });

  test("encoded text wraps at the line width with no trailing newline", () => {
    const encoded = encodeBinary(bytesOf((BASE64_LINE_WIDTH / 4) * 3 * 2 + 30));
    const lines = encoded.split("\n");
    expect(lines.length).toBe(3);
    expect(lines[0].length).toBe(BASE64_LINE_WIDTH);
    expect(lines[1].length).toBe(BASE64_LINE_WIDTH);
    expect(lines[2].length).toBeLessThan(BASE64_LINE_WIDTH);
    expect(encoded.endsWith("\n")).toBe(false);
  });

  test("empty bytes encode to an empty text and back", () => {
    expect(encodeBinary(new Uint8Array())).toBe("");
    expect(decodeBinary("")?.byteLength).toBe(0);
  });

  test("line breaks are not content: they are stripped before decoding", () => {
    const original = bytesOf(600);
    const packed = encodeBinary(original).replace(/\n/g, "");
    expect(Array.from(decodeBinary(packed) ?? [])).toEqual(Array.from(original));
    // Windows-style breaks a client may introduce are stripped too.
    const crlf = encodeBinary(original).replace(/\n/g, "\r\n");
    expect(Array.from(decodeBinary(crlf) ?? [])).toEqual(Array.from(original));
  });

  test("an unpadded tail decodes: a client may split the encoded text", () => {
    const original = bytesOf(300);
    const encoded = encodeBinary(original).replace(/\n/g, "");
    // Two parts cut on a multiple of 4 rejoin into the same bytes.
    const cut = 40;
    expect(Array.from(decodeBinary(encoded.slice(0, cut) + encoded.slice(cut)) ?? [])).toEqual(
      Array.from(original),
    );
    // The first part alone is a valid prefix of the file (unpadded tail).
    const head = decodeBinary(encoded.slice(0, 42));
    expect(head).not.toBeNull();
    expect(Array.from(head ?? [])).toEqual(Array.from(original.slice(0, (head ?? []).length)));
  });

  test("content that is not an encoded representation is refused", () => {
    // Anything outside the alphabet: plain text, a copied line-number gutter
    // (its digits are valid base64, the tab is not), a partial JSON fragment.
    expect(decodeBinary("<h1>hello</h1>")).toBeNull();
    expect(decodeBinary("1\tQUJD")).toBeNull();
    expect(decodeBinary("QUJD QUJD")).toBeNull();
    // Padding may only end the text — mid-text padding means separately encoded
    // parts, which would decode to silently wrong bytes.
    expect(decodeBinary("QQ==QQ==")).toBeNull();
    // A final group of one character encodes nothing.
    expect(decodeBinary("QUJDQ")).toBeNull();
    // base64url is a different alphabet; refuse rather than guess.
    expect(decodeBinary("a-b_")).toBeNull();
  });

  // Padding counts toward the text's length, so these forms would slip through a
  // length check that ignores it — and decode to silently truncated bytes.
  test("padding that does not complete the final group is refused", () => {
    expect(decodeBinary("QUJDQ=")).toBeNull(); // 5-character payload
    expect(decodeBinary("AAAAB=")).toBeNull();
    expect(decodeBinary("Q=")).toBeNull(); // one character encodes nothing
    expect(decodeBinary("==")).toBeNull(); // padding with no payload
    expect(decodeBinary("QQ=")).toBeNull(); // two characters need two pads
    expect(decodeBinary("QUI==")).toBeNull(); // three characters need one
  });

  test("a valid representation with padding decodes", () => {
    expect(Array.from(decodeBinary("QQ==") ?? [])).toEqual([0x41]);
    expect(Array.from(decodeBinary("QUI=") ?? [])).toEqual([0x41, 0x42]);
    expect(Array.from(decodeBinary("QUJD") ?? [])).toEqual([0x41, 0x42, 0x43]);
  });
});
