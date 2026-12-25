import { Plural, Trans } from "@lingui/react/macro";
import { Download } from "lucide-react";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { ReviewLink } from "@/components/review-link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { formatDayUtc } from "@/lib/format";
import { versionAuthors } from "@/lib/projects/authors";
import { versionRoot } from "@/lib/site/addresses";
import { findDraft, listVersions } from "@/lib/projects/repo";
import { canEditContent } from "@/lib/projects/roles";
import { openThreadCount } from "@/lib/review/repo";

import { DraftCard, draftCardView } from "../draft-card";
import { requireLiveProject } from "../guard";
import { RollbackButton } from "../rollback-button";

interface VersionsPageProps {
  params: Promise<{ slug: string }>;
}

/**
 * The project's Versions tab: the open draft first, when there
 * is one, then the history — preview, source download and rollback
 * — in the tab's outline tile, each row led by what changed. The draft stands above
 * the history because it is the one thing here that is still being decided. Before
 * the first publish there is no tab bar, so the route bounces to the project page.
 */
export default async function VersionsPage({
  params,
}: VersionsPageProps): Promise<React.JSX.Element> {
  const { slug } = await params;
  const { project, role, blocked } = await requireLiveProject(slug);
  await initOwnerLingui();

  const versions = await listVersions(project.id, project.activePublicationId);
  // Remarks are the project's: one open count, in the header, and only
  // when something is open. The author signature only where the version is not the
  // project owner's, so a project one person works on reads as before.
  const draftRow = await findDraft(project.id);
  const [openRemarks, authors] = await Promise.all([
    openThreadCount(project.id),
    versionAuthors(versions.filter((v) => v.authorId !== project.userId)),
  ]);
  const draft = draftRow === null ? null : await draftCardView(project, draftRow, role);

  return (
    <div className="flex flex-col gap-5">
      {draft && <DraftCard {...draft} blocked={blocked} />}
      <Card variant="outline">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold">
                <Trans>Version history</Trans>
              </h2>
              {openRemarks > 0 && (
                <StatusPill>
                  <Plural value={openRemarks} one="# remark" other="# remarks" />
                </StatusPill>
              )}
            </div>
          </div>
          {/* Who opens the project address is the access block's business; a version address opens only for the owner and members. */}
          <CardDescription>
            <Trans>
              Restoring puts an earlier version back on the live address. Nothing is deleted.
              A version&apos;s own address opens only for you and the project&apos;s members.
            </Trans>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>No versions yet — publish the project and it will appear here.</Trans>
            </p>
          ) : (
            <ul className="flex flex-col">
              {/* The row leads with what changed; the number and the date follow as
                  metadata, and every action on the version sits in one row on the
                  right instead of being split across two levels. */}
              {versions.map((v) => {
                const author = authors.get(v.id);
                const previewUrl = versionRoot(v.token);
                return (
                  // Three tracks, not two: the restore control gets its own fixed
                  // column so Preview and Download land on the same x on every row,
                  // including the live row that has nothing to restore.
                  <li
                    key={v.token}
                    className="grid gap-2.5 border-t py-4 first:border-t-0 first:pt-0 md:grid-cols-[minmax(0,1fr)_auto_16rem] md:items-start md:gap-6"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      {v.description !== null ? (
                        <span className="text-sm">{v.description}</span>
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          <Trans>Published without a note</Trans>
                        </span>
                      )}
                      {/* One unbreakable line: a narrow column can no longer split
                          "Jul 22," from "2026". */}
                      <span className="flex items-baseline gap-2 text-xs whitespace-nowrap text-muted-foreground">
                        <span className="font-mono">v{v.version}</span>
                        <span>{formatDayUtc(v.publishedAt ?? v.createdAt)}</span>
                        {v.id === project.activePublicationId && (
                          <StatusPill live>
                            <Trans>Live</Trans>
                          </StatusPill>
                        )}
                        {/* Whoever uploaded it, when that is not the project's owner: their name, or their email when they set none. */}
                        {author !== undefined && (
                          <span>
                            <Trans>by {author}</Trans>
                          </span>
                        )}
                      </span>
                    </div>

                    {/* gap-3 against the segmented control's own border: the pair
                        inside it is one object now, so the spacing only has to keep
                        Download from touching it. */}
                    <div className="flex flex-wrap items-center gap-3">
                      {/* Remarks are left on the project address alone; a
                          version's own address is opened to be looked at, the live one too. */}
                      <ReviewLink url={previewUrl} label={<Trans>Open version</Trans>} />
                      {/* A plain anchor: Content-Disposition makes the browser save the file. */}
                      <a
                        href={`/api/projects/${encodeURIComponent(project.slug)}/versions/${v.token}/download`}
                        className={buttonVariants({ variant: "ghost", size: "sm" })}
                      >
                        <Trans>Download</Trans>
                        <Download className="size-3.5" aria-hidden />
                      </a>
                    </div>

                    <div className="flex md:justify-end">
                      {canEditContent(role) && v.id !== project.activePublicationId && !blocked && (
                        <RollbackButton slug={project.slug} versionId={v.token} />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
