import { Trans } from "@lingui/react/macro";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { getDomainsConfig } from "@/lib/config";
import { asDomainStatus, getDomainForProject } from "@/lib/domains/repo";
import { projectReviewTarget } from "@/lib/notifications/links";
import { buildSiteAddress } from "@/lib/projects/name";
import { sitesDomain } from "@/lib/site/addresses";
import { eventsPage } from "@/lib/projects/events";

import { AccessCard } from "./access-card";
import { accessCardProps } from "./access-card-data";
import { AnalyticsCard } from "./analytics-card";
import { DeleteProjectButton } from "./delete-project-button";
import { type DomainState } from "./domain-card";
import { DomainTile } from "./domain-tile";
import { findDraft, type Project } from "@/lib/projects/repo";
import { canEditContent } from "@/lib/projects/roles";
import { projectAddressUrl } from "@/lib/notifications/links";
import { CopyLinkIcon } from "../../files/copy-link";

import { DraftCard, draftCardView } from "./draft-card";
import { EventsFeed } from "./events-feed";
import { requireProject, type GuardedProject } from "./guard";

interface ProjectOverviewProps {
  params: Promise<{ slug: string }>;
}

/**
 * The pre-first-publish page body: the project's first draft when one is open, and the
 * access, domain and delete blocks in one column — there are no tabs to hold them yet,
 * which is also why the access block lives here rather than only in Settings. No
 * first-steps card, so a project is never
 * asked to start over.
 */
async function NotLiveView({
  project,
  role,
  viewerId,
  blocked,
}: GuardedProject): Promise<React.JSX.Element> {
  const isOwner = role === "owner";
  const [domainRow, access, draft] = await Promise.all([
    getDomainForProject(project.id),
    accessCardProps(project, role, viewerId),
    findDraft(project.id),
  ]);

  // An instance of one address connects no domain of its own: no tile, and
  // none of the domain settings it would need are read.
  const sites = sitesDomain();
  const domainTarget =
    sites === null
      ? null
      : { targetIp: getDomainsConfig().DOMAIN_TARGET_IP, cnameTarget: buildSiteAddress(project.slug, sites) };
  const domainStatus = domainRow ? asDomainStatus(domainRow.status) : null;
  const domainState: DomainState | null =
    domainRow && domainStatus ? { domain: domainRow.domain, status: domainStatus } : null;

  // The same tiles the tabs use, so the pre-publish page is the same
  // material as the rest of the panel. The old empty "Version history" heading is
  // gone: a heading whose only content is "nothing here" earns no space.
  return (
    <div className="flex flex-col gap-5 pt-6">
      {/* A first draft exists before any tab bar does, so the row that
          opens, publishes and discards it lives here too — otherwise the owner
          could not reach the very thing the agent just made for them. */}
      {draft && <DraftCard {...(await draftCardView(project, draft, role))} blocked={blocked} />}
      <AccessCard {...access} blocked={blocked} />
      {isOwner && !blocked && domainTarget !== null && (
        <DomainTile
          projectSlug={project.slug}
          domain={domainState}
          targetIp={domainTarget.targetIp}
          cnameTarget={domainTarget.cnameTarget}
        />
      )}
      {isOwner && (
        <Card variant="outline" className="border-destructive/30">
          <CardHeader>
            <h2 className="text-base font-semibold">
              <Trans>Delete project</Trans>
            </h2>
            <CardDescription>
              <Trans>
                The site will stop opening and its versions will be gone. This cannot be undone.
              </Trans>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DeleteProjectButton slug={project.slug} name={project.name} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/**
 * The project's Overview tab: visitor stats and the events feed.
 * Before the first publish there are no tabs — this route is the whole page,
 * unchanged from before the redesign.
 */
export default async function ProjectOverview({
  params,
}: ProjectOverviewProps): Promise<React.JSX.Element> {
  const { slug } = await params;
  const guarded = await requireProject(slug);
  const { project, role } = guarded;
  await initOwnerLingui();

  if (project.activePublicationId === null) {
    return <NotLiveView {...guarded} />;
  }

  // Statistics and the feed are the editing roles'; "Comment" and
  // "View" get the address and nothing to read here beyond it.
  if (!canEditContent(role)) return <ProjectAddressTile project={project} />;

  // First feed page rendered on the server; "Show earlier" continues client-side.
  const [{ events, nextCursor }, reviewUrl] = await Promise.all([
    eventsPage(project.id),
    projectReviewTarget(project),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <AnalyticsCard slug={project.slug} />
      <EventsFeed
        slug={project.slug}
        reviewUrl={reviewUrl}
        initialEvents={events}
        initialCursor={nextCursor}
      />
    </div>
  );
}

/**
 * The Overview of a "Comment" or "View" member: the project address to
 * open and copy — the one thing on this tab their role reaches.
 */
function ProjectAddressTile({ project }: { project: Project }): React.JSX.Element {
  const url = projectAddressUrl(project.slug);
  return (
    <Card variant="outline">
      <CardHeader>
        <h2 className="text-base font-semibold">
          <Trans>Project address</Trans>
        </h2>
        <CardDescription>
          <Trans>Open the site to look at it and leave remarks, as your role allows.</Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-2">
        <a href={url} target="_blank" rel="noreferrer" className="truncate font-mono text-sm underline-offset-4 hover:underline">
          {url}
        </a>
        <CopyLinkIcon url={url} />
      </CardContent>
    </Card>
  );
}
