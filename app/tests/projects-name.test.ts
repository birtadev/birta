import { expect, test } from "bun:test";

import {
  buildSiteAddress,
  checkProjectName,
  checkProjectSlug,
  deriveSlug,
  MAX_NAME_LENGTH,
} from "../lib/projects/name";

test("accepts valid DNS-label addresses", () => {
  for (const slug of ["cake-shop", "a", "wedding-photo", "shop123", "a1-b2-c3"]) {
    expect(checkProjectSlug(slug)).toEqual({ ok: true });
  }
});

test("rejects uppercase, spaces, and illegal characters as invalid addresses", () => {
  for (const slug of ["Cake", "cake shop", "cake_shop", "café", "cake.shop", ""]) {
    expect(checkProjectSlug(slug)).toEqual({ ok: false, reason: "invalid" });
  }
});

test("rejects leading/trailing hyphens and over-long addresses", () => {
  expect(checkProjectSlug("-cake")).toEqual({ ok: false, reason: "invalid" });
  expect(checkProjectSlug("cake-")).toEqual({ ok: false, reason: "invalid" });
  expect(checkProjectSlug("a".repeat(64))).toEqual({ ok: false, reason: "invalid" });
  // 63 chars is the boundary and stays valid.
  expect(checkProjectSlug("a".repeat(63))).toEqual({ ok: true });
});

test("rejects reserved platform addresses", () => {
  expect(checkProjectSlug("app")).toEqual({ ok: false, reason: "reserved" });
  expect(checkProjectSlug("www")).toEqual({ ok: false, reason: "reserved" });
});

test("rejects a double hyphen — that is what a version address is told apart by", () => {
  expect(checkProjectSlug("cake--shop")).toEqual({ ok: false, reason: "double_hyphen" });
  expect(checkProjectSlug("a--b--c")).toEqual({ ok: false, reason: "double_hyphen" });
  // The same rule closes punycode-shaped labels, which used to pass.
  expect(checkProjectSlug("xn--80ak6aa92e")).toEqual({ ok: false, reason: "double_hyphen" });
  // Single hyphens are untouched, however many of them there are.
  expect(checkProjectSlug("a-b-c-d")).toEqual({ ok: true });
});

test("derives an address that never spells a double hyphen", () => {
  // Runs of separators collapse, so a name full of them cannot derive into an address
  // the rule above would then refuse.
  expect(deriveSlug("Cake — Shop")).toBe("cake-shop");
  expect(deriveSlug("Cake  ...  Shop")).toBe("cake-shop");
});

test("rejects uuid-shaped addresses — they would be shadowed by version addresses", () => {
  expect(checkProjectSlug("0f8fad5b-d9cb-469f-a165-70867728950e")).toEqual({
    ok: false,
    reason: "reserved",
  });
  // Close-but-not-uuid labels stay valid addresses.
  expect(checkProjectSlug("0f8fad5b-d9cb-469f-a165-70867728950")).toEqual({ ok: true });
});

test("accepts any alphabet, spacing and capitals in a project name", () => {
  for (const name of ["Кондитерская Мария", "Cake Shop", "cake-shop", "Zoë's Café", "店"]) {
    expect(checkProjectName(name)).toEqual({ ok: true });
  }
});

test("rejects an empty or over-long project name", () => {
  expect(checkProjectName("")).toEqual({ ok: false, reason: "name_invalid" });
  expect(checkProjectName("a".repeat(MAX_NAME_LENGTH + 1))).toEqual({
    ok: false,
    reason: "name_invalid",
  });
  expect(checkProjectName("a".repeat(MAX_NAME_LENGTH))).toEqual({ ok: true });
});

test("derives an address from a Cyrillic name by transliterating it", () => {
  expect(deriveSlug("Кондитерская Мария")).toBe("konditerskaya-mariya");
  expect(deriveSlug("Свадебное фото")).toBe("svadebnoe-foto");
  // Multi-letter outputs and the silent signs.
  expect(deriveSlug("ЩУКА")).toBe("shchuka");
  expect(deriveSlug("Подъезд")).toBe("podezd");
  // ё and й are themselves letter + combining mark: they must survive the
  // diacritics-stripping pass that "Café" relies on.
  expect(deriveSlug("Ёлка")).toBe("yolka");
  expect(deriveSlug("Сергей")).toBe("sergey");
});

test("derives an address from a Latin name, diacritics and all", () => {
  expect(deriveSlug("Zoë's Café")).toBe("zoe-s-cafe");
  expect(deriveSlug("  My   Shop!!  ")).toBe("my-shop");
  expect(deriveSlug("cake-shop")).toBe("cake-shop");
});

test("derives the same address from composed and decomposed input", () => {
  // Pasted or IME text can arrive decomposed; ё must not degrade to "e" there.
  expect(deriveSlug("Ёлка".normalize("NFD"))).toBe("yolka");
  expect(deriveSlug("Сергей".normalize("NFD"))).toBe("sergey");
  expect(deriveSlug("Café".normalize("NFD"))).toBe("cafe");
});

test("expands the symbols Russian business names actually use", () => {
  // № decomposes to "No" — the capital must not be dropped as an illegal
  // character, which would derive "pekarnya-o1".
  expect(deriveSlug("Пекарня №1")).toBe("pekarnya-no1");
  expect(deriveSlug("Shop™")).toBe("shoptm");
});

test("a derived address is always a usable label", () => {
  const long = deriveSlug("Очень длинное название кондитерской Марии на Ленинском проспекте");
  expect(long.length).toBeLessThanOrEqual(63);
  expect(checkProjectSlug(long)).toEqual({ ok: true });
  // Truncation must not leave the label ending on a hyphen.
  expect(long.endsWith("-")).toBe(false);
});

test("a name with nothing transliterable derives no address at all", () => {
  // Refused upstream rather than turned into a guess.
  expect(deriveSlug("🎂🎂")).toBe("");
  expect(deriveSlug("!!!")).toBe("");
});

test("builds the site address from the project address and base domain", () => {
  expect(buildSiteAddress("cake-shop", "pages.example")).toBe("cake-shop.pages.example");
  expect(buildSiteAddress("demo", "localhost")).toBe("demo.localhost");
});

test("a name holding a link is refused: names travel into invitation emails", () => {
  expect(checkProjectName("canary https://webhook.site/f7fb")).toEqual({ ok: false, reason: "name_link" });
  expect(checkProjectName("HTTP://evil.example")).toEqual({ ok: false, reason: "name_link" });
  expect(checkProjectName("Go to www.example.com")).toEqual({ ok: false, reason: "name_link" });
  // A bare domain stays a name: real owners name projects after their sites.
  expect(checkProjectName("Audit acme.ai")).toEqual({ ok: true });
  expect(checkProjectName("Cabinet.FM")).toEqual({ ok: true });
  expect(checkProjectName("Next.js landing")).toEqual({ ok: true });
});

test("a name with a line break is refused — it was tried as a header injection", () => {
  expect(checkProjectName("crlf\r\nBcc: x@example.com")).toEqual({ ok: false, reason: "name_invalid" });
  expect(checkProjectName("tab\there")).toEqual({ ok: false, reason: "name_invalid" });
});
