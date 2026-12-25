// The rule set every surface shares.

import { expect, test } from "bun:test";

import {
  checkTagSet,
  noTaggedProjectsMessage,
  normalizeTag,
  projectLine,
  TAG_LENGTH_MAX,
  TAGS_MAX,
  tagLength,
  tagRefusalMessage,
  tagsMatch,
  tagsSetMessage,
} from "@/lib/publish";

test("the limits are five tags of twenty characters", () => {
  expect(TAGS_MAX).toBe(5);
  expect(TAG_LENGTH_MAX).toBe(20);
});

test("normalisation trims, collapses any whitespace and lowercases, nothing else", () => {
  expect(normalizeTag("  Design  ")).toBe("design");
  expect(normalizeTag("DESIGN")).toBe("design");
  expect(normalizeTag("Client\n\t  A")).toBe("client a");
  expect(normalizeTag("#a, b")).toBe("#a, b");
  // One accented letter, typed precomposed or as a letter plus a combining accent.
  expect(normalizeTag("Caf\u0065\u0301")).toBe(normalizeTag("Caf\u00e9"));
  expect(normalizeTag("   ")).toBe("");
});

test("length counts what a person sees: an emoji or a flag is one character", () => {
  expect(tagLength("🇩🇪")).toBe(1);
  expect(tagLength("👩‍💻 dev")).toBe(5);
  const twenty = "🚀" + "a".repeat(19);
  expect(checkTagSet([twenty])).toEqual({ ok: true, tags: [twenty] });
  expect(checkTagSet(["a".repeat(21)])).toEqual({ ok: false, code: "tag_too_long" });
});

test("a set is normalised, deduplicated keeping order, then counted", () => {
  expect(checkTagSet(["B", "a", " b ", "c", "A", "d", "e"])).toEqual({ ok: true, tags: ["b", "a", "c", "d", "e"] });
  expect(checkTagSet(["a", "b", "c", "d", "e", "f"])).toEqual({ ok: false, code: "too_many_tags" });
  expect(checkTagSet(["a", " "])).toEqual({ ok: false, code: "tag_empty" });
  expect(checkTagSet([])).toEqual({ ok: true, tags: [] });
});

test("the filter needs every wanted tag at once", () => {
  expect(tagsMatch(["a", "b"], ["a"])).toBe(true);
  expect(tagsMatch(["a", "b"], ["a", "b"])).toBe(true);
  expect(tagsMatch(["a"], ["a", "b"])).toBe(false);
  expect(tagsMatch([], [])).toBe(true);
});

test("refusals name the limits and say nothing changed", () => {
  expect(tagRefusalMessage("too_many_tags")).toContain("up to 5 tags");
  expect(tagRefusalMessage("tag_too_long")).toContain("20 characters");
  expect(tagRefusalMessage("tag_empty")).toContain("can't be empty");
});

test("a project line carries its tags on a line of its own, an empty set said explicitly", () => {
  const base = { name: "Cake", slug: "cake", address: "cake.pages.example", lastPublishedAt: null, lastStatus: null };
  expect(projectLine({ ...base, tags: ["client a", "draft"] })).toBe(
    "- Cake — address: cake — site: cake.pages.example (not published yet)\n  tags: \"client a\", \"draft\"",
  );
  expect(projectLine({ ...base, tags: [] })).toEndWith("\n  tags: none");
  expect(projectLine(base)).not.toContain("tags:");
});

test("a tag with a comma reads as one tag to the agent", () => {
  const base = { name: "Cake", slug: "cake", address: "cake.pages.example", lastPublishedAt: null, lastStatus: null };
  expect(projectLine({ ...base, tags: ["a, b", "c"] })).toEndWith('\n  tags: "a, b", "c"');
  expect(tagsSetMessage("Cake", ["a, b"])).toBe('Tags of Cake are now: "a, b".');
  expect(noTaggedProjectsMessage(["a, b"])).toBe('No projects carry all of these tags: "a, b".');
});

test("lowercasing does not depend on the locale", () => {
  expect(normalizeTag("IDEA")).toBe("idea");
});
