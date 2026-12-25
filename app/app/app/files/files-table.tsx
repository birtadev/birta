"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp } from "lucide-react";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { CountBadge } from "@/components/ui/count-badge";
import { listDay } from "@/lib/format";
import { isSelectable, type SortColumn, type Sorting } from "@/lib/panel/files";
import { panelPath } from "@/lib/panel/path";
import type { OverviewProject } from "@/lib/projects/overview";
import { cn } from "@/lib/utils";

import { BlockedMark } from "../blocked-mark";
import { RoleName } from "../role-name";
import { OpenAndCopy, SelectBox, type ViewProps } from "./file-parts";
import { RowMenu } from "./row-menu";
import { TagsCell, type TagEditing } from "./tag-editor";

/** The select-all checkbox of the header: whether every found project is chosen, and its toggle. */
export interface SelectAllProps {
  checked: boolean;
  onToggle: () => void;
}

// The place of a project's icon, and of the select-all in the header above it, so that
// names and their column title start at one line.
const ICON_SLOT = "relative grid size-6 shrink-0 place-items-center [@media(hover:none)]:w-12 [@media(hover:none)]:justify-items-start";

/**
 * The project's icon, whose place its checkbox takes under the cursor, on keyboard focus
 * and while selected. A touch screen has no cursor, so there both stand side by side.
 */
function IconOrBox({
  project,
  selected,
  onToggle,
}: {
  project: OverviewProject;
  selected: boolean;
  onToggle: (slug: string) => void;
}): React.JSX.Element {
  const selectable = isSelectable(project);
  return (
    <span className={cn(ICON_SLOT, "[@media(hover:none)]:flex [@media(hover:none)]:gap-2")}>
      {selectable ? (
        <SelectBox
          project={project}
          selected={selected}
          onToggle={onToggle}
          className="peer absolute inset-0 m-auto opacity-0 group-hover/row:opacity-100 checked:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100"
        />
      ) : (
        <span aria-hidden className="hidden size-4 [@media(hover:none)]:block" />
      )}
      <span
        aria-hidden
        className={cn(
          "text-lg leading-none",
          selectable &&
            "group-hover/row:invisible peer-checked:invisible peer-focus-visible:invisible [@media(hover:none)]:visible!",
        )}
      >
        {project.icon}
      </span>
    </span>
  );
}

/** A column title that sorts the list; the arrow keeps its place so no column moves. */
function SortHeader({
  column,
  sorting,
  onSort,
  before,
  className,
  children,
}: {
  column: SortColumn;
  sorting: Sorting;
  onSort: (column: SortColumn) => void;
  // Stands before the title in the same cell: the select-all of the name column.
  before?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const active = sorting.column === column;
  const Arrow = sorting.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sorting.direction === "asc" ? "ascending" : "descending") : "none"}
      className={cn("px-2 py-2.5 font-medium", className)}
    >
      <span className="flex items-center gap-2">
        {before}
        <button
          type="button"
          onClick={() => onSort(column)}
          className={cn(
            "inline-flex cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
            active && "text-foreground",
          )}
        >
          {children}
          <Arrow aria-hidden className={cn("size-3.5", !active && "invisible")} />
        </button>
      </span>
    </th>
  );
}

/** The day of a project's newest version, in the words of the interface when it is near. */
function UpdatedDay({ at, now }: { at: string; now: string }): React.JSX.Element {
  const { i18n } = useLingui();
  const day = listDay(i18n.locale, at, now);
  return (
    <time dateTime={at}>
      {day === "today" ? <Trans>Today</Trans> : day === "yesterday" ? <Trans>Yesterday</Trans> : day}
    </time>
  );
}

/** The list as a table. The widths are fixed: neither sorting nor another page moves a column. */
export function FilesTable({
  projects,
  selected,
  onToggle,
  onDelete,
  selectAll,
  tags,
  sorting,
  onSort,
  now,
}: Omit<ViewProps, "seriesBySlug"> & {
  // Null while nothing is selected.
  selectAll: SelectAllProps | null;
  tags: TagEditing;
  sorting: Sorting;
  onSort: (column: SortColumn) => void;
  now: string;
}): React.JSX.Element {
  const { t } = useLingui();
  const sort = { sorting, onSort };
  return (
    <Card variant="outline" className="py-0">
      {/* Relative, so that the hidden "Actions" text is clipped here and does not widen the page. */}
      <div role="region" aria-label={t`Files, as a table`} tabIndex={0} className="relative overflow-x-auto">
        {/* The minimum leaves names 14.5rem beside the fixed columns, enough for a usual name
            with a checkbox and a badge; a 1280px window still holds the whole table. */}
        <table className="w-full min-w-[59.5rem] table-fixed text-sm">
          <thead>
            <tr className="text-left text-xs font-medium text-muted-foreground">
              <SortHeader
                column="name"
                {...sort}
                className="pl-4"
                before={
                  <span className={ICON_SLOT}>
                    {/* Without a word: the checkbox's name is only for assistive technology. */}
                    {selectAll !== null && (
                      <input
                        type="checkbox"
                        checked={selectAll.checked}
                        onChange={selectAll.onToggle}
                        aria-label={t`Select all`}
                        className="block size-4 cursor-pointer accent-[var(--brand)]"
                      />
                    )}
                  </span>
                }
              >
                <Trans>Name</Trans>
              </SortHeader>
              <SortHeader column="author" {...sort} className="w-32">
                <Trans>Author</Trans>
              </SortHeader>
              <SortHeader column="role" {...sort} className="w-36">
                <Trans>Role</Trans>
              </SortHeader>
              <th scope="col" className="w-36 px-2 py-2.5 font-medium">
                <Trans>Tags</Trans>
              </th>
              <SortHeader column="updated" {...sort} className="w-28">
                <Trans>Updated</Trans>
              </SortHeader>
              <th scope="col" className="w-34 px-2 py-2.5 font-medium">
                <Trans>Link</Trans>
              </th>
              <th scope="col" className="w-14 py-2.5 pr-4 pl-2">
                <span className="sr-only">
                  <Trans>Actions</Trans>
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.slug} className="group/row border-t hover:bg-muted/40">
                <td className="py-3 pr-2 pl-4">
                  <span className="flex min-w-0 items-center gap-2">
                    <IconOrBox project={p} selected={selected.has(p.slug)} onToggle={onToggle} />
                    <Link
                      href={panelPath(`/projects/${p.slug}`)}
                      title={p.name}
                      className="min-w-0 truncate font-medium hover:underline"
                    >
                      {p.name}
                    </Link>
                    <CountBadge count={p.newLeads} />
                    {p.blocked && <BlockedMark />}
                  </span>
                </td>
                <td className="truncate px-2 py-3 text-muted-foreground" title={p.author}>
                  {p.author}
                </td>
                <td className="truncate px-2 py-3 text-muted-foreground">
                  <RoleName role={p.role} />
                </td>
                <td className="px-2 py-3">
                  <TagsCell project={p} editing={tags} />
                </td>
                <td className="px-2 py-3 whitespace-nowrap text-muted-foreground">
                  <UpdatedDay at={p.updatedAt} now={now} />
                </td>
                <td className="px-2 py-3 whitespace-nowrap">
                  <OpenAndCopy project={p} floating />
                </td>
                <td className="py-3 pr-4 pl-2 text-right">
                  <RowMenu
                    project={p}
                    onDelete={onDelete}
                    tags={{ disabled: tags.selecting, open: () => tags.onEdit(p.slug) }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
