"use client";

import { panelPath } from "@/lib/panel/path";
import { Menu } from "@base-ui/react/menu";
import { Trans } from "@lingui/react/macro";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";

import { StatusPill } from "@/components/ui/status-pill";

export interface SwitchableProject {
  // The address: what the link points at and what "which one am I on" compares.
  slug: string;
  // The owner-facing label shown in the menu.
  name: string;
  // The emoji shown before the name.
  icon: string;
  isLive: boolean;
}

interface ProjectSwitcherProps {
  // The current project's address, not its name: two projects may well read
  // alike in the menu, and only the address is unique.
  current: string;
  projects: SwitchableProject[];
}

/**
 * The project name in the status band, doubling as the way to the owner's other
 * sites: moving between two sites was a trip back to the list and in
 * again, and the name is where you look for "which site am I on". The band's crumb
 * still owns the way back to the list, so this menu only lists the sites.
 *
 * The layout renders the plain name instead when there is nothing to switch to.
 */
export function ProjectSwitcher({ current, projects }: ProjectSwitcherProps): React.JSX.Element {
  return (
    <Menu.Root>
      {/* The negative inline margin keeps the name optically flush with the crumb
          before it, while the hover surface still extends past the text. Fixed at
          the band row's own height (min-h-9) so the band cannot grow taller than
          the dashboard's. */}
      <Menu.Trigger className="-mx-2 inline-flex h-9 min-w-0 items-center gap-1.5 rounded-lg px-2 outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-foreground/5">
        <span className="truncate">
          {projects.find((p) => p.slug === current)?.icon ?? ""}{" "}
          {projects.find((p) => p.slug === current)?.name ?? current}
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 data-[popup-open]:rotate-180"
          aria-hidden
        />
      </Menu.Trigger>

      <Menu.Portal>
        {/* Above the sticky app header (z-40), which the popup can overlap when the
            page is scrolled. */}
        <Menu.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
          <Menu.Popup className="max-h-80 min-w-60 overflow-y-auto origin-[var(--transform-origin)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out-quint data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            {projects.map((p) => (
              <Menu.LinkItem
                key={p.slug}
                closeOnClick
                render={<Link href={panelPath(`/projects/${p.slug}`)} />}
                className="flex cursor-default items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm font-normal tracking-normal outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <span className="truncate">
                  {p.icon} {p.name}
                </span>
                {p.slug === current ? (
                  <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  !p.isLive && (
                    <StatusPill>
                      <Trans>Not published yet</Trans>
                    </StatusPill>
                  )
                )}
              </Menu.LinkItem>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
