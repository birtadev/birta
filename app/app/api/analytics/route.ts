import { bannedRefusal } from "@/lib/admin/refusals";
import { NextResponse } from "next/server";

import { asPeriod, visitorSeriesByProject } from "@/lib/analytics/repo";
import { resolveOwnerId } from "@/lib/owner";
import { listProjects } from "@/lib/projects/repo";

/**
 * Visitor series across the projects the caller works with, one entry per project — the
 * dashboard home chart. Scoped to the caller (session), which includes the projects shared
 * with them — the same list the dashboard draws rows for.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const ownerId = await resolveOwnerId(req);
  if (!ownerId) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const banned = await bannedRefusal(ownerId);
  if (banned) return banned;

  const period = asPeriod(new URL(req.url).searchParams.get("period"));
  // The list first, because "which projects" is now its answer rather than a
  // predicate the series query can carry on its own.
  const projects = await listProjects(ownerId);
  const series = await visitorSeriesByProject(projects.map((p) => p.id), period);

  return NextResponse.json({ period, series });
}
