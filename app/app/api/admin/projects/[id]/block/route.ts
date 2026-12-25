import { NextResponse } from "next/server";

import { requireAdminApi } from "@/lib/admin/api-guard";
import { blockProject, unblockProject } from "@/lib/admin/block";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Block the project. A project its owner deleted meanwhile answers like a
 * success: the record simply drops its row.
 */
export async function PUT(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  await blockProject(id, admin.email);
  return NextResponse.json({ ok: true });
}

/** Lift the project's own block; no mail. */
export async function DELETE(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  await unblockProject(id);
  return NextResponse.json({ ok: true });
}
