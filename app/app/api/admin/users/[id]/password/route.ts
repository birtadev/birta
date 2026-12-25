import { NextResponse } from "next/server";

import { notFound, requireAdminApi } from "@/lib/admin/api-guard";
import { badRequest, jsonObject } from "@/lib/admin/http";
import { issuePassword, removePassword } from "@/lib/admin/password";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Issue a password, shown in this answer only. */
export async function POST(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  const body = await jsonObject(req);
  if (body === null || typeof body.replace !== "boolean") return badRequest();
  const outcome = await issuePassword(id, admin.email, body.replace);
  switch (outcome.kind) {
    case "gone":
      return notFound();
    case "confirm_replace":
      return NextResponse.json({ error: "confirm_replace", code: "confirm_replace" }, { status: 409 });
    case "issued":
      // The one place the password ever leaves the server; nothing may keep it.
      return NextResponse.json({ password: outcome.password }, { headers: { "Cache-Control": "no-store" } });
  }
}

/** Withdraw the password; withdrawing none is not an error. */
export async function DELETE(req: Request, ctx: RouteContext): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  await removePassword(id);
  return NextResponse.json({ ok: true });
}
