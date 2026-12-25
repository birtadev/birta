import { redirectIfBanned } from "@/lib/admin/panel-gate";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getRequestSession } from "@/lib/auth-request";
import { listedProjects } from "@/lib/projects/listed";
import { landingPath } from "@/lib/panel/menu";

/**
 * The panel root: not a page of its own, it sends the person to their
 * files when they have any, to the chat otherwise.
 */
export default async function AdminHome(): Promise<never> {
  // Pages render in parallel with their layout, so the guard cannot be inherited.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  await redirectIfBanned(session.user.id);

  const projects = await listedProjects(session.user.id);
  redirect(landingPath({ hasProjects: projects.length > 0 }));
}
