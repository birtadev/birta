import { NextResponse } from "next/server";

import { notFound, requireAdminApi } from "@/lib/admin/api-guard";
import { banAccount, liftBan } from "@/lib/admin/ban";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Ban the account; a repeat answers with the state as it is. */
export async function PUT(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  const outcome = await banAccount(id, admin.email);
  if (outcome.kind === "gone") return notFound();
  if (outcome.kind === "admin") return NextResponse.json({ error: "admin", code: "admin" }, { status: 409 });
  return NextResponse.json({ ok: true });
}

/** Lift the ban; lifting a lifted one is not an error. */
export async function DELETE(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  await liftBan(id);
  return NextResponse.json({ ok: true });
}
