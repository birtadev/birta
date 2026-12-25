import { NextResponse } from "next/server";

import { asPeriod, visitorSeries } from "@/lib/analytics/repo";
import { projectForRequest } from "@/lib/projects/http";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/**
 * Daily visitor counts and the period total for a project, open to its
 * owner and to the people it is shared with. A project that is missing or
 * out of the caller's reach gets the same 404, so the endpoint can't probe others'
 * projects.
 */
export async function GET(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit" });
  if ("response" in reach) return reach.response;
  const { project } = reach;

  const period = asPeriod(new URL(req.url).searchParams.get("period"));
  const { points, total } = await visitorSeries(project.id, period);

  return NextResponse.json({
    period,
    points,
    total,
    hasPublication: project.activePublicationId !== null,
  });
}
