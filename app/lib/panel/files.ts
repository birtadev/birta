// The rules of the project lists that do not need a browser: what a search
// keeps, which page is shown, what can be selected. Pure, so the list component stays
// a renderer and the tests can state the rules directly.

import {
  asTagRefusalCode,
  normalizeTag,
  tagsMatch,
  type TagRefusalCode,
} from "@/lib/publish/tag-rules";

import type { OverviewProject } from "@/lib/projects/overview";
import type { ProjectRole } from "@/lib/projects/roles";

// Projects per page of the list.
export const FILES_PAGE_SIZE = 10;
// How long "Copied" stays beside a copy button.
export const COPIED_MS = 2000;

/**
 * Whether a project passes the search: the typed text, normalised as a tag is, inside its
 * name or one of its tags, ignoring case.
 */
export function matchesSearch(project: OverviewProject, query: string): boolean {
  const needle = normalizeTag(query);
  if (needle === "") return true;
  return project.name.toLowerCase().includes(needle) || project.tags.some((tag) => tag.includes(needle));
}

/** The projects that pass the search. */
export function searchProjects(projects: OverviewProject[], query: string): OverviewProject[] {
  return projects.filter((p) => matchesSearch(p, query));
}

/** The projects that carry every tag of the filter at once. */
export function filterByTags(projects: OverviewProject[], filter: readonly string[]): OverviewProject[] {
  if (filter.length === 0) return projects;
  return projects.filter((p) => tagsMatch(p.tags, filter));
}

/** The three project lists of the menu: everything, the person's own, and shared with them. */
export type FilesSection = "home" | "mine" | "shared";

/** The projects that belong to a section. */
export function projectsOf<T extends { shared: boolean }>(projects: T[], section: FilesSection): T[] {
  if (section === "home") return projects;
  return projects.filter((p) => p.shared === (section === "shared"));
}

export type SortColumn = "name" | "author" | "role" | "updated";
export type SortDirection = "asc" | "desc";

export interface Sorting {
  column: SortColumn;
  direction: SortDirection;
}

/** Recently updated first: how every list opens. */
export const DEFAULT_SORTING: Sorting = { column: "updated", direction: "desc" };

/** The sorting after a press on a column's header: the same column turns around, another one starts anew. */
export function nextSorting(current: Sorting, column: SortColumn): Sorting {
  if (current.column === column) return { column, direction: current.direction === "asc" ? "desc" : "asc" };
  return { column, direction: column === "updated" ? "desc" : "asc" };
}

// From the most one may do to the least, which is the order the column reads in.
const ROLE_ORDER: Record<ProjectRole, number> = { owner: 0, edit: 1, comment: 2, view: 3 };

/** How two projects stand by one column, ascending; ISO dates compare as text. */
function compareBy(column: SortColumn, a: OverviewProject, b: OverviewProject): number {
  switch (column) {
    case "name":
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
    case "author":
      return a.author.localeCompare(b.author, undefined, { sensitivity: "base", numeric: true });
    case "role":
      return ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
    case "updated":
      return a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0;
  }
}

/** The projects in the chosen order; equal ones keep the recently updated first either way. */
export function sortProjects(projects: OverviewProject[], { column, direction }: Sorting): OverviewProject[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...projects].sort((a, b) => sign * compareBy(column, a, b) || compareBy("updated", b, a));
}

// How many matching tags the editor offers under its field.
export const TAG_SUGGESTIONS_MAX = 8;

/**
 * The tags offered under the editor's field: those on any of the person's
 * projects containing the typed text, minus the ones this project already has; most
 * used first, then alphabetical. Nothing until something is typed.
 */
export function tagSuggestions(
  projects: OverviewProject[],
  current: readonly string[],
  query: string,
): string[] {
  const needle = normalizeTag(query);
  if (needle === "") return [];
  const counts = new Map<string, number>();
  for (const p of projects) {
    for (const tag of p.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts]
    .filter(([tag]) => tag.includes(needle) && !current.includes(tag))
    .sort(([a, an], [b, bn]) => bn - an || a.localeCompare(b))
    .slice(0, TAG_SUGGESTIONS_MAX)
    .map(([tag]) => tag);
}

// Colours in the tag palette; the CSS defines --tag-0 … --tag-11.
export const TAG_COLORS = 12;

/**
 * The palette slot of a tag: an FNV-1a hash of its text. Only the text decides, so a
 * tag has one colour in every row, for every person, on every load.
 */
export function tagColor(tag: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < tag.length; i += 1) {
    hash ^= tag.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % TAG_COLORS;
}

/** The colour pair of a tag, as inline style. */
export function tagStyle(tag: string): { backgroundColor: string; color: string } {
  const slot = tagColor(tag);
  return { backgroundColor: `var(--tag-${slot}-bg)`, color: `var(--tag-${slot}-fg)` };
}

export type TagChangeResult =
  // Saved: the tags the project carries now, other people's changes included.
  | { kind: "saved"; tags: string[] }
  // Refused by a rule; a full project comes back with the tags it holds now.
  | { kind: "refused"; code: TagRefusalCode; tags: string[] | null }
  // Deleted, or the person no longer reaches it.
  | { kind: "gone" }
  | { kind: "failed" };

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((v): v is string => typeof v === "string")) return null;
  return value;
}

/** Save one add or one removal as the editor makes it. */
export async function changeTags(slug: string, change: { add: string } | { remove: string }): Promise<TagChangeResult> {
  let res: Response;
  try {
    res = await fetch(`/api/projects/${encodeURIComponent(slug)}/tags`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change),
    });
  } catch (_e: unknown) {
    return { kind: "failed" };
  }
  if (res.status === 404 || res.status === 403) return { kind: "gone" };
  const body: unknown = await res.json().catch(() => null);
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (res.ok) {
    const tags = stringList(record.tags);
    return tags === null ? { kind: "failed" } : { kind: "saved", tags };
  }
  const code = asTagRefusalCode(record.code);
  if (code !== null) return { kind: "refused", code, tags: stringList(record.tags) };
  return { kind: "failed" };
}

export interface PageWindow {
  // The page actually shown, 1-based, clamped into what exists.
  page: number;
  pages: number;
  // 1-based bounds of the shown projects; both 0 when there are none.
  from: number;
  to: number;
}

/** Which slice a page covers, clamping a page that no longer exists to the last one. */
export function pageWindow(total: number, page: number, size: number): PageWindow {
  if (total === 0) return { page: 1, pages: 1, from: 0, to: 0 };
  const pages = Math.ceil(total / size);
  const shown = Math.min(Math.max(1, page), pages);
  return { page: shown, pages, from: (shown - 1) * size + 1, to: Math.min(shown * size, total) };
}

/** Whether the person may select — and so delete — this project: only their own. */
export function isSelectable(project: OverviewProject): boolean {
  return !project.shared;
}

/** The slugs the header checkbox selects: every project of the person's own that passed search and filter. */
export function selectableSlugs(found: OverviewProject[]): string[] {
  return found.filter(isSelectable).map((p) => p.slug);
}

/** Whether every selectable found project is already selected. */
export function allSelected(found: OverviewProject[], selected: ReadonlySet<string>): boolean {
  const slugs = selectableSlugs(found);
  return slugs.length > 0 && slugs.every((slug) => selected.has(slug));
}

export interface DeleteOutcome {
  deleted: string[];
  failed: string[];
}

/** Delete projects one by one, so a failure on one never hides the others' outcome. */
export async function deleteProjects(slugs: string[]): Promise<DeleteOutcome> {
  const results = await Promise.all(
    slugs.map(async (slug): Promise<[string, boolean]> => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(slug)}`, { method: "DELETE" });
        // A project another screen already deleted is gone either way.
        return [slug, res.ok || res.status === 404];
      } catch (_e: unknown) {
        return [slug, false];
      }
    }),
  );
  return {
    deleted: results.filter(([, ok]) => ok).map(([slug]) => slug),
    failed: results.filter(([, ok]) => !ok).map(([slug]) => slug),
  };
}
