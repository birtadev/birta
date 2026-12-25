import { panelPath } from "@/lib/panel/path";
import { Trans } from "@lingui/react/macro";
import { ArrowLeft } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import type { Lead } from "@/lib/publish";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { NameOrKey } from "@/components/name-or-key";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { formatDayUtc, formatTimeUtc } from "@/lib/format";
import { showLead } from "@/lib/leads/received";

import { requireEditableProject } from "../../guard";

import { DeleteLeadButton } from "./delete-lead-button";
import { LeadValue } from "./lead-value";
import { RefreshOnce } from "./refresh-once";

interface LeadPageProps {
  params: Promise<{ slug: string; id: string }>;
}

/**
 * One lead in full: the form it came through, the address it arrived on,
 * and every field it carried under the label it carried then. Opening this page is
 * the event that turns the lead from new into seen — there is no way back, so the
 * marking happens here and nowhere else.
 */
export default async function LeadPage({ params }: LeadPageProps): Promise<React.JSX.Element> {
  const { slug, id } = await params;
  const { project, blocked } = await requireEditableProject(slug);
  await initOwnerLingui();

  // A prefetch reads without marking; the real arrival marks and then refreshes the
  // counters that just changed.
  const opened = await showLead(project, id, await headers());
  if (!opened) notFound();
  const shown: Lead = opened.lead;

  const leadsHref = panelPath(`/projects/${project.slug}/leads`);

  return (
    <Card variant="outline">
      {opened.marked && <RefreshOnce />}
      <CardHeader>
        <Link
          href={leadsHref}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          <Trans>All leads</Trans>
        </Link>
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 className="text-base font-semibold">
            {/* The form's name is the way to the rest of its leads: from one lead the
                owner most often wants the others of the same kind. */}
            <Link
              href={`${leadsHref}?form=${encodeURIComponent(shown.form)}`}
              className="underline decoration-1 underline-offset-4 hover:no-underline"
            >
              <NameOrKey label={shown.formLabel} fallback={shown.form} />
            </Link>
          </h2>
          <span className="text-xs text-muted-foreground">
            {formatDayUtc(shown.at)} · {formatTimeUtc(shown.at)}
          </span>
        </div>
        <CardDescription className="font-mono text-xs">{shown.host}</CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-5">
        {shown.fields.length === 0 ? (
          // Every field was optional and left blank: the lead is the fact that
          // someone sent it, which is still worth showing.
          <p className="text-sm text-muted-foreground">
            <Trans>This lead came in with no fields filled in.</Trans>
          </p>
        ) : (
          <ul className="flex flex-col">
            {/* Labels lead and values follow in one column, the shape the Forms tab
                uses for the same pairs. */}
            {shown.fields.map((entry) => (
              <li
                key={entry.key}
                className="grid gap-x-5 gap-y-0.5 border-t py-2.5 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:items-baseline"
              >
                <NameOrKey
                  label={entry.label}
                  fallback={entry.key}
                  className="text-sm text-muted-foreground"
                />
                <LeadValue entry={entry} />
              </li>
            ))}
          </ul>
        )}

        <div className="flex justify-end">
          {!blocked && <DeleteLeadButton slug={project.slug} leadId={shown.id} />}
        </div>
      </CardContent>
    </Card>
  );
}
