import { NextResponse } from "next/server";
import { ownerOnlyMessage } from "@/lib/publish";

import { captureDraftDiscarded } from "@/lib/product-events/events";
import { projectForRequest } from "@/lib/projects/http";
import { findVersionByRef } from "@/lib/projects/repo";
import { deleteVersionRow } from "@/lib/publish/draft";

interface RouteContext {
  params: Promise<{ slug: string; id: string }>;
}

/**
 * Throw the draft away, or drop a published version out of the history.
 * Discarding a draft loses the edits and the remarks left on them and leaves the
 * live site exactly as it is; the number is not handed out again. The live version
 * is refused while it is live — roll back to another one first.
 *
 * Named by number or by token, like every other version operation.
 */
export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  // Same non-probing rule as everywhere: unknown, foreign and revoked alike.
  const { slug, id } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit", change: true });
  if ("response" in reach) return reach.response;
  const { project, actor, role } = reach;

  const target = await findVersionByRef(project.id, id);
  if (!target) {
    return NextResponse.json(
      { error: "No such version in this project. List the versions to see them." },
      { status: 404 },
    );
  }
  // Throwing a draft away is editing; dropping a published version out of the
  // history is the owner's alone.
  if (target.status !== "draft" && role !== "owner") {
    return NextResponse.json({ error: ownerOnlyMessage(), code: "owner_only" }, { status: 403 });
  }

  const outcome = await deleteVersionRow(project, target);
  switch (outcome.kind) {
    case "active":
      return NextResponse.json(
        {
          error:
            `Version ${target.version} is the live version and can't be deleted while active. ` +
            "Roll back to another version first, then delete it.",
        },
        { status: 409 },
      );
    case "failed":
      return NextResponse.json(
        { error: "Could not delete the version — please try again." },
        { status: 500 },
      );
    case "deleted":
      // Only a draft is work thrown away before it was ever published; removing a
      // published version from the history is not that.
      if (outcome.wasDraft) captureDraftDiscarded(actor);
      return NextResponse.json({
        status: "deleted",
        version: outcome.version,
        wasDraft: outcome.wasDraft,
      });
  }
}
