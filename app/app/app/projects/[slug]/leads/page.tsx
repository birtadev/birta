import { panelPath } from "@/lib/panel/path";
import { Plural, Trans } from "@lingui/react/macro";
import Link from "next/link";

import { leadPreview, type Lead } from "@/lib/publish";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { NameOrKey } from "@/components/name-or-key";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { formatDayUtc, formatTimeUtc } from "@/lib/format";
import { countsByForm, formTitles } from "@/lib/leads/lead-repo";
import {
  decodeLeadCursor,
  encodeLeadCursor,
  filterForms,
  readLeads,
} from "@/lib/leads/received";
import { cn } from "@/lib/utils";

import { requireEditableProject } from "../guard";
import { FormFilter } from "./form-filter";

interface LeadsPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ form?: string; before?: string }>;
}

/**
 * One lead as a list row: when it came, which form, and enough of it to recognise.
 *
 * A lead nobody has opened is marked three ways at once — the word "new", the accent
 * tint behind the row, and full-strength text against the receded read rows — because
 * scanning down the list the difference has to be unmistakable, not inferred.
 */
function LeadRow({ lead, slug }: { lead: Lead; slug: string }): React.JSX.Element {
  const preview = leadPreview(lead.fields);

  return (
    <li>
      {/* The whole row is the way in — a "view" action per row would repeat the
          only thing a row does. */}
      <Link
        href={panelPath(`/projects/${slug}/leads/${lead.id}`)}
        className={cn(
          "grid items-baseline gap-x-4 gap-y-0.5 border-t py-2.5 transition-colors hover:bg-muted/40 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]",
          !lead.read && "bg-brand/5",
        )}
      >
        <span
          className={cn(
            "flex items-baseline gap-2 text-xs whitespace-nowrap",
            lead.read ? "text-muted-foreground" : "font-medium text-foreground",
          )}
        >
          {/* The day comes first in the column so the dates line up down the list;
              the mark follows it rather than pushing it aside. */}
          {formatDayUtc(lead.at)}
          {!lead.read && (
            <span className="rounded-full bg-brand/15 px-1.5 font-medium text-brand">
              <Trans>new</Trans>
            </span>
          )}
        </span>
        <span className="flex min-w-0 items-baseline gap-2">
          <NameOrKey
            label={lead.formLabel}
            fallback={lead.form}
            className={cn(
              "truncate text-sm",
              lead.read ? "text-muted-foreground" : "font-medium text-foreground",
            )}
          />
          {preview !== "" && (
            <span className="min-w-0 truncate text-xs text-muted-foreground">{preview}</span>
          )}
        </span>
        <span className="text-xs tabular-nums text-muted-foreground sm:text-right">
          {formatTimeUtc(lead.at)}
        </span>
      </Link>
    </li>
  );
}

/**
 * The project's Leads tab: what the site's forms brought in, newest
 * first, with the choice of one form. The count above the list follows that choice;
 * the figure on the tab itself keeps counting the whole project, so new leads of
 * another form never drop out of sight.
 */
export default async function LeadsPage({
  params,
  searchParams,
}: LeadsPageProps): Promise<React.JSX.Element> {
  const { slug } = await params;
  const { form, before } = await searchParams;
  const { project } = await requireEditableProject(slug);
  await initOwnerLingui();

  const selected = form === undefined || form === "" ? null : form;
  // Garbage cursors decode to null and serve the first page — no error surface.
  const cursor = decodeLeadCursor(before ?? null);
  // The declared forms are read once and used twice: the filter lists them, and the
  // leads are titled by them. Only the page waits on them — the per-form counts are
  // nobody's input, so they are read alongside it rather than before it.
  const titles = await formTitles(project.id);
  const [counts, page] = await Promise.all([
    countsByForm(project.id),
    readLeads(project, {
      ...(selected === null ? {} : { formKey: selected }),
      ...(cursor === null ? {} : { before: cursor }),
      titles,
    }),
  ]);

  const unread =
    selected === null
      ? [...counts.values()].reduce((total, count) => total + count.unread, 0)
      : (counts.get(selected)?.unread ?? 0);
  const forms = filterForms(titles, counts.keys(), selected);
  const filteredHref = selected === null ? "" : `&form=${encodeURIComponent(selected)}`;

  return (
    <Card variant="outline">
      <CardHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-base font-semibold">
            <Trans>Leads</Trans>
          </h2>
          {unread > 0 && (
            <span className="text-sm text-muted-foreground">
              <Plural value={unread} one="# new" other="# new" />
            </span>
          )}
        </div>
        <CardDescription>
          <Trans>
            Everything visitors sent through the forms on your site. Opening a lead marks it as
            seen.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {forms.length > 0 && <FormFilter slug={project.slug} forms={forms} selected={selected} />}

        {page.leads.length === 0 ? (
          <EmptyList
            slug={project.slug}
            filtered={selected !== null}
            paged={cursor !== null}
            filteredHref={filteredHref}
          />
        ) : (
          <ul className="flex flex-col">
            {page.leads.map((lead) => (
              <LeadRow key={lead.id} lead={lead} slug={project.slug} />
            ))}
          </ul>
        )}

        {page.nextCursor !== null && (
          <div>
            {/* A link, not a fetch: the list is server-rendered, and the cursor rides
                in the address next to the chosen form. */}
            <Link
              href={panelPath(`/projects/${project.slug}/leads?before=${encodeURIComponent(encodeLeadCursor(page.nextCursor))}${filteredHref}`)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Trans>Show earlier</Trans>
            </Link>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Nothing to show, and which nothing it is: the end of the history, nothing for the
 * chosen form, or nothing at all yet — three different things to say.
 */
function EmptyList({
  slug,
  filtered,
  paged,
  filteredHref,
}: {
  slug: string;
  filtered: boolean;
  paged: boolean;
  filteredHref: string;
}): React.JSX.Element {
  if (paged) {
    // The cursor walked past the oldest lead — a stale "show earlier" link.
    const back = panelPath(`/projects/${slug}/leads${filteredHref === "" ? "" : `?${filteredHref.slice(1)}`}`);
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>Nothing earlier here.</Trans>{" "}
        <Link href={back} className="underline decoration-1 underline-offset-2 hover:no-underline">
          <Trans>Back to the newest</Trans>
        </Link>
      </p>
    );
  }
  if (!filtered) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          No leads yet — they arrive when a visitor sends one of the forms your agent declared on
          the Forms tab.
        </Trans>
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      <Trans>No leads came through this form yet.</Trans>{" "}
      <Link
        href={panelPath(`/projects/${slug}/leads`)}
        className="underline decoration-1 underline-offset-2 hover:no-underline"
      >
        <Trans>See all leads</Trans>
      </Link>
    </p>
  );
}
