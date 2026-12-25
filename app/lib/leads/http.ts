// The access guard of the lead routes: the boundary that keeps a project's
// leads out of the reach of anyone but the people who work on it.

import type { NextResponse } from "next/server";

import type { ActingOwner } from "@/lib/owner";
import { projectForRequest } from "@/lib/projects/http";
import type { Project } from "@/lib/projects/repo";

export type OwnedProject =
  // The owner rides along with the project: product analytics labels the action with
  // them.
  | { project: Project; owner: ActingOwner }
  | { response: NextResponse };

/**
 * The project the caller may work with, by address, or the refusal to answer with.
 * A thin naming of the shared boundary (lib/projects/http.ts): forms and leads are
 * open to a project's members as well as its owner, and this file keeps
 * the name the lead routes already call.
 */
export async function ownedProject(
  req: Request,
  slug: string,
  opts: { change?: boolean } = {},
): Promise<OwnedProject> {
  // Forms and leads are the editing roles'.
  const hit = await projectForRequest(req, slug, { ...opts, need: "edit" });
  if ("response" in hit) return { response: hit.response };
  return { project: hit.project, owner: hit.actor };
}
