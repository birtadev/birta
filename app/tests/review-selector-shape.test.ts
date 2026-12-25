// A thread's address is run as a selector over the page, so only the shapes the widget
// writes are taken.

import { expect, test } from "bun:test";

import { isWidgetSelector } from "@/lib/review/api-shapes";

test("what the widget writes is accepted", () => {
  for (const selector of [
    "#cups",
    "#\\31 st-step",
    "#café\\.menu",
    '[data-testid="buy \\"now\\""]',
    "html > body > main > h2:nth-of-type(3)",
    "h1",
    "my-card >>> h1",
    "x_y > p:nth-of-type(2)",
    "#app >>> x-list:nth-of-type(2) >>> li:nth-of-type(4) > a",
    "[data-birta-doc] > ul:nth-of-type(1) > li:nth-of-type(2)",
  ]) {
    expect(isWidgetSelector(selector)).toBe(true);
  }
});

test("a selector of any other shape is refused", () => {
  for (const selector of [
    // Sibling chains are what turn a long page into minutes of matching.
    "zz ~ * ~ * ~ p",
    "div p",
    "*",
    "p:has(a)",
    "a, b",
    "html > body > h1:nth-child(1)",
    ".title",
    "[data-birta-doc]",
    "h1 >>> ",
    "",
  ]) {
    expect(isWidgetSelector(selector)).toBe(false);
  }
});

test("a long id that fails to match is refused at once", () => {
  const started = performance.now();
  expect(isWidgetSelector("#\\" + "a".repeat(200) + "\\".repeat(40) + "!")).toBe(false);
  expect(performance.now() - started).toBeLessThan(200);
});
