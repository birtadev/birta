import { NextResponse } from "next/server";

import { notFound, requireAdminApi } from "@/lib/admin/api-guard";
import { issueInviteLink } from "@/lib/admin/invite-link";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Issue a new invite link, replacing the previous one; shown in this answer only. */
export async function POST(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  const outcome = await issueInviteLink(id, admin.email);
  if (outcome.kind !== "issued") return notFound();
  return NextResponse.json(
    { url: outcome.url, mailed: outcome.mailed, mailEnabled: outcome.mailEnabled },
    { headers: { "Cache-Control": "no-store" } },
  );
}
