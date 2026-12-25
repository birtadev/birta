import { NextResponse } from "next/server";

import { roleInvalidMessage } from "@/lib/publish";
import { parseMemberRole } from "@/lib/publish/projects-access";

import { decideRequest } from "@/lib/projects/access-requests";
import { projectForRequest } from "@/lib/projects/http";

interface RouteContext {
  params: Promise<{ slug: string; id: string }>;
}

/**
 * Grant a request for access with a role, or decline it — the owner's
 * "Grant (role)" and "Decline" in the access block. The person hears the answer by email.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug, id } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    body = null;
  }
  const record = typeof body === "object" && body !== null ? body : {};
  const declined = "decision" in record && record.decision === "decline";
  const role = declined ? null : parseMemberRole("role" in record ? record.role : null);
  if (!declined && role === null) {
    return NextResponse.json({ error: roleInvalidMessage(), code: "invalid_role" }, { status: 400 });
  }
  const decided = await decideRequest(reach.project, id, role === null ? "decline" : { grant: role });
  if (!decided) {
    return NextResponse.json(
      { error: "That request was already answered.", code: "no_request" },
      { status: 404 },
    );
  }
  return NextResponse.json({ status: role === null ? "declined" : "granted" });
}
