import { NextResponse } from "next/server";

import { captureVersionRolledBack } from "@/lib/product-events/events";
import { projectForRequest } from "@/lib/projects/http";
import { performRollback } from "@/lib/publish/rollback";

interface RouteContext {
  params: Promise<{ slug: string; id: string }>;
}

/**
 * Roll the project address back to a stored version through the
 * shared rollback pipeline every surface goes through: the version's files
 * become the live site, the history stays untouched, only the active pointer
 * moves. The target is named by its number or by its token.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  // Same non-probing rule as publish: unknown, foreign and revoked answer alike.
  const { slug, id } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit", change: true });
  if ("response" in reach) return reach.response;
  const { project } = reach;

  const outcome = await performRollback(project, id);
  switch (outcome.kind) {
    case "no-such-version":
      return NextResponse.json(
        { error: "No such version in this project's history. List the versions to pick one." },
        { status: 404 },
      );
    case "already-live":
      return NextResponse.json(
        { error: "This version is already live — nothing to roll back." },
        { status: 400 },
      );
    case "storage-failed":
      return NextResponse.json({ error: "Storage error — please try again." }, { status: 500 });
    case "activate-failed":
      return NextResponse.json(
        { error: "Could not finish the rollback — please try again." },
        { status: 500 },
      );
    case "rolled-back":
      captureVersionRolledBack(reach.actor);
      return NextResponse.json({
        status: "rolled-back",
        version: outcome.version,
        url: outcome.url,
      });
  }
}
