"use client";

import { panelPath } from "@/lib/panel/path";
import { Menu } from "@base-ui/react/menu";
import { Trans, useLingui } from "@lingui/react/macro";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";

import { projectLinkUrl, type OverviewProject } from "@/lib/projects/overview";
import { cn } from "@/lib/utils";

import { CopyOutcome, useCopyLink } from "./copy-link";

const ITEM =
  "flex cursor-default items-center rounded-md px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

/** Where the page-level items of a project's menu lead: its tabs once it is published. */
function projectPaths(project: OverviewProject): { settings: string; versions: string } {
  const base = panelPath(`/projects/${project.slug}`);
  // Before the first publish the project page is the only page there is.
  return project.isLive
    ? { settings: `${base}/settings`, versions: `${base}/versions` }
    : { settings: base, versions: base };
}

/**
 * The «⋯» menu at the end of a row or tile. A member of a shared project
 * has neither «Share» nor «Delete»: those are the owner's. A project with no version has
 * nothing to open, copy or list. Only the table's menu has "Tags", and only for someone
 * who may change the project.
 */
export function RowMenu({
  project,
  onDelete,
  tags,
}: {
  project: OverviewProject;
  onDelete: (slug: string) => void;
  // The table's "Tags" item; the tiles pass nothing and have none.
  tags?: { disabled: boolean; open: () => void };
}): React.JSX.Element {
  const { t } = useLingui();
  const url = projectLinkUrl(project);
  const paths = projectPaths(project);
  const { state, copy } = useCopyLink(url ?? "");

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={t`Actions for ${project.name}`}
        className="relative z-10 inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-foreground/5"
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <Menu.Popup className="min-w-48 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
            {url !== null && (
              <Menu.LinkItem
                closeOnClick
                href={url}
                target="_blank"
                rel="noreferrer"
                className={ITEM}
              >
                <Trans>Open</Trans>
              </Menu.LinkItem>
            )}
            <Menu.LinkItem closeOnClick render={<Link href={paths.settings} />} className={ITEM}>
              <Trans>Settings</Trans>
            </Menu.LinkItem>
            {!project.shared && (
              <Menu.LinkItem closeOnClick render={<Link href={paths.settings} />} className={ITEM}>
                <Trans>Share</Trans>
              </Menu.LinkItem>
            )}
            {url !== null && (
              <Menu.LinkItem closeOnClick render={<Link href={paths.versions} />} className={ITEM}>
                <Trans>Versions</Trans>
              </Menu.LinkItem>
            )}
            {tags !== undefined && project.canEdit && (
              <Menu.Item
                disabled={tags.disabled}
                // Opened once the menu has closed and handed focus back, so the editor
                // is not dismissed by that very move.
                onClick={() => window.setTimeout(tags.open, 0)}
                className={cn(ITEM, "data-[disabled]:opacity-50")}
              >
                <Trans>Tags</Trans>
              </Menu.Item>
            )}
            {url !== null && (
              <>
                {/* Stays open: the outcome is read in the menu itself. */}
                <Menu.Item closeOnClick={false} onClick={() => void copy()} className={ITEM}>
                  {state === "copied" ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
                </Menu.Item>
                <div className="px-2 pb-1">
                  <CopyOutcome state={state === "failed" ? "failed" : "idle"} url={url} />
                </div>
              </>
            )}
            {!project.shared && (
              <>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item onClick={() => onDelete(project.slug)} className={ITEM}>
                  <Trans>Delete</Trans>
                </Menu.Item>
              </>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
