import { Trans } from "@lingui/react/macro";
import Link from "next/link";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { QuotaBar } from "@/components/quota-bar";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { getDomainsConfig } from "@/lib/config";
import { asDomainStatus, getDomainForProject } from "@/lib/domains/repo";
import { VERSION_BYTES } from "@/lib/limits";
import { megabytes, megabytesUsed, fillLevel } from "@/lib/limits/storage";
import { buildSiteAddress } from "@/lib/projects/name";
import { sitesDomain } from "@/lib/site/addresses";
import { versionById } from "@/lib/projects/repo";
import { canEditContent } from "@/lib/projects/roles";
import { cn } from "@/lib/utils";

import { AccessCard } from "../access-card";
import { accessCardProps } from "../access-card-data";
import { DeleteProjectButton } from "../delete-project-button";
import { type DomainState } from "../domain-card";
import { DomainTile } from "../domain-tile";
import { MarkSwitch } from "../mark-switch";
import { requireLiveProject } from "../guard";
import { docsAddress } from "@/extensions/docs";
import { localeHref } from "@/lib/locale/href";

interface SettingsPageProps {
  params: Promise<{ slug: string }>;
}

/**
 * The project's Settings tab: who has access to the project,
 * the own-domain connection, the agent connection guide pointer and the delete
 * action — configuration, apart from the watching surfaces. Before the first publish
 * there is no tab bar, so the route bounces to the project page, which carries the
 * access block itself.
 *
 * A "Can edit" member sees the limits, the access block and the connection pointer;
 * "Can comment" and "Can view" see the access block alone. The domain,
 * the branding and the deletion are the owner's, so they are not rendered rather than
 * rendered disabled — a control that refuses is worse than a control that is not there.
 */
export default async function SettingsPage({
  params,
}: SettingsPageProps): Promise<React.JSX.Element> {
  const { slug } = await params;
  const { project, role, viewerId, blocked } = await requireLiveProject(slug);
  await initOwnerLingui();

  const isOwner = role === "owner";
  const editing = canEditContent(role);
  // An instance of one address connects no domain of its own: no tile, and
  // none of the domain settings it would need are read.
  const sites = sitesDomain();
  const domainTarget =
    sites === null
      ? null
      : { targetIp: getDomainsConfig().DOMAIN_TARGET_IP, cnameTarget: buildSiteAddress(project.slug, sites) };
  // Who works on this project, and the project's own domain:
  // the domain card shows connect/verify/disconnect and what to set at the registrar.
  // The standard address always works.
  const [access, domainRow, liveVersion] = await Promise.all([
    accessCardProps(project, role, viewerId),
    getDomainForProject(project.id),
    project.activePublicationId === null
      ? Promise.resolve(null)
      : versionById(project.activePublicationId),
  ]);
  const domainStatus = domainRow ? asDomainStatus(domainRow.status) : null;
  const domainState: DomainState | null =
    domainRow && domainStatus ? { domain: domainRow.domain, status: domainStatus } : null;
  const allowanceBytes = VERSION_BYTES;
  const usedBytes = liveVersion?.bytes ?? null;
  const spaceLevel = usedBytes === null ? "ok" : fillLevel(usedBytes, allowanceBytes);

  // Each setting is its own tile: the borders keep the domain form, the agent
  // pointer and the destructive action from reading as one run-on column. Outline
  // rather than elevated — three stacked shadows would look like loose panels.
  return (
    <div className="mt-6 flex flex-col gap-5">
      {/* First tile: the space the live version takes of what one version may. It leads the tab because it is the only setting here that can stop the
          next publish; everything below is configuration. */}
      {editing && (
      <Card variant="outline">
        <CardHeader>
          <h2 className="text-base font-semibold">
            <Trans>Limits on this project</Trans>
          </h2>
          <CardDescription>
            <Trans>What the live version takes of the space one version may have.</Trans>
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 sm:gap-x-10">
          {usedBytes === null ? (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Space: {megabytes(allowanceBytes)} MB. What the live version weighs was not
                recorded when it was published.
              </Trans>
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <QuotaBar
                showLabel
                used={usedBytes}
                allowance={allowanceBytes}
                label={<Trans>Space</Trans>}
                caption={
                  <Trans>
                    {megabytesUsed(usedBytes)} of {megabytes(allowanceBytes)} MB
                  </Trans>
                }
              />
              {spaceLevel === "critical" ? (
                <p className="text-sm">
                  <Trans>Almost no space left — the next publish may not go through.</Trans>
                </p>
              ) : spaceLevel === "warn" ? (
                <p className="text-sm text-muted-foreground">
                  <Trans>Space is getting tight.</Trans>
                </p>
              ) : null}
            </div>
          )}

        </CardContent>
      </Card>
      )}

      {/* Who works on the site: this is where the sharing control in the band leads —
          and, by the same anchor, the feed's row about access handed to someone. scroll-mt clears the sticky app header, or the block lands
          underneath it. */}
      <AccessCard {...access} blocked={blocked} id="access" className="scroll-mt-24" />

      {/* Our branding on the published site: the owner hides it per project. */}
      {isOwner && (
        <Card variant="outline">
          <CardHeader>
            <h2 className="text-base font-semibold">
              <Trans>Branding on this project</Trans>
            </h2>
            <CardDescription>
              <Trans>
                Our branding on the published site: a small line saying it was made with us.
                It is set per project, so your other projects keep theirs.
              </Trans>
            </CardDescription>
          </CardHeader>
          <CardContent>
            {/* A blocked project is read-only: the setting is stated, not offered. */}
            {blocked ? (
              <p className="text-sm">
                {project.hideBadge ? <Trans>The branding is hidden.</Trans> : <Trans>The branding is shown.</Trans>}
              </p>
            ) : (
              <MarkSwitch slug={project.slug} shown={!project.hideBadge} />
            )}
          </CardContent>
        </Card>
      )}

      {isOwner && !blocked && domainTarget !== null && (
        <DomainTile
          projectSlug={project.slug}
          domain={domainState}
          targetIp={domainTarget.targetIp}
          cnameTarget={domainTarget.cnameTarget}
        />
      )}

      {/* A real h2 inside CardHeader rather than CardTitle: CardTitle renders a
          div, so the tab would lose its heading outline, and its display face
          would not match the h2 that DomainCard renders in the block above. */}
      {editing && (
      <Card variant="outline">
        <CardHeader>
          <h2 className="text-base font-semibold">
            <Trans>Connect an agent</Trans>
          </h2>
          <CardDescription>
            <Trans>Connect another coding agent or chat to update this project.</Trans>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href={localeHref(docsAddress())} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
            <Trans>Read the guide</Trans>
          </Link>
        </CardContent>
      </Card>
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
