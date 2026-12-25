import { NextResponse } from "next/server";

import { noSuchLeadMessage } from "@/lib/publish";

import { ownedProject } from "@/lib/leads/http";
import { removeLead } from "@/lib/leads/received";

interface RouteContext {
  params: Promise<{ slug: string; id: string }>;
}

/** The 404 for a lead this project never received; the code tells it from a missing project. */
function noSuchLead(id: string): NextResponse {
  return NextResponse.json({ error: noSuchLeadMessage(id), code: "no_such_lead" }, { status: 404 });
}

/**
 * Delete one lead for good. An irreversible deletion is the owner's own action, the same
 * rule that governs deleting a project.
 */
export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug, id } = await ctx.params;
  const resolved = await ownedProject(req, slug, { change: true });
  if ("response" in resolved) return resolved.response;

  if (!(await removeLead(resolved.project.id, id))) return noSuchLead(id);
  return NextResponse.json({ status: "deleted" });
}
