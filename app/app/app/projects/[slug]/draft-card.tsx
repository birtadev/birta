import { Plural, Trans } from "@lingui/react/macro";

import { ReviewLink } from "@/components/review-link";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import type { DraftEntry } from "@/lib/publish";

import { elapsedSince } from "@/lib/format";
import { draftEntryFor } from "@/lib/projects/draft-view";
import type { Project, VersionRow } from "@/lib/projects/repo";
import { canEditContent, type ProjectRole } from "@/lib/projects/roles";

import { DraftActions } from "./draft-actions";

/** What the row renders: the shared description of the draft, plus whose it is. */
export interface DraftCardView {
  slug: string;
  draft: DraftEntry;
  // Publishing and throwing the draft away are the editing roles';
  // the others only open it.
  canEdit: boolean;
}

/**
 * Describe an open draft for the row. Read through the same describer the agent
 * surfaces use, so the row and the answer an agent gets cannot disagree about the
 * same draft; read separately from the rendering so both pages that show the row
 * stay one awaited component, not two. The page finds the draft itself, because it
 * is also what decides whether there is a row at all.
 *
 * The author is left out: the row is read by someone looking at their own project's
 * panel, where whose draft it is is not the question.
 */
export async function draftCardView(
  project: Project,
  draft: VersionRow,
  role: ProjectRole,
): Promise<DraftCardView> {
  return { slug: project.slug, draft: await draftEntryFor(draft, null), canEdit: canEditContent(role) };
}

/**
 * When the draft was last changed, in the coarsest unit that still says something.
 * Nothing at all when the answer carried no time — an older server's row rather than
 * a draft nobody has touched.
 */
function EditedAgo({ at }: { at: string | null }): React.JSX.Element | null {
  if (at === null) return null;
  const elapsed = elapsedSince(at);
  if (elapsed.unit === "now") return <Trans>edited just now</Trans>;
  if (elapsed.unit === "minutes") {
    return <Plural value={elapsed.value} one="edited # minute ago" other="edited # minutes ago" />;
  }
  if (elapsed.unit === "hours") {
    return <Plural value={elapsed.value} one="edited # hour ago" other="edited # hours ago" />;
  }
  return <Plural value={elapsed.value} one="edited # day ago" other="edited # days ago" />;
}

/**
 * The project's open draft, above its history: what is being changed,
 * where to look at it, and the two ways the round of edits ends.
 *
 * The content itself is the agent's to change: the panel opens the draft, publishes
 * it and throws it away, and does not edit it.
 */
/** The draft card; a blocked project's draft is shown without the actions on it. */
export function DraftCard({
  slug,
  draft,
  canEdit,
  blocked,
}: DraftCardView & { blocked: boolean }): React.JSX.Element {
  return (
    <Card variant="outline">
      <CardHeader>
        <h2 className="text-base font-semibold">
          <Trans>Draft</Trans>
        </h2>
        {/* The one thing to be sure of before deciding: nothing here is on the site
            yet, and publishing is what puts it there. */}
        <CardDescription>
          <Trans>
            Not on your site yet — the address goes on serving the published version until you
            publish this. Open it to look and to leave remarks; the changes themselves are made by
            whoever is building the site.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-6">
          <div className="flex min-w-0 flex-col gap-1">
            {draft.description !== null ? (
              <span className="text-sm">{draft.description}</span>
            ) : (
              <span className="text-sm text-muted-foreground">
                <Trans>No note about this round of edits</Trans>
              </span>
            )}
            {/* One unbreakable line, like the history rows: a narrow column must not
                split the version from the time it was last touched. */}
            <span className="flex items-baseline gap-2 text-xs whitespace-nowrap text-muted-foreground">
              <span className="font-mono">v{draft.number}</span>
              <EditedAgo at={draft.editedAt} />
            </span>
            {/* Filled, unlike the history rows: opening the draft to look at it is
                the whole point of the card, and the copy half rides with it. */}
            <span className="mt-2 self-start">
              <ReviewLink url={draft.previewUrl} lead="solid" />
            </span>
          </div>
          {canEdit && !blocked && (
            <div className="md:justify-self-end">
              <DraftActions slug={slug} version={draft.number} />
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
