"use client";

import { panelPath } from "@/lib/panel/path";
import { House, UserRound, UsersRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { SectionName } from "@/app/app/files/section-title";
import { AccountMenu } from "@/components/account-menu";
import { BirtaMark } from "@/components/birta-mark";
import { PANEL_SECTIONS, type PanelMenuExtras, usePanelHelp } from "@/extensions/panel-menu";
import type { PanelSection } from "@/lib/extension-points/panel";
import {
  FILES_PATH,
  inFiles,
  inSection,
  type MenuState,
  OWN_FILES_PATH,
  SHARED_FILES_PATH,
  showsFiles,
} from "@/lib/panel/menu";
import { cn } from "@/lib/utils";

// The menu is as wide as the person drags it, within these limits so it
// can neither vanish nor swallow the page; the width is kept in this browser only.
const WIDTH_KEY = "birta_panel_menu_width";
const INITIAL_WIDTH = 248;
const MIN_WIDTH = 200;
const MAX_WIDTH = 400;

function clampWidth(width: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));
}

/** The width this browser remembered, or null when there is none to use. */
function readWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(WIDTH_KEY);
    const value = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? clampWidth(value) : null;
  } catch (_e: unknown) {
    return null;
  }
}

function writeWidth(width: number): void {
  try {
    window.localStorage.setItem(WIDTH_KEY, String(width));
  } catch (_e: unknown) {
    // Storage may be blocked; the menu keeps working with the width it has.
  }
}

const FILES_SECTIONS: readonly PanelSection[] = [
  { path: FILES_PATH, Icon: House, Label: () => <SectionName section="home" /> },
  { path: OWN_FILES_PATH, Icon: UserRound, Label: () => <SectionName section="mine" /> },
  { path: SHARED_FILES_PATH, Icon: UsersRound, Label: () => <SectionName section="shared" /> },
];

const ITEM =
  "flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground/80 outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * The panel's side menu: it shows only what the person has now, marks the
 * section they are in, keeps connecting an agent at the bottom above the account, and is
 * resized by dragging its right edge. It is a card beside the page's own; below the
 * medium breakpoint it folds into a strip across the top.
 *
 * `block` is the slot right under the sections and `connect` the item above the account;
 * the layout builds both, since their content is server-resolved.
 */
export function PanelMenu({
  state,
  productName,
  docsHref,
  extras,
  settingsHref,
  adminHref,
  name,
  email,
  block,
  connect,
}: {
  state: MenuState;
  productName: string;
  docsHref: string;
  extras: PanelMenuExtras;
  settingsHref: string;
  adminHref: string | null;
  name: string;
  email: string;
  block: React.ReactNode;
  connect: React.ReactNode;
}): React.JSX.Element {
  const pathname = usePathname() ?? "";
  const sections = showsFiles(state) ? [...FILES_SECTIONS, ...PANEL_SECTIONS] : PANEL_SECTIONS;
  const account = { help: usePanelHelp(extras), name, email, docsHref, settingsHref, adminHref };
  const dragging = useRef(false);
  const menu = useRef<HTMLElement>(null);

  // The width reaches the stylesheet as a variable written straight to the element, so
  // the narrow strip ignores it and a drag repaints without a render per pixel. The
  // remembered one is applied after mount: the server cannot know it.
  function applyWidth(width: number): void {
    menu.current?.style.setProperty("--panel-menu-width", `${width}px`);
  }

  useEffect(() => {
    applyWidth(readWidth() ?? INITIAL_WIDTH);
  }, []);

  // The width of the last drag step: it is what gets remembered, wherever the drag ends.
  const lastWidth = useRef<number | null>(null);

  function startDrag(event: React.PointerEvent<HTMLDivElement>): void {
    dragging.current = true;
    lastWidth.current = null;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function drag(event: React.PointerEvent<HTMLDivElement>): void {
    if (!dragging.current || menu.current === null) return;
    // The card stands off the window's edge, so the pointer's place is not yet a width.
    lastWidth.current = clampWidth(event.clientX - menu.current.getBoundingClientRect().left);
    applyWidth(lastWidth.current);
  }

  // A drag that is cancelled or loses the pointer (the cursor left the window, a touch was
  // taken over) still keeps the width it reached, so it is not lost on the next reload.
  function endDrag(event: React.PointerEvent<HTMLDivElement>): void {
    if (!dragging.current) return;
    dragging.current = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (lastWidth.current !== null) writeWidth(lastWidth.current);
  }

  return (
    <aside
      aria-label={productName}
      ref={menu}
      className="relative flex shrink-0 flex-col gap-1 border-b bg-sidebar p-2.5 md:sticky md:top-2.5 md:h-[calc(100dvh-1.25rem)] md:w-[var(--panel-menu-width)] md:rounded-xl md:border md:shadow-xs"
    >
      <Link
        href={panelPath()}
        className="mb-2 flex items-center gap-2 px-2.5 py-1.5 font-heading font-semibold tracking-tight"
      >
        <BirtaMark variant="compact" className="size-5 text-brand dark:text-brand-bright" />
        {productName}
      </Link>

      <nav className="flex flex-row flex-wrap gap-1 md:flex-col">
        {sections.map(({ path, Icon, Label }) => {
          const active = path === FILES_PATH ? inFiles(pathname) : inSection(pathname, path);
          return (
            <Link
              key={path}
              href={path}
              aria-current={active ? "page" : undefined}
              className={cn(ITEM, active && "bg-foreground/8 font-medium text-foreground")}
            >
              <Icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
              <Label />
            </Link>
          );
        })}
      </nav>

      <div className="mt-2 md:mt-3">{block}</div>

      <div className="flex flex-col gap-2 md:mt-auto">
        {connect}
        <div className="hidden md:block">
          <AccountMenu placement="menu" {...account} />
        </div>
      </div>

      {/* The fold-away strip keeps the account reachable without the full column. */}
      <div className="absolute top-2 right-3 md:hidden">
        <AccountMenu placement="strip" {...account} />
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={startDrag}
        onPointerMove={drag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        className="absolute inset-y-0 -right-2.5 hidden w-2 cursor-col-resize touch-none md:block"
      />
    </aside>
  );
}
