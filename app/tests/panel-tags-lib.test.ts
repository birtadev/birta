// The tag rules of the project lists that need no browser — search by tag text, the
// filter, the matching tags under the editor's field, a tag's colour, and what a save
// answer means to the editor.

import { afterEach, expect, test } from "bun:test";

import {
  changeTags,
  filterByTags,
  searchProjects,
  TAG_COLORS,
  TAG_SUGGESTIONS_MAX,
  tagColor,
  tagSuggestions,
} from "@/lib/panel/files";
import type { OverviewProject } from "@/lib/projects/overview";

import { CAKE, DRAFT, PHOTOS, SHARED } from "./helpers/overview-fixtures";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const all = [CAKE, PHOTOS, DRAFT, SHARED];

test("the search finds a project by the text of one of its tags, normalised", () => {
  expect(searchProjects(all, "  CLIENT   a")).toEqual([CAKE, PHOTOS, SHARED]);
  expect(searchProjects(all, "draf")).toEqual([CAKE]);
  // The name still counts.
  expect(searchProjects(all, "landing")).toEqual([DRAFT]);
});

test("the filter keeps only projects with every chosen tag", () => {
  expect(filterByTags(all, [])).toEqual(all);
  expect(filterByTags(all, ["client a"])).toEqual([CAKE, PHOTOS, SHARED]);
  expect(filterByTags(all, ["client a", "draft"])).toEqual([CAKE]);
  expect(filterByTags(all, ["nobody"])).toEqual([]);
});

test("matching tags: containing the text, not on this project, most used first, then alphabet", () => {
  const p = (slug: string, tags: string[]): OverviewProject => ({ ...PHOTOS, slug, tags });
  const projects = [p("a", ["beta", "alpha"]), p("b", ["beta"]), p("c", ["gamma", "alphabet"])];
  expect(tagSuggestions(projects, [], "")).toEqual([]);
  expect(tagSuggestions(projects, [], "a")).toEqual(["beta", "alpha", "alphabet", "gamma"]);
  expect(tagSuggestions(projects, ["beta"], " A ")).toEqual(["alpha", "alphabet", "gamma"]);
  const lots = Array.from({ length: 12 }, (_, i) => p(`x${i}`, [`tag-${String(i).padStart(2, "0")}`]));
  expect(tagSuggestions(lots, [], "tag")).toHaveLength(TAG_SUGGESTIONS_MAX);
});

test("a tag's colour comes from its text alone and stays inside the palette", () => {
  expect(tagColor("design")).toBe(tagColor("design"));
  const slots = new Set(["a", "b", "c", "design", "client a", "draft", "🚀", "a very long tag"].map(tagColor));
  for (const slot of slots) expect(slot >= 0 && slot < TAG_COLORS).toBe(true);
  // Different texts spread over more than one colour.
  expect(slots.size).toBeGreaterThan(1);
});

function answer(status: number, body: unknown): void {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
}

test("a save answer becomes saved, refused with the current tags, gone or failed", async () => {
  answer(200, { tags: ["a"] });
  expect(await changeTags("cake", { add: "a" })).toEqual({ kind: "saved", tags: ["a"] });
  answer(409, { code: "too_many_tags", tags: ["a", "b", "c", "d", "e"] });
  expect(await changeTags("cake", { add: "f" })).toEqual({
    kind: "refused",
    code: "too_many_tags",
    tags: ["a", "b", "c", "d", "e"],
  });
  answer(404, {});
  expect(await changeTags("cake", { add: "a" })).toEqual({ kind: "gone" });
  answer(403, {});
  expect(await changeTags("cake", { add: "a" })).toEqual({ kind: "gone" });
  answer(500, {});
  expect(await changeTags("cake", { add: "a" })).toEqual({ kind: "failed" });
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  expect(await changeTags("cake", { remove: "a" })).toEqual({ kind: "failed" });
});
