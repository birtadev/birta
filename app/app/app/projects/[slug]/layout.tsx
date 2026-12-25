import { Trans } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";
import Link from "next/link";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { BandNote } from "@/components/panel-band";
import { buttonVariants } from "@/components/ui/button";
import { links } from "@/extensions/links";
import { refusalReasons } from "@/extensions/refusal-reasons";
import { asDomainStatus, getDomainForProject } from "@/lib/domains/repo";
import { countUnread } from "@/lib/leads/lead-repo";
import { FILES_PATH } from "@/lib/panel/menu";
import { VERSION_BYTES } from "@/lib/limits";
import { megabytes, megabytesUsed, fillLevel } from "@/lib/limits/storage";
import { addressHref, projectAddress } from "@/lib/site/addresses";
import { answeringAddress } from "@/lib/projects/overview";
import { listProjects, versionById } from "@/lib/projects/repo";
import { canEditContent } from "@/lib/projects/roles";
import { projectReviewTarget } from "@/lib/notifications/links";
import { cn } from "@/lib/utils";

import { CopyLinkIcon } from "../../files/copy-link";
import { BlockedMark } from "../../blocked-mark";
import { SharedMark } from "../../shared-mark";

import { requireProject } from "./guard";
import { ProjectTitle } from "./project-title";
import { TabsNav } from "./tabs-nav";

interface ProjectLayoutProps {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}

/**
 * Shared chrome for the project tabs: the status band with the
 * way back, the name, its status, the one primary action and the facts about the
 * site, then the tab bar. The tab bar appears only once the site is live — before
 * the first publish the page stays a single view, no tabs.
 */
export default async function ProjectLayout({
  children,
  params,
}: ProjectLayoutProps): Promise<React.JSX.Element> {
  const { slug } = await params;
  const { project, role, viewerId, blocked } = await requireProject(slug);
  const supportEmail = links.supportEmail();
  const i18n = await initOwnerLingui();

  const address = projectAddress(project.slug);
  const activeId = project.activePublicationId;
  const isLive = activeId !== null;

  // The facts the band carries, plus the reader's other sites for the name's
  // switcher. Version and visitors only exist once something is live, so an
  // unpublished project skips both queries as well as both cells.
  const [domainRow, liveVersion, reachable, newLeads] = await Promise.all([
    getDomainForProject(project.id),
    activeId !== null ? versionById(activeId) : Promise.resolve(null),
    // The switcher lists what the person reading can open, not what this project's
    // owner owns: on a shared project those are different sets.
    listProjects(viewerId),
    // The tab bar only exists on a live site, so an unpublished project skips the
    // count as well as the badge; so does a role with no Leads tab.
    isLive && canEditContent(role) ? countUnread(project.id) : Promise.resolve(0),
  ]);
  const siblings = reachable.map((p) => ({
    slug: p.slug,
    name: p.name,
    icon: p.icon,
    isLive: p.isLive,
  }));
  // One address per project: the live site once something is published,
  // the draft before that; with neither there is nothing to open.
  const draftUrl = isLive ? null : await projectReviewTarget(project);
  // Space almost gone belongs in the header: it is what may stop the next publish, so
  // the owner has to meet it without opening the settings tab. Amber stays inside the
  // settings — it is information, not something to act on now.
  const allowanceBytes = VERSION_BYTES;
  const usedBytes = liveVersion?.bytes ?? null;
  // Only for the roles that publish: the warning is about the next publish.
  const spaceCritical =
    canEditContent(role) && usedBytes !== null && fillLevel(usedBytes, allowanceBytes) === "critical";
  const domainStatus = domainRow ? asDomainStatus(domainRow.status) : null;
  // A pending domain does not resolve here yet, so the live site still opens on the
  // standard address and the pending state is called out in the band. The rule itself
  // is the dashboard's, applied to this page's shape of the data.
  const domainIsActive = domainStatus === "active";
  const domainOpens = domainIsActive && domainRow !== null;
  const liveHref = addressHref(
    answeringAddress({
      domain: domainOpens && domainRow ? domainRow.domain : null,
      address,
    }),
  );

  return (
    <>
      {/* One strip: the way back and the project on the left, the two
          things done with the site on the right. The facts the band used to carry are
          gone; the own domain is connected in the settings. */}
      <div className="border-b bg-muted/45">
        <div className="mx-auto w-full max-w-6xl px-6 py-4">
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
            <div className="group/band-title flex min-w-0 items-center gap-2.5">
              <Link
                href={FILES_PATH}
                className="shrink-0 text-base text-muted-foreground transition-colors hover:text-foreground"
              >
                <Trans>Home</Trans>
              </Link>
              <span aria-hidden className="shrink-0 text-base text-border">
                /
              </span>
              <h1 className="min-w-0 font-sans text-lg font-semibold tracking-tight">
                <ProjectTitle
                  slug={project.slug}
                  name={project.name}
                  icon={project.icon}
                  siblings={siblings}
                />
              </h1>
              {role !== "owner" && <SharedMark role={role} />}
              {blocked && <BlockedMark />}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {isLive && (
                <span className="inline-flex items-center gap-1">
                  <a
                    href={liveHref}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(buttonVariants(), "shrink-0")}
                  >
                    <Trans>Open site</Trans>
                    <ExternalLink className="size-4" aria-hidden />
                  </a>
                  <CopyLinkIcon url={liveHref} />
                </span>
              )}
              {draftUrl !== null && !blocked && (
                <span className="inline-flex items-center gap-1">
                  <a
                    href={draftUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(buttonVariants(), "shrink-0")}
                  >
                    <Trans>Open draft</Trans>
                    <ExternalLink className="size-4" aria-hidden />
                  </a>
                  <CopyLinkIcon url={draftUrl} />
                </span>
              )}
            </div>
          </div>

          {blocked && (
            <BandNote>
              {i18n._(refusalReasons.projectBlocked)}{" "}
              {supportEmail === null ? (
                <Trans>If you believe this is a mistake, contact your administrator.</Trans>
              ) : (
                <Trans>
                  If you believe this is a mistake, write to{" "}
                  <a href={`mailto:${supportEmail}`} className="underline underline-offset-4">
                    {supportEmail}
                  </a>
                  .
                </Trans>
              )}
            </BandNote>
          )}

          {spaceCritical && usedBytes !== null && (
            <BandNote>
              <Trans>
                Almost no space left: {megabytesUsed(usedBytes)} of {megabytes(allowanceBytes)} MB
                used. The next publish may not go through.
              </Trans>
            </BandNote>
          )}
        </div>
      </div>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 pb-10">
        {isLive && <TabsNav slug={project.slug} newLeads={newLeads} full={canEditContent(role)} />}
        {children}
      </main>
    </>
  );
}
