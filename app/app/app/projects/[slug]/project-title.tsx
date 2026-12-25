"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { IconPicker } from "@/components/icon-picker";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { MAX_NAME_LENGTH } from "@/lib/projects/name";

import { ProjectSwitcher, type SwitchableProject } from "./project-switcher";

interface ProjectTitleProps {
  slug: string;
  name: string;
  icon: string;
  siblings: SwitchableProject[];
}

/**
 * The project's name in the status band, and the place it is renamed.
 * Renaming lives here rather than in a settings tile because the name is what the
 * owner is looking at when they decide it is wrong — and because the tab bar (and
 * with it Settings) does not exist until the first publish, while a just-created
 * project is exactly the one whose agent-invented name needs fixing.
 *
 * Only the name changes: the address, the live site and every link handed out
 * stay as they are, so the control needs no confirmation step.
 */
export function ProjectTitle({
  slug,
  name,
  icon,
  siblings,
}: ProjectTitleProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [iconValue, setIconValue] = useState(icon);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(): void {
    setValue(name);
    setIconValue(icon);
    setError(null);
    setEditing(true);
  }

  function cancel(): void {
    setEditing(false);
    setError(null);
  }

  async function save(): Promise<void> {
    const next = value.trim();
    const nextIcon = iconValue.trim();
    // Only what changed is sent: the name and the icon are edited together here, but a
    // rename must not rewrite the other half of the pair.
    const changes = {
      ...(next === name ? {} : { name: next }),
      ...(nextIcon === icon ? {} : { icon: nextIcon }),
    };
    if (Object.keys(changes).length === 0) {
      cancel();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });
      const body: unknown = await res.json().catch(() => ({}));
      if (res.ok) {
        setEditing(false);
        // The address did not move, so the page stays — only the label repaints.
        router.refresh();
        return;
      }
      const code =
        typeof body === "object" && body !== null && "code" in body ? body.code : undefined;
      if (code === "name_taken") setError(t`You already have a project with that name.`);
      // Renaming a shared project collides with names the member cannot see, so the
      // message says whose they are.
      else if (code === "name_taken_by_owner") {
        setError(t`The project owner already has a project with that name.`);
      } else if (code === "icon_invalid") {
        setError(t`Use a single emoji.`);
      } else if (code === "name_invalid") {
        setError(t`Enter a name of up to ${MAX_NAME_LENGTH} characters.`);
      } else if (code === "name_link") {
        setError(t`A project name can't contain a web address.`);
      } else setError(t`Could not rename the project. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not rename the project. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  if (editing) {
    return (
      // The row is the band's own height (h-9, matching the switcher trigger) so
      // opening the editor cannot make the band taller than the dashboard's; the
      // message hangs below it, absolutely positioned, for the same reason.
      <span className="relative flex min-w-0 items-center gap-2">
        <IconPicker value={iconValue} onChange={setIconValue} />
        <Input
          value={value}
          autoFocus
          autoComplete="off"
          maxLength={MAX_NAME_LENGTH}
          aria-label={t`Project name`}
          aria-invalid={error !== null ? true : undefined}
          className="h-9 w-64 text-lg font-normal tracking-normal"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            }
            if (e.key === "Escape") cancel();
          }}
        />
        <Button size="sm" disabled={pending || value.trim().length === 0} onClick={() => void save()}>
          <Trans>Save</Trans>
        </Button>
        <Button variant="ghost" size="sm" disabled={pending} onClick={cancel}>
          <Trans>Cancel</Trans>
        </Button>
        <span className="absolute top-full left-0">
          <FieldError message={error} className="pt-1 text-sm font-normal tracking-normal" />
        </span>
      </span>
    );
  }

  return (
    <span className="flex min-w-0 items-center gap-1">
      {/* The switcher owns the name when there is somewhere to switch to; with a
          single project the name is plain text. */}
      {siblings.length > 1 ? (
        <ProjectSwitcher current={slug} projects={siblings} />
      ) : (
        <span className="min-w-0 truncate">
          <span aria-hidden>{icon}</span> {name}
        </span>
      )}
      <button
        type="button"
        onClick={open}
        aria-label={t`Rename project`}
        // Visible by default and hover-revealed only from md up: on touch there is
        // no hover and a tap raises no focus-visible, so a hover-only pencil would
        // be an invisible-but-tappable target and rename would be undiscoverable.
        className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-[color,opacity] hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:opacity-0 md:group-hover/band-title:opacity-100"
      >
        <Pencil className="size-4" aria-hidden />
      </button>
    </span>
  );
}
