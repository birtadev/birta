// What the side menu offers, where the panel root lands, and the rules of the
// project lists that need no browser.

import { afterEach, expect, test } from "bun:test";

import {
  FILES_PATH,
  inFiles,
  inSection,
  landingPath,
  OWN_FILES_PATH,
  SHARED_FILES_PATH,
  showsFiles,
} from "@/lib/panel/menu";
import {
  allSelected,
  DEFAULT_SORTING,
  deleteProjects,
  FILES_PAGE_SIZE,
  isSelectable,
  nextSorting,
  pageWindow,
  projectsOf,
  searchProjects,
  selectableSlugs,
  sortProjects,
} from "@/lib/panel/files";

import { CAKE, DRAFT, PHOTOS, SHARED, UNPUBLISHED_DRAFT } from "./helpers/overview-fixtures";

test("the project lists are always there", () => {
  expect(showsFiles({ hasProjects: false })).toBe(true);
  expect(showsFiles({ hasProjects: true })).toBe(true);
});

test("the root lands on the list, with a project or without one", () => {
  expect(landingPath({ hasProjects: true })).toBe(FILES_PATH);
  expect(landingPath({ hasProjects: false })).toBe(FILES_PATH);
});

test("project pages and the create screen keep «Home» lit; settings light nothing", () => {
  for (const path of ["/files", "/projects/new", "/projects/cake/versions"]) expect(inFiles(path)).toBe(true);
  for (const path of ["/admin", "/settings", OWN_FILES_PATH, SHARED_FILES_PATH]) expect(inFiles(path)).toBe(false);
  expect(inSection("/chat", "/chat")).toBe(true);
  expect(inSection("/chat/1", "/chat")).toBe(true);
  expect(inSection("/chats", "/chat")).toBe(false);
  expect(inSection("/settings", "/chat")).toBe(false);
});

test("«Home» holds everything, «My projects» the person's own, «Shared with me» the others'", () => {
  const all = [CAKE, SHARED, DRAFT];
  expect(projectsOf(all, "home")).toEqual(all);
  expect(projectsOf(all, "mine")).toEqual([CAKE, DRAFT]);
  expect(projectsOf(all, "shared")).toEqual([SHARED]);
});

test("the lists sort by each column, equal ones by the latest update", () => {
  const all = [DRAFT, PHOTOS, SHARED, UNPUBLISHED_DRAFT, CAKE];
  const order = (column: Parameters<typeof nextSorting>[1], direction: "asc" | "desc"): string[] =>
    sortProjects(all, { column, direction }).map((p) => p.slug);

  expect(sortProjects(all, DEFAULT_SORTING).map((p) => p.slug)).toEqual([
    "cake",
    "studio-vega",
    "workshop",
    "photos",
    "new-landing",
  ]);
  expect(order("name", "asc")).toEqual(["workshop", "new-landing", "cake", "photos", "studio-vega"]);
  expect(order("author", "asc")).toEqual(["workshop", "cake", "studio-vega", "photos", "new-landing"]);
  // The owner's come first; turned around, the equal ones still go by update.
  expect(order("role", "asc")).toEqual(["cake", "studio-vega", "photos", "new-landing", "workshop"]);
  expect(order("role", "desc")).toEqual(["workshop", "cake", "studio-vega", "photos", "new-landing"]);
});

test("a press on another column starts it anew; dates start from the newest", () => {
  expect(nextSorting(DEFAULT_SORTING, "name")).toEqual({ column: "name", direction: "asc" });
  expect(nextSorting({ column: "name", direction: "asc" }, "name")).toEqual({ column: "name", direction: "desc" });
  expect(nextSorting({ column: "name", direction: "desc" }, "updated")).toEqual(DEFAULT_SORTING);
});

test("search keeps names containing the text, ignoring case and edge spaces", () => {
  const all = [CAKE, PHOTOS, DRAFT];
  expect(searchProjects(all, "").length).toBe(3);
  expect(searchProjects(all, "   ").length).toBe(3);
  expect(searchProjects(all, "  PHOTO ")).toEqual([PHOTOS]);
  expect(searchProjects(all, "pâtiss")).toEqual([CAKE]);
  expect(searchProjects(all, "zzz")).toEqual([]);
});

test("a page window counts from one, clamps a vanished page and is empty for none", () => {
  expect(pageWindow(0, 1, FILES_PAGE_SIZE)).toEqual({ page: 1, pages: 1, from: 0, to: 0 });
  expect(pageWindow(23, 1, 10)).toEqual({ page: 1, pages: 3, from: 1, to: 10 });
  expect(pageWindow(23, 3, 10)).toEqual({ page: 3, pages: 3, from: 21, to: 23 });
  // The last page emptied by a deletion falls back to the one before.
  expect(pageWindow(20, 3, 10)).toEqual({ page: 2, pages: 2, from: 11, to: 20 });
  expect(pageWindow(5, 0, 10).page).toBe(1);
});

test("only the person's own projects can be selected; select-all covers all found", () => {
  expect(isSelectable(CAKE)).toBe(true);
  expect(isSelectable(SHARED)).toBe(false);
  expect(selectableSlugs([CAKE, SHARED, DRAFT])).toEqual(["cake", "new-landing"]);
  expect(allSelected([CAKE, SHARED, DRAFT], new Set(["cake"]))).toBe(false);
  expect(allSelected([CAKE, SHARED, DRAFT], new Set(["cake", "new-landing"]))).toBe(true);
  // Nothing selectable is never «all selected».
  expect(allSelected([SHARED], new Set())).toBe(false);
});

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answer each DELETE by slug: a status, or a thrown network error. */
function answerDeletes(by: Record<string, number | "throw">): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: Request | string | URL): Promise<Response> => {
    const slug = decodeURIComponent(String(input).split("/").pop() ?? "");
    asked.push(slug);
    const answer = by[slug];
    if (answer === "throw") throw new Error("network down");
    return new Response(null, { status: answer ?? 200 });
  }) as typeof fetch;
  return asked;
}

test("deleting reports each project's own outcome; an already-gone one counts as deleted", async () => {
  const asked = answerDeletes({ a: 200, b: 500, c: "throw", d: 404 });
  const outcome = await deleteProjects(["a", "b", "c", "d"]);
  expect(asked.sort()).toEqual(["a", "b", "c", "d"]);
  expect(outcome.deleted.sort()).toEqual(["a", "d"]);
  expect(outcome.failed.sort()).toEqual(["b", "c"]);
});
