import { describe, expect, test } from "bun:test";

import {
  MAX_READ_RESPONSE_BYTES,
  numberWindow,
  replaceAllFragments,
  replaceFragment,
  replaceLineRange,
  splitLines,
  windowLines,
} from "@/lib/projects/text-edit";

describe("splitLines", () => {
  test("an empty file is a single empty line", () => {
    expect(splitLines("")).toEqual([""]);
  });

  test("a trailing newline does not add a spurious empty line", () => {
    expect(splitLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("a\nb")).toEqual(["a", "b"]);
  });
});

describe("windowLines", () => {
  const text = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");

  test("returns the requested window with totals", () => {
    const w = windowLines(text, 3, 4);
    expect(w.text).toBe("line 3\nline 4\nline 5\nline 6");
    expect(w.from).toBe(3);
    expect(w.returned).toBe(4);
    expect(w.totalLines).toBe(10);
  });

  test("clips to the end when the window runs past it", () => {
    const w = windowLines(text, 9, 100);
    expect(w.text).toBe("line 9\nline 10");
    expect(w.returned).toBe(2);
    expect(w.totalLines).toBe(10);
  });

  test("a start past the end returns nothing, so the client knows it is done", () => {
    const w = windowLines(text, 50, 5);
    expect(w.returned).toBe(0);
    expect(w.text).toBe("");
    expect(w.totalLines).toBe(10);
  });

  test("caps the response at the byte budget but always returns at least one line", () => {
    const huge = `${"x".repeat(MAX_READ_RESPONSE_BYTES + 10)}\nsecond`;
    const w = windowLines(huge, 1, 2);
    // The first line alone exceeds the cap; it is still returned, alone.
    expect(w.returned).toBe(1);
    expect(w.totalLines).toBe(2);
  });

  test("stops before the cap is exceeded when more lines were requested", () => {
    const half = "y".repeat(Math.floor(MAX_READ_RESPONSE_BYTES * 0.6));
    const text2 = `${half}\n${half}\n${half}`;
    const w = windowLines(text2, 1, 3);
    // Two of the ~0.6-cap lines already exceed the budget, so only one fits.
    expect(w.returned).toBe(1);
    expect(w.totalLines).toBe(3);
  });
});

describe("replaceFragment", () => {
  test("replaces a unique fragment", () => {
    const r = replaceFragment("hello world", "world", "there");
    expect(r).toEqual({ ok: true, text: "hello there", hunks: [{ start: 6, end: 11, text: "there" }] });
  });

  test("refuses a missing fragment", () => {
    const r = replaceFragment("hello", "world", "x");
    expect(r).toEqual({ ok: false, reason: "not-found" });
  });

  test("refuses an ambiguous fragment and counts the occurrences", () => {
    const r = replaceFragment("a a a", "a", "b");
    expect(r).toEqual({ ok: false, reason: "ambiguous", occurrences: 3, lines: [1] });
  });

  test("reports the distinct lines an ambiguous fragment occurs on", () => {
    const r = replaceFragment("foo\nbar\nfoo", "foo", "x");
    expect(r).toEqual({ ok: false, reason: "ambiguous", occurrences: 2, lines: [1, 3] });
  });

  test("an empty fragment is treated as not-found (never a spin/ambiguous)", () => {
    expect(replaceFragment("abc", "", "x")).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("replaceAllFragments", () => {
  test("replaces every occurrence and counts them", () => {
    const r = replaceAllFragments("a a a", "a", "b");
    expect(r).toEqual({
      ok: true,
      text: "b b b",
      count: 3,
      // In the coordinates of the text before the edit, which is what carries the pins.
      hunks: [
        { start: 0, end: 1, text: "b" },
        { start: 2, end: 3, text: "b" },
        { start: 4, end: 5, text: "b" },
      ],
    });
  });

  test("refuses a missing fragment", () => {
    expect(replaceAllFragments("abc", "z", "y")).toEqual({ ok: false, reason: "not-found" });
  });

  test("an empty fragment is not-found, not an infinite loop", () => {
    expect(replaceAllFragments("abc", "", "y")).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("numberWindow", () => {
  test("prefixes each line with its 1-based number from the window start", () => {
    const w = windowLines("a\nb\nc\nd", 2, 2);
    expect(numberWindow(w)).toBe("2\tb\n3\tc");
  });
});

describe("replaceLineRange", () => {
  const text = "one\ntwo\nthree\nfour";

  test("replaces a range with new lines", () => {
    const r = replaceLineRange(text, 2, 2, "TWO\nTHREE");
    expect(r).toEqual({ ok: true, text: "one\nTWO\nTHREE\nfour" });
  });

  test("an empty replacement deletes the range", () => {
    const r = replaceLineRange(text, 2, 2, "");
    expect(r).toEqual({ ok: true, text: "one\nfour" });
  });

  test("count 0 inserts at the line without removing", () => {
    const r = replaceLineRange(text, 2, 0, "INSERTED");
    expect(r).toEqual({ ok: true, text: "one\nINSERTED\ntwo\nthree\nfour" });
  });

  test("refuses a range that starts past the end", () => {
    const r = replaceLineRange(text, 99, 1, "x");
    expect(r).toEqual({ ok: false, reason: "out-of-range" });
    // Two lines past the end is still out of range — only the next one appends.
    expect(replaceLineRange(text, 6, 0, "x")).toEqual({ ok: false, reason: "out-of-range" });
  });

  // Assembling a large file from parts needs an append that does not
  // resend the last line.
  test("the line just after the end appends", () => {
    expect(replaceLineRange(text, 5, 0, "five")).toEqual({
      ok: true,
      text: "one\ntwo\nthree\nfour\nfive",
    });
    // A count past the end is harmless there: nothing follows to keep.
    expect(replaceLineRange(text, 5, 3, "five")).toEqual({
      ok: true,
      text: "one\ntwo\nthree\nfour\nfive",
    });
  });
});
