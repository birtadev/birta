import { NextResponse } from "next/server";

import { roleInvalidMessage } from "@/lib/publish";
import { parseMemberRole } from "@/lib/publish/projects-access";

import { projectForRequest } from "@/lib/projects/http";
import { revokeInvite, setInviteRole } from "@/lib/projects/invites";

interface RouteContext {
  params: Promise<{ slug: string; inviteId: string }>;
}

/** The answer for an invitation that is not there — revoked, redeemed or never sent. */
function noSuchInvite(): NextResponse {
  return NextResponse.json({ error: "That invitation is no longer pending.", code: "no_invite" }, { status: 404 });
}

/** Change a pending invitation's role from the panel's access list. */
export async function PATCH(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug, inviteId } = await ctx.params;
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
  if (!(await setInviteRole(reach.project.id, inviteId, role))) return noSuchInvite();
  return NextResponse.json({ role });
}

/** Withdraw a pending invitation: signing in with that email then gives nothing. */
export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug, inviteId } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true });
  if ("response" in reach) return reach.response;
  if (!(await revokeInvite(reach.project.id, inviteId))) return noSuchInvite();
  return NextResponse.json({ status: "revoked" });
}
