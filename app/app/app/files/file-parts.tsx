"use client";

// What a row of the table and a tile show alike.

import { Popover } from "@base-ui/react/popover";
import { Trans, useLingui } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import type { ProjectSeries } from "@/lib/analytics/response";
import { projectLinkUrl, type OverviewProject } from "@/lib/projects/overview";
import { cn } from "@/lib/utils";

import { CopyLinkIcon } from "./copy-link";

export interface ViewProps {
  projects: OverviewProject[];
  seriesBySlug: Map<string, ProjectSeries>;
  selected: ReadonlySet<string>;
  onToggle: (slug: string) => void;
  onDelete: (slug: string) => void;
}

/**
 * Stands where «Open» would while nothing is published; its hint opens on hover, focus or
 * tap. The hint is a popup in a portal, so a card or table that clips its content cannot
 * hide it.
 */
function DraftWord(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        openOnHover
        delay={100}
        // Keyboard focus only: a tap focuses too, and its click would close the hint again.
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        className="rounded-md py-1 text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Trans>Draft</Trans>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
          <Popover.Popup
            role="tooltip"
            // Focus stays on the word, otherwise Tab would stop inside a plain hint.
            initialFocus={false}
            finalFocus={false}
            className="w-56 rounded-lg border bg-popover p-2 text-xs text-popover-foreground shadow-md outline-none"
          >
            <Trans>Not on your site yet. Publish the draft and the numbers will appear here.</Trans>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** «Open» and its copy button: the project address; the word «Draft» before the first publish. */
export function OpenAndCopy({ project, floating }: { project: OverviewProject; floating?: boolean }): React.JSX.Element | null {
  if (!project.isLive) return <DraftWord />;
  const url = projectLinkUrl(project);
  if (url === null) return null;
  return (
    <span className="inline-flex items-center gap-1">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        <Trans>Open</Trans>
        <ExternalLink className="size-3.5" aria-hidden />
      </a>
      <CopyLinkIcon url={url} floating={floating} />
    </span>
  );
}

/** The checkbox of one project; only for the person's own, a shared one is not theirs to delete. */
export function SelectBox({
  project,
  selected,
  onToggle,
  className,
}: {
  project: OverviewProject;
  selected: boolean;
  onToggle: (slug: string) => void;
  className?: string;
}): React.JSX.Element {
  const { t } = useLingui();
  return (
    <input
      type="checkbox"
      checked={selected}
      onChange={() => onToggle(project.slug)}
      aria-label={t`Select ${project.name}`}
      className={cn("block size-4 cursor-pointer accent-[var(--brand)]", className)}
    />
  );
}
