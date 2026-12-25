import { NextResponse } from "next/server";

import { ownerOnlyMessage, roleInvalidMessage } from "@/lib/publish";
import { parseMemberRole } from "@/lib/publish/projects-access";

import { revokeAccess } from "@/lib/projects/access";
import { setMemberRole } from "@/lib/projects/invites";
import { projectForRequest } from "@/lib/projects/http";

interface RouteContext {
  params: Promise<{ slug: string; userId: string }>;
}

/**
 * Take a person's access to the project away — one endpoint for
 * both moves, because they are the same move: the owner revoking someone, and a
 * member leaving a project they were let into. What they did stays part of the
 * project; the project simply stops being theirs to open.
 *
 * Session only, like sharing: no agent revokes access or leaves a project.
 */
export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug, userId } = await ctx.params;
  const reach = await projectForRequest(req, slug);
  if ("response" in reach) return reach.response;

  // A member may only remove themselves. Refused as an owner-only action rather than
  // as a missing row: they can see the project and the other people in it, so
  // pretending nothing is there would be misleading.
  const leavingSelf = reach.actor.userId === userId;
  if (reach.role !== "owner" && !leavingSelf) {
    return NextResponse.json({ error: ownerOnlyMessage(), code: "owner_only" }, { status: 403 });
  }
  // Nobody removes the owner: their access is the project itself.
  if (userId === reach.project.userId) {
    return NextResponse.json(
      { error: "The project's owner cannot be removed from it.", code: "owner_stays" },
      { status: 409 },
    );
  }

  const revoked = await revokeAccess(reach.project.id, userId);
  if (!revoked) {
    return NextResponse.json(
      { error: "That person does not have access to this project.", code: "no_access" },
      { status: 404 },
    );
  }
  return NextResponse.json({ status: "revoked", left: leavingSelf });
}

/** Change one member's role from the panel's access list. The owner's alone. */
export async function PATCH(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug, userId } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    body = null;
  }
  const role = parseMemberRole(typeof body === "object" && body !== null && "role" in body ? body.role : null);
  if (role === null) {
    return NextResponse.json({ error: roleInvalidMessage(), code: "invalid_role" }, { status: 400 });
  }
  if (!(await setMemberRole(reach.project.id, userId, role))) {
    return NextResponse.json(
      { error: "That person does not have access to this project.", code: "no_access" },
      { status: 404 },
    );
  }
  return NextResponse.json({ role });
}
