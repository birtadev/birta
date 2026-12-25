"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Trans, useLingui } from "@lingui/react/macro";
import { LayoutGrid, Table2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import type { ProjectSeries } from "@/lib/analytics/response";
import {
  allSelected,
  DEFAULT_SORTING,
  deleteProjects,
  FILES_PAGE_SIZE,
  type FilesSection,
  filterByTags,
  matchesSearch,
  nextSorting,
  pageWindow,
  searchProjects,
  selectableSlugs,
  type SortColumn,
  type Sorting,
  sortProjects,
} from "@/lib/panel/files";
import { NEW_PROJECT_PATH } from "@/lib/panel/menu";
import type { OverviewProject } from "@/lib/projects/overview";
import { readSiteView, writeSiteView } from "@/lib/site-view-browser";
import type { SiteView } from "@/lib/site-view";
import { cn } from "@/lib/utils";

import { FilesTable } from "./files-table";
import { FilesTiles } from "./files-tiles";
import { SectionTitle } from "./section-title";
import { TagChip, type TagEditing } from "./tag-editor";

/** Switch for the «Create file» button; off while creation is paused, the screen behind it is intact. */
const SHOW_CREATE_FILE = false;

interface FilesListProps {
  section: FilesSection;
  projects: OverviewProject[];
  series: ProjectSeries[];
  /** The view this browser last asked for, read from the request. */
  initialView: SiteView;
  /** The moment of the request: what "Today" is counted from, the same on both sides. */
  now: string;
}

/** The outcome line of a deletion that did not go through entirely. */
type Failure = { kind: "some"; count: number } | { kind: "all" };

/**
 * One of the project lists with a search, a choice of table or tiles, sorting by column,
 * selection with deletion, and pages of ten. The projects it shows are already
 * on the client; deleting reloads the server's copy so the menu and the page agree.
 *
 * Tags: a filter of tags picked from the table, kept in this component so
 * it resets with any other panel page or a reload; and each saved change laid over the
 * server's copy until that copy is reloaded.
 */
export function FilesList({ section, projects, series, initialView, now }: FilesListProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [view, setView] = useState<SiteView>(initialView);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<Sorting>(DEFAULT_SORTING);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // The slugs awaiting confirmation: one from a row menu, or the whole selection.
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [filter, setFilter] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  // The tags each project carries after a save from this screen.
  const [savedTags, setSavedTags] = useState<ReadonlyMap<string, string[]>>(new Map());
  // A fresh server copy already holds every saved change, and newer ones besides: the
  // overlay is dropped the moment one arrives.
  const [savedOver, setSavedOver] = useState(projects);
  if (savedOver !== projects) {
    setSavedOver(projects);
    setSavedTags(new Map());
  }

  // Whether this browser keeps the cookie: a panel over plain http refuses a `__Host-`
  // one silently, and following a cookie that is never there would undo a switch.
  const remembers = useRef(true);
  // The shape this browser was last seen asking for. A ref, not the rendered state: one
  // tab switch fires both signals below and a state write is not yet applied to the second.
  const seen = useRef(initialView);

  // The shape belongs to the browser, so a switch made in another tab is adopted on
  // coming back: focus covers moving between windows, visibility between tabs.
  useEffect(() => {
    function followBrowser(): void {
      if (!remembers.current) return;
      const stored = readSiteView();
      if (stored === seen.current) return;
      seen.current = stored;
      setView(stored);
      router.refresh();
    }
    function onVisible(): void {
      if (document.visibilityState === "visible") followBrowser();
    }
    window.addEventListener("focus", followBrowser);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", followBrowser);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  const current = projects.map((p) => {
    const tags = savedTags.get(p.slug);
    return tags === undefined ? p : { ...p, tags };
  });
  const found = sortProjects(filterByTags(searchProjects(current, query), filter), sorting);
  const win = pageWindow(found.length, page, FILES_PAGE_SIZE);
  const shown = found.slice(win.from === 0 ? 0 : win.from - 1, win.to);
  const { from, to } = win;
  const total = found.length;
  const bySlug = new Map(series.map((s) => [s.slug, s]));

  function toggle(slug: string): void {
    setFailure(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  function toggleAll(): void {
    setFailure(null);
    setSelected(allSelected(found, selected) ? new Set() : new Set(selectableSlugs(found)));
  }

  function chooseView(next: SiteView): void {
    if (next === view) return;
    setView(next);
    seen.current = next;
    // Remembered for this browser; the selection and the page survive the change.
    remembers.current = writeSiteView(next);
    // The router's cached payload was rendered under the previous cookie, so returning
    // from a project would restore the shape just left. Pointless when the cookie was
    // refused: the payload would come back saying the same thing.
    if (remembers.current) router.refresh();
  }

  function changePage(next: number): void {
    setFailure(null);
    setPage(next);
  }

  function sortBy(column: SortColumn): void {
    setSorting(nextSorting(sorting, column));
    setPage(1);
  }

  function addToFilter(tag: string): void {
    if (selected.size > 0 || filter.includes(tag)) return;
    setFilter([...filter, tag]);
    setPage(1);
  }

  function removeFromFilter(tag: string): void {
    setFilter(filter.filter((t) => t !== tag));
    setPage(1);
  }

  function tagsSaved(slug: string, tags: string[]): void {
    setSavedTags((prev) => new Map(prev).set(slug, tags));
    // A project that no longer passes the search or the filter leaves the list, and its
    // editor with it; the page window clamps to the last page left.
    const project = projects.find((p) => p.slug === slug);
    if (project === undefined) return;
    const next = { ...project, tags };
    if (!matchesSearch(next, query) || filterByTags([next], filter).length === 0) setEditing(null);
  }

  const tagEditing: TagEditing = {
    everyProject: current,
    editing,
    selecting: selected.size > 0,
    onEdit: (slug) => {
      if (selected.size === 0) setEditing(slug);
    },
    onClose: () => setEditing(null),
    onFilter: addToFilter,
    onSaved: tagsSaved,
    onGone: () => {
      setEditing(null);
      router.refresh();
    },
  };

  async function confirmDelete(): Promise<void> {
    if (confirming === null || deleting) return;
    setDeleting(true);
    const outcome = await deleteProjects(confirming);
    setDeleting(false);
    setConfirming(null);
    if (outcome.failed.length === 0) {
      setFailure(null);
      setSelected(new Set());
    } else {
      // What was not deleted stays selected, so a second press retries exactly that.
      setFailure(
        outcome.deleted.length === 0
          ? { kind: "all" }
          : { kind: "some", count: outcome.failed.length },
      );
      setSelected(new Set(outcome.failed));
    }
    // The server's copy is what the menu and the next render read from.
    router.refresh();
  }

  const selectedCount = selected.size;
  const everySelected = allSelected(found, selected);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <SectionTitle section={section} />
        </div>
        {/* Hidden for now: the button and the /projects/new screen it opens stay as they are. */}
        {SHOW_CREATE_FILE && (
          <Link href={NEW_PROJECT_PATH} className={buttonVariants()}>
            <Trans>Create file</Trans>
          </Link>
        )}
        {selectedCount === 0 ? (
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder={t`Find a file or tag…`}
            aria-label={t`Find a file or tag…`}
            className="h-9 w-80 max-w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        ) : (
          <div className="flex h-9 items-center gap-3 rounded-lg border border-border bg-muted/40 pr-1 pl-3">
            <span className="text-sm font-medium">
              <Trans>Selected: {selectedCount}</Trans>
            </span>
            <Button
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => setConfirming([...selected])}
            >
              <Trans>Delete</Trans>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              <Trans>Clear selection</Trans>
            </Button>
          </div>
        )}
        <div role="group" aria-label={t`List shape`} className="flex gap-1">
          {(["table", "tiles"] as const).map((option) => {
            const Icon = option === "table" ? Table2 : LayoutGrid;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={view === option}
                aria-label={option === "table" ? t`Table` : t`Tiles`}
                onClick={() => chooseView(option)}
                className={cn(
                  buttonVariants({ variant: view === option ? "secondary" : "ghost", size: "icon-sm" }),
                )}
              >
                <Icon aria-hidden className="size-4" />
              </button>
            );
          })}
        </div>
      </div>

      {/* The filter's tags hide with the field during a selection, still filtering. */}
      {selectedCount === 0 && filter.length > 0 && (
        <ul aria-label={t`Tag filter`} className="flex flex-wrap items-center gap-1.5">
          {filter.map((tag) => (
            <li key={tag}>
              <TagChip tag={tag}>
                <button
                  type="button"
                  aria-label={t`Remove ${tag} from the filter`}
                  onClick={() => removeFromFilter(tag)}
                  className="-mr-1 rounded-sm opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </TagChip>
            </li>
          ))}
        </ul>
      )}

      {failure !== null && (
        <p role="alert" className="text-sm text-destructive">
          {failure.kind === "all" ? (
            <Trans>Couldn&apos;t delete</Trans>
          ) : (
            <Trans>Not deleted: {failure.count}</Trans>
          )}
        </p>
      )}

      {/* The table has its select-all in its header once something is selected; the tiles
          keep it above them. */}
      {view === "tiles" && selectableSlugs(found).length > 0 && (
        <label className="flex w-fit items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={everySelected}
            onChange={toggleAll}
            className="size-4 cursor-pointer accent-[var(--brand)]"
          />
          <Trans>Select all</Trans>
        </label>
      )}

      {found.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          <Trans>Nothing found</Trans>
        </p>
      ) : view === "table" ? (
        <FilesTable
          projects={shown}
          selected={selected}
          onToggle={toggle}
          onDelete={(slug) => setConfirming([slug])}
          selectAll={selectedCount > 0 ? { checked: everySelected, onToggle: toggleAll } : null}
          tags={tagEditing}
          sorting={sorting}
          onSort={sortBy}
          now={now}
        />
      ) : (
        <FilesTiles
          projects={shown}
          seriesBySlug={bySlug}
          selected={selected}
          onToggle={toggle}
          onDelete={(slug) => setConfirming([slug])}
        />
      )}

      {found.length > 0 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            <Trans>
              Showing {from}–{to} of {total}
            </Trans>
          </span>
          {win.pages > 1 && (
            <nav aria-label={t`Pages`} className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={win.page === 1}
                aria-label={t`Previous page`}
                onClick={() => changePage(win.page - 1)}
              >
                ‹
              </Button>
              {Array.from({ length: win.pages }, (_, i) => i + 1).map((n) => (
                <Button
                  key={n}
                  variant={n === win.page ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-current={n === win.page ? "page" : undefined}
                  onClick={() => changePage(n)}
                >
                  {n}
                </Button>
              ))}
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={win.page === win.pages}
                aria-label={t`Next page`}
                onClick={() => changePage(win.page + 1)}
              >
                ›
              </Button>
            </nav>
          )}
        </div>
      )}

      <Dialog.Root
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setConfirming(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg">
            <Dialog.Title className="text-base font-semibold">
              <Trans>Delete files: {confirming?.length ?? 0}?</Trans>
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-muted-foreground">
              <Trans>
                The sites stop opening, their addresses can never be used again, and the leads
                they received are deleted with them.
              </Trans>
            </Dialog.Description>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" disabled={deleting} onClick={() => setConfirming(null)}>
                <Trans>Cancel</Trans>
              </Button>
              <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
                <Trans>Delete</Trans>
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
