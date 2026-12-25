"use client";

// Project tags in the project lists: the coloured tag, the cell of the table that
// holds a project's tags, and the editor that opens over it.

import { Popover } from "@base-ui/react/popover";
import { Trans, useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import { useRef, useState } from "react";

import { checkTag, normalizeTag, TAG_LENGTH_MAX, TAGS_MAX, type TagRefusalCode } from "@/lib/publish/tag-rules";

import { changeTags, tagStyle, tagSuggestions } from "@/lib/panel/files";
import type { OverviewProject } from "@/lib/projects/overview";
import { cn } from "@/lib/utils";

const CHIP = "inline-flex h-6 max-w-full shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap";

/** One tag in its colour; a button when it does something. */
export function TagChip({
  tag,
  onClick,
  label,
  disabled,
  children,
}: {
  tag: string;
  onClick?: () => void;
  label?: string;
  disabled?: boolean;
  children?: React.ReactNode;
}): React.JSX.Element {
  if (onClick === undefined) {
    return (
      <span className={CHIP} style={tagStyle(tag)}>
        {tag}
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      disabled={disabled}
      className={cn(CHIP, "outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default")}
      style={tagStyle(tag)}
    >
      {tag}
      {children}
    </button>
  );
}

/** The editor's line under its field: a refusal by a rule or a failed save. */
type Notice = { kind: "refused"; code: TagRefusalCode } | { kind: "failed" };

function NoticeText({ notice }: { notice: Notice }): React.JSX.Element {
  if (notice.kind === "failed") return <Trans>Couldn&apos;t save tags</Trans>;
  switch (notice.code) {
    case "tag_empty":
      return <Trans>A tag can&apos;t be empty</Trans>;
    case "tag_too_long":
      return <Trans>{TAG_LENGTH_MAX} characters at most</Trans>;
    case "too_many_tags":
      return <Trans>Up to {TAGS_MAX} tags</Trans>;
  }
}

export interface TagEditing {
  // Every project of the list, for the matching tags under the field.
  everyProject: OverviewProject[];
  // The project whose editor is open, if any.
  editing: string | null;
  // A selection is on: tags and the cell do nothing.
  selecting: boolean;
  onEdit: (slug: string) => void;
  onClose: () => void;
  onFilter: (tag: string) => void;
  onSaved: (slug: string, tags: string[]) => void;
  // The project was deleted or the person lost it.
  onGone: () => void;
}

/**
 * The editor of one project's tags: its tags with a cross each, a field
 * and the matching tags under it. Every add and removal is saved at once; while it is
 * being saved nothing in the editor responds and it cannot be closed.
 */
function TagEditor({
  project,
  anchor,
  editing,
}: {
  project: OverviewProject;
  anchor: React.RefObject<HTMLDivElement | null>;
  editing: TagEditing;
}): React.JSX.Element {
  const { t } = useLingui();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const full = project.tags.length >= TAGS_MAX;
  const suggestions = tagSuggestions(editing.everyProject, project.tags, text);
  const name = project.name;

  async function save(change: { add: string } | { remove: string }): Promise<void> {
    if (saving) return;
    setNotice(null);
    if ("add" in change) {
      const tag = normalizeTag(change.add);
      const refusal = checkTag(tag);
      if (refusal !== null) {
        setNotice({ kind: "refused", code: refusal });
        return;
      }
      change = { add: tag };
    }
    setSaving(true);
    const result = await changeTags(project.slug, change);
    setSaving(false);
    switch (result.kind) {
      case "saved":
        setText("");
        editing.onSaved(project.slug, result.tags);
        return;
      case "refused":
        setNotice({ kind: "refused", code: result.code });
        if (result.tags !== null) editing.onSaved(project.slug, result.tags);
        return;
      case "gone":
        editing.onGone();
        return;
      case "failed":
        setNotice({ kind: "failed" });
        return;
    }
  }

  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        // Escape and a press outside close it — but never mid-save.
        if (!open && !saving) editing.onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4} className="z-50">
          <Popover.Popup
            aria-label={t`Tags of ${name}`}
            className="flex w-72 flex-col gap-2 rounded-lg border bg-popover p-2 text-popover-foreground shadow-md outline-none"
          >
            {project.tags.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {project.tags.map((tag) => (
                  <li key={tag} className="min-w-0">
                    <TagChip tag={tag}>
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={t`Remove tag ${tag}`}
                        onClick={() => void save({ remove: tag })}
                        className="-mr-1 rounded-sm opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        <X aria-hidden className="size-3" />
                      </button>
                    </TagChip>
                  </li>
                ))}
              </ul>
            )}
            <input
              type="text"
              value={text}
              autoFocus
              disabled={saving || full}
              onChange={(event) => {
                setText(event.target.value);
                setNotice(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save({ add: text });
                }
              }}
              placeholder={t`Add a tag…`}
              aria-label={t`Add a tag…`}
              className="h-8 rounded-md border border-border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
            />
            {full && (
              <p className="text-xs text-muted-foreground">
                <Trans>Up to {TAGS_MAX} tags</Trans>
              </p>
            )}
            {notice !== null && (
              <p role="alert" className="text-xs text-destructive">
                <NoticeText notice={notice} />
              </p>
            )}
            {!full && suggestions.length > 0 && (
              <ul className="flex flex-col">
                {suggestions.map((tag) => (
                  <li key={tag}>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void save({ add: tag })}
                      className="flex w-full items-center rounded-md px-1 py-1 text-left outline-none hover:bg-accent focus-visible:bg-accent"
                    >
                      <TagChip tag={tag} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The "Tags" cell of a row: the project's tags in one line, cut
 * at the cell's edge. A tag adds itself to the filter; the free space of the cell opens
 * the editor for someone who may change the project. A selection makes it all inert.
 */
export function TagsCell({ project, editing }: { project: OverviewProject; editing: TagEditing }): React.JSX.Element {
  const { t } = useLingui();
  const anchor = useRef<HTMLDivElement>(null);
  const editable = project.canEdit && !editing.selecting;
  return (
    <div
      ref={anchor}
      data-testid={`tags-${project.slug}`}
      onClick={(event) => {
        if (event.target === event.currentTarget && editable) editing.onEdit(project.slug);
      }}
      className={cn(
        "flex h-7 w-full min-w-0 items-center gap-1 overflow-hidden",
        editable && "cursor-pointer",
      )}
    >
      {project.tags.map((tag) => (
        <TagChip
          key={tag}
          tag={tag}
          label={t`Filter by ${tag}`}
          disabled={editing.selecting}
          onClick={() => editing.onFilter(tag)}
        />
      ))}
      {editing.editing === project.slug && <TagEditor project={project} anchor={anchor} editing={editing} />}
    </div>
  );
}
