import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { Trans } from "@lingui/react/macro";
import { Users } from "lucide-react";

import { NoProjects } from "@/extensions/no-projects";
import { visitorSeriesByProject } from "@/lib/analytics/repo";
import { servingDomains } from "@/lib/domains/repo";
import { unreadCountsByProject } from "@/lib/leads/lead-repo";
import { type FilesSection, projectsOf } from "@/lib/panel/files";
import { landingPath, showsFiles } from "@/lib/panel/menu";
import { listedProjects } from "@/lib/projects/listed";
import { forOverview } from "@/lib/projects/overview";
import { asSiteView, SITE_VIEW_COOKIE } from "@/lib/site-view";
import { versionRoot } from "@/lib/site/addresses";

import { FilesList } from "./files-list";
import { SectionTitle } from "./section-title";

// The period of the tile chart.
const TILE_PERIOD = "30d" as const;

/** The empty "Shared with me": there is nothing to set up here, only to wait for. */
function NothingShared(): React.JSX.Element {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-24 text-center text-sm text-muted-foreground">
      <Users aria-hidden className="size-7" strokeWidth={1.75} />
      <p className="text-base font-semibold text-foreground">
        <Trans>Nothing shared with you yet</Trans>
      </p>
      <p className="max-w-[36ch]">
        <Trans>When someone gives you access to their project, it appears here.</Trans>
      </p>
    </div>
  );
}

/**
 * One of the three project lists, for the pages that have already checked who is asking.
 * Where a person with no project at all has no lists, the address leads where the side
 * menu does.
 */
export async function FilesSectionView({
  userId,
  section,
}: {
  userId: string;
  section: FilesSection;
}): Promise<React.JSX.Element> {
  const everyProject = await listedProjects(userId);
  const state = { hasProjects: everyProject.length > 0 };
  if (!showsFiles(state)) redirect(landingPath(state));

  const projects = projectsOf(everyProject, section);
  if (projects.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 pt-8 pb-10">
        <SectionTitle section={section} />
        {section === "shared" ? <NothingShared /> : <NoProjects />}
      </main>
    );
  }

  const ids = projects.map((p) => p.id);
  const view = asSiteView((await cookies()).get(SITE_VIEW_COOKIE)?.value);
  // The domains the sites are actually served on, not every connected one.
  const [series, domains, newLeads] = await Promise.all([
    visitorSeriesByProject(ids, TILE_PERIOD),
    servingDomains(ids),
    unreadCountsByProject(ids),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 pt-8 pb-10">
      <FilesList
        section={section}
        projects={forOverview(projects, domains, newLeads, versionRoot)}
        series={series}
        initialView={view}
        now={new Date().toISOString()}
      />
    </main>
  );
}
