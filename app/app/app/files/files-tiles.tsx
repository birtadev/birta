"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { ChartNoAxesColumn } from "lucide-react";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { CountBadge } from "@/components/ui/count-badge";
import { isSelectable } from "@/lib/panel/files";
import { panelPath } from "@/lib/panel/path";
import { answeringAddress } from "@/lib/projects/overview";

import { BlockedMark } from "../blocked-mark";
import { RoleName } from "../role-name";
import { CARD_SPARK, VisitorSpark } from "../site-facts";
import { OpenAndCopy, SelectBox, type ViewProps } from "./file-parts";
import { RowMenu } from "./row-menu";

/** The list as tiles: every block has one height so neighbours line up. */
export function FilesTiles({
  projects,
  seriesBySlug,
  selected,
  onToggle,
  onDelete,
}: ViewProps): React.JSX.Element {
  const { t } = useLingui();
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {projects.map((p) => (
        <li key={p.slug} className="min-w-0">
          <Card variant="outline" className="h-full gap-0 py-0">
            <div className="flex h-16 items-center gap-2 px-4">
              {isSelectable(p) && (
                <SelectBox project={p} selected={selected.has(p.slug)} onToggle={onToggle} />
              )}
              <span aria-hidden className="shrink-0 text-2xl leading-none">
                {p.icon}
              </span>
              <div className="min-w-0 flex-1">
                <Link
                  href={panelPath(`/projects/${p.slug}`)}
                  className="block truncate font-medium hover:underline"
                >
                  {p.name}
                </Link>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {/* The standard address before the first publish: a connected domain
                      answers nothing until something is live there. */}
                  {p.isLive ? answeringAddress(p) : p.address}
                </span>
              </div>
              <CountBadge count={p.newLeads} />
              <RowMenu project={p} onDelete={onDelete} />
            </div>
            <div className="flex h-20 items-center border-t px-4">
              {p.isLive && (seriesBySlug.get(p.slug)?.total ?? 0) > 0 ? (
                <VisitorSpark
                  series={seriesBySlug.get(p.slug)}
                  project={p}
                  periodLabel={t`30 days`}
                  variant={CARD_SPARK}
                />
              ) : (
                <span
                  data-testid="chart-empty"
                  className="flex w-full items-center gap-2 text-xs text-muted-foreground"
                >
                  <ChartNoAxesColumn aria-hidden className="size-4 shrink-0" />
                  {p.isLive ? (
                    <Trans>No visitors yet</Trans>
                  ) : (
                    <Trans>The visitors chart appears after the first publish</Trans>
                  )}
                </span>
              )}
            </div>
            <div className="flex h-14 items-center justify-between gap-2 border-t px-4">
              <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                <RoleName role={p.role} />
                {p.blocked && <BlockedMark />}
              </span>
              <OpenAndCopy project={p} />
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}
