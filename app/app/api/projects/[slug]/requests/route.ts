import { NextResponse } from "next/server";

import { nextRole } from "@/lib/publish/projects-access";

import { requestAccess } from "@/lib/projects/access-requests";
import { projectForRequest } from "@/lib/projects/http";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/**
 * A member asks the owner for the next role up: "Request access" in
 * the access block. The answer says whether an email went out or one was already
 * waiting; 409 when there is nothing higher to ask for.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug);
  if ("response" in reach) return reach.response;
  if (reach.role === "owner") return NextResponse.json({ code: "owner" }, { status: 409 });
  const wanted = nextRole(reach.role);
  if (wanted === null) return NextResponse.json({ code: "top_role" }, { status: 409 });
  const status = await requestAccess(reach.project, reach.actor.userId, wanted, reach.role);
  return NextResponse.json({ status });
}
