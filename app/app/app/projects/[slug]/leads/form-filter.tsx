"use client";

import { panelPath } from "@/lib/panel/path";
import { Menu } from "@base-ui/react/menu";
import { Trans } from "@lingui/react/macro";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";

import { NameOrKey } from "@/components/name-or-key";
// Type only, so the read side's rule for which forms are offered stays with the rest
// of the reading logic and nothing server-side reaches this bundle.
import type { FilterForm } from "@/lib/leads/received";

interface FormFilterProps {
  slug: string;
  forms: FilterForm[];
  // The selected form's key, or null for every form.
  selected: string | null;
}

/**
 * Which form's leads the list shows. Items are links, not buttons: the
 * choice travels in the address so the Forms tab and a lead's card can point at a
 * filtered list, and the page stays server-rendered. It is not remembered anywhere —
 * opening the tab plainly always lands on every form.
 *
 * A menu rather than a native select, so it matches the project switcher next to it
 * and can mark a deleted form without inventing a second control.
 */
export function FormFilter({ slug, forms, selected }: FormFilterProps): React.JSX.Element {
  const base = panelPath(`/projects/${slug}/leads`);
  const current = forms.find((form) => form.key === selected);

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">
        <Trans>Form</Trans>
      </span>
      <Menu.Root>
        <Menu.Trigger className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg border px-2.5 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-muted/60">
          <span className="truncate">
            {current === undefined ? (
              <Trans>All forms</Trans>
            ) : (
              <NameOrKey label={current.label} fallback={current.key} className="truncate" />
            )}
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 data-[popup-open]:rotate-180"
            aria-hidden
          />
        </Menu.Trigger>

        <Menu.Portal>
          {/* Above the sticky app header (z-40), which the popup can overlap. */}
          <Menu.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
            <Menu.Popup className="min-w-60 origin-[var(--transform-origin)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out-quint data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
              <Item href={base} active={selected === null}>
                <Trans>All forms</Trans>
              </Item>
              {forms.map((form) => (
                <Item
                  key={form.key}
                  href={`${base}?form=${encodeURIComponent(form.key)}`}
                  active={form.key === selected}
                >
                  <NameOrKey label={form.label} fallback={form.key} className="truncate" />
                  {form.deleted && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      <Trans>deleted</Trans>
                    </span>
                  )}
                </Item>
              ))}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

/** One menu row: a link that closes the menu, ticked when it is the current choice. */
function Item({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Menu.LinkItem
      closeOnClick
      render={<Link href={href} />}
      className="flex cursor-default items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm font-normal tracking-normal outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
    >
      <span className="flex min-w-0 items-baseline gap-2">{children}</span>
      {active && <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
    </Menu.LinkItem>
  );
}
