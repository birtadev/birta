"use client";

import { panelPath } from "@/lib/panel/path";
import { Trans, useLingui } from "@lingui/react/macro";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { CountBadge } from "@/components/ui/count-badge";
import { cn } from "@/lib/utils";

/**
 * The project page's tab bar: each tab is a real route, so a
 * direct link or a refresh lands on the same tab. A segmented control rather than
 * an underline, so the tabs and the period switcher share one shape language; it
 * scrolls sideways on narrow screens instead of wrapping.
 */
export function TabsNav({
  slug,
  newLeads,
  full,
}: {
  slug: string;
  // Forms and leads are the editing roles'; "Comment" and "View" get
  // the address, the history and the access block only.
  full: boolean;
  // Leads nobody has opened — counted across the whole project, never narrowed by
  // the form chosen on the tab itself.
  newLeads: number;
}): React.JSX.Element {
  const { t } = useLingui();
  const pathname = usePathname();
  const base = panelPath(`/projects/${slug}`);
  const editing = [
    { href: `${base}/forms`, label: <Trans>Forms</Trans>, exact: true },
    {
      href: `${base}/leads`,
      label: <Trans>Leads</Trans>,
      exact: false,
      badge: newLeads,
    },
  ];
  const tabs = [
    { href: base, label: <Trans>Overview</Trans>, exact: true },
    ...(full ? editing : []),
    { href: `${base}/versions`, label: <Trans>Versions</Trans>, exact: true },
    { href: `${base}/settings`, label: <Trans>Settings</Trans>, exact: true },
  ];

  return (
    <nav
      aria-label={t`Project sections`}
      className="my-6 inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5"
    >
      {tabs.map((tab) => {
        // Leads has a page per lead under it, so its tab stays current while one is
        // open; Overview is the prefix of every other tab, so it matches exactly.
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors",
              active
                ? "bg-background font-medium text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {tab.badge !== undefined && <CountBadge count={tab.badge} />}
          </Link>
        );
      })}
    </nav>
  );
}
