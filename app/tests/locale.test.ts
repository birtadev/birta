// The core speaks English, whatever a browser, an account or an address asks for.

import { expect, test } from "bun:test";

import { parseLocale } from "../lib/locale/locales";
import { pickBrowserLocale } from "../lib/locale/negotiate";
import { localePath, MARKED_LOCALES } from "../lib/locale/path";

test("a browser of any language gets English", () => {
  for (const header of [null, "", "en-GB", "de-DE,de;q=0.9", "de;q=1.0,en;q=0.2", "de;q=abc,en;q=0.5", ";;;"]) {
    expect(pickBrowserLocale(header)).toBe("en");
  }
});

test("an account left in a language the core does not carry reads as English", () => {
  expect(parseLocale("de")).toBe("en");
  expect(parseLocale(null)).toBe("en");
});

test("no address carries a language mark", () => {
  expect(MARKED_LOCALES).toEqual([]);
  expect(localePath("en", "/docs#setup")).toBe("/docs#setup");
});
