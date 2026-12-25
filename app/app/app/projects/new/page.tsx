import { redirectIfBanned } from "@/lib/admin/panel-gate";
import { Trans } from "@lingui/react/macro";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { newProject } from "@/extensions/new-project";
import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { panelAddressHost, SITE_PATH_SEGMENT, sitesDomain } from "@/lib/site/addresses";
import { getRequestSession } from "@/lib/auth-request";
import { listedProjects } from "@/lib/projects/listed";
import { FILES_PATH, landingPath, showsFiles } from "@/lib/panel/menu";
import { projectQuota } from "@/lib/limits";

import { CreateProjectForm } from "./create-project-form";

/**
 * Create-project screen; passes the base domain so the form can preview the address.
 *
 * With all the projects an account may have in use the form is not rendered at all: the
 * page is reachable by a kept link, and offering a form whose submit is refused would have
 * the owner type a name to be told no. The same limit meets a project that starts from existing
 * content, which is why the ceiling is asked before the content is.
 */
export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  // Pages render in parallel with their layout, so the guard cannot be inherited.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  await redirectIfBanned(session.user.id);
  await initOwnerLingui();

  const sites = await projectQuota(session.user.id);
  const source = sites.allowed ? await newProject.source(await searchParams) : null;

  // A person with no project has no "Home", so no way to this screen from it: they
  // create through the agent. A project that starts from existing content does not come
  // from the list, so it still arrives here.
  const projects = await listedProjects(session.user.id);
  if (source === null && !showsFiles({ hasProjects: projects.length > 0 })) {
    redirect(landingPath({ hasProjects: false }));
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 p-8">
      <p className="flex items-center gap-2 text-base text-muted-foreground">
        <Link href={FILES_PATH} className="transition-colors hover:text-foreground">
          <Trans>Home</Trans>
        </Link>
        <span aria-hidden className="text-border">
          /
        </span>
        <span className="font-medium text-foreground">
          <Trans>Create file</Trans>
        </span>
      </p>
      <h1 className="mt-4 mb-6 text-2xl font-semibold">
        <Trans>Create file</Trans>
      </h1>
      {sites.allowed ? (
        <CreateProjectForm
          baseDomain={sitesDomain()}
          addressPrefix={`${panelAddressHost()}/${SITE_PATH_SEGMENT.project}/`}
          source={source}
          ownEmail={session.user.email}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          <Trans>
            {sites.used} of {sites.limit} projects are in use — that is as many as an account
            may have. The projects you have keep working and can still be published to.
          </Trans>
        </p>
      )}
    </main>
  );
}
