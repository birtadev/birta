// Carrying a pin along an edit of its page: an edit around the element
// shifts it, an edit inside it keeps it, an edit that rewrites it whole keeps it on
// its twin, and an edit that takes it away removes it. Pure — two texts and the edit.

import { describe, expect, test } from "bun:test";

import { carry, hunksBetween, type Hunk } from "@/lib/review/anchor";

const PAGE = "<html><body><h1>Ceramics</h1><p>Handmade in the studio.</p><h2>Prices</h2></body></html>";
const H1 = "html > body > h1";
const H2 = "html > body > h2";

/** The one hunk that replaces `from` (its first occurrence in PAGE) with `to`. */
function replacing(from: string, to: string, text = PAGE): { after: string; hunks: Hunk[] } {
  const start = text.indexOf(from);
  if (start < 0) throw new Error(`no ${from}`);
  return {
    after: text.slice(0, start) + to + text.slice(start + from.length),
    hunks: [{ start, end: start + from.length, text: to }],
  };
}

describe("an exact edit", () => {
  test("inside the element keeps the pin on it, with its new words", () => {
    const { after, hunks } = replacing("Ceramics", "Handmade ceramics");
    expect(carry(PAGE, after, hunks, H1)).toEqual({ kind: "moved", selector: H1, label: "h1 · «Handmade ceramics»" });
  });

  test("before the element shifts it, and the pin follows", () => {
    const { after, hunks } = replacing("<h1>Ceramics</h1>", "<h1>Ceramics</h1><p>New intro</p>");
    expect(carry(PAGE, after, hunks, H2)).toEqual({ kind: "moved", selector: H2, label: "h2 · «Prices»" });
  });

  test("that inserts an element of the same kind before it moves the pin to the right one", () => {
    const { after, hunks } = replacing("<p>", "<h2>Hours</h2><p>");
    const outcome = carry(PAGE, after, hunks, H2);
    // The selector now names the second h2: the pin stays on «Prices», not on the new one.
    expect(outcome).toMatchObject({ kind: "moved", label: "h2 · «Prices»" });
  });

  test("that rewrites the element whole keeps the pin on what took its place", () => {
    const { after, hunks } = replacing("<h1>Ceramics</h1>", "<h1 class=\"big\">Stoneware</h1>");
    expect(carry(PAGE, after, hunks, H1)).toEqual({ kind: "moved", selector: H1, label: "h1 · «Stoneware»" });
  });

  test("that takes the element away removes the pin", () => {
    const { after, hunks } = replacing("<h2>Prices</h2>", "");
    expect(carry(PAGE, after, hunks, H2)).toEqual({ kind: "removed" });
  });

  test("that writes a new element of its kind above it, taking its tag along, leaves the pin on it", () => {
    // The agent's fragment swallows the pinned heading only to put it back, unchanged,
    // after a new one (the reviewer's pin must not jump to the new heading).
    const { after, hunks } = replacing("<h2>Prices</h2>", "<h2>Contact</h2>\n<p>Call us.</p>\n<h2>Prices</h2>");
    expect(carry(PAGE, after, hunks, H2)).toMatchObject({ kind: "moved", label: "h2 · «Prices»" });
  });

  test("an element with an id is followed by its id, and is gone when the id is", () => {
    const page = "<html><body><p id=\"cups\">Cups</p><p>Plates</p></body></html>";
    const moved = replacing("<p id=\"cups\">Cups</p><p>Plates</p>", "<p>Plates</p><p>Bowls</p><p id=\"cups\">Mugs</p>", page);
    expect(carry(page, moved.after, moved.hunks, "#cups")).toEqual({ kind: "moved", selector: "#cups", label: "p · «Mugs»" });
    const gone = replacing("<p id=\"cups\">Cups</p>", "<p>Saucers</p>", page);
    expect(carry(page, gone.after, gone.hunks, "#cups")).toEqual({ kind: "removed" });
  });

  test("an element the old markup does not have cannot be judged", () => {
    const { after, hunks } = replacing("Ceramics", "Stoneware");
    expect(carry(PAGE, after, hunks, "html > body > section > h3")).toEqual({ kind: "unknown" });
  });
});

describe("a whole-file write, compared", () => {
  test("no change is no edit", () => {
    expect(hunksBetween(PAGE, PAGE)).toEqual([]);
  });

  test("a changed heading reads as an edit the pin survives", () => {
    const after = PAGE.replace("Ceramics", "Handmade ceramics");
    const hunks = hunksBetween(PAGE, after);
    if (hunks === null) throw new Error("read as a rewrite");
    expect(carry(PAGE, after, hunks, H1)).toMatchObject({ kind: "moved", label: "h1 · «Handmade ceramics»" });
  });

  test("a page built onto one line is compared as finely as a hand-written one", () => {
    const after = PAGE.replace("<p>Handmade in the studio.</p>", "<p>Fired twice a week.</p>");
    const hunks = hunksBetween(PAGE, after);
    if (hunks === null) throw new Error("read as a rewrite");
    expect(carry(PAGE, after, hunks, H2)).toMatchObject({ kind: "moved", label: "h2 · «Prices»" });
  });

  test("a heading added above the pinned one, compared, leaves the pin on the pinned one", () => {
    const page = "<html><body><h3>Contact</h3><p>Call us any day.</p><h3>Opening hours</h3></body></html>";
    const after = "<html><body><h3>News</h3><p>New kiln.</p><h3>Contact</h3><p>Call us every day.</p><h3>Opening hours</h3></body></html>";
    const hunks = hunksBetween(page, after);
    if (hunks === null) throw new Error("read as a rewrite");
    expect(carry(page, after, hunks, "html > body > h3:nth-of-type(1)")).toMatchObject({ kind: "moved", label: "h3 · «Contact»" });
  });

  test("a page rewritten almost whole cannot be followed, and is searched instead", () => {
    const after = "<html lang=\"en\"><head><title>New</title></head><main><section><h3>Totally new</h3><ul><li>One</li><li>Two</li></ul></section></main></html>";
    expect(hunksBetween(PAGE, after)).toBeNull();
  });
});
