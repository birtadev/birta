import { panelPath } from "@/lib/panel/path";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { redirectIfBanned } from "@/lib/admin/panel-gate";
import { isProjectBlocked } from "@/lib/admin/state";
import { getRequestSession } from "@/lib/auth-request";
import { projectForUser, type ProjectWithRole } from "@/lib/projects/access";
import { canEditContent } from "@/lib/projects/roles";

/** The project, how the reader reaches it, and who the reader is. */
export type GuardedProject = ProjectWithRole & { viewerId: string; blocked: boolean };

/**
 * Resolve the project for a tab page or the shared layout, together with how the
 * signed-in person reaches it — its owner, or someone it was shared with.
 * A missing, foreign or no-longer-shared project 404s alike (non-probing).
 *
 * Request-scoped `cache` so the layout and the page share one lookup; every page
 * still calls this itself — layouts do not re-run on soft navigation, so they cannot
 * carry the guard.
 */
export const requireProject = cache(async (slug: string): Promise<GuardedProject> => {
  const session = await getRequestSession();
  if (!session) notFound();
  await redirectIfBanned(session.user.id);
  const hit = await projectForUser(session.user.id, slug);
  if (!hit) notFound();
  // Its own block or its owner's ban: the page shows it and goes read-only.
  return { ...hit, viewerId: session.user.id, blocked: await isProjectBlocked(hit.project) };
});

/**
 * Same guard for the Versions/Settings tabs, which exist only once the site is
 * live — before the first publish there is no tab bar, so the route bounces
 * back to the project page.
 */
export async function requireLiveProject(slug: string): Promise<GuardedProject> {
  const hit = await requireProject(slug);
  if (hit.project.activePublicationId === null) redirect(panelPath(`/projects/${hit.project.slug}`));
  return hit;
}

/**
 * The guard for the tabs only the editing roles have — forms and leads.
 * A "Comment" or "View" member gets the same 404 as a stranger: the tab does not
 * exist for them, and saying "not for your role" would only describe a page they
 * cannot reach from the tab bar anyway.
 */
export async function requireEditableProject(slug: string): Promise<GuardedProject> {
  const hit = await requireLiveProject(slug);
  if (!canEditContent(hit.role)) notFound();
  return hit;
}
