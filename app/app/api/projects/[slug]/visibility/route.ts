import { NextResponse } from "next/server";

import { bodyValue, passwordRefusedMessage, projectAccessInvalidMessage, projectAccessSetMessage } from "@/lib/publish";
import { parseGeneralAccess, parseLinkRole } from "@/lib/publish/projects-access";

import { projectForRequest } from "@/lib/projects/http";
import { readGeneralAccessChange, setGeneralAccess } from "@/lib/visibility/general-access";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/**
 * Change the project's general access, role by link or indexing.
 * The owner's alone. A password in the body is refused rather than ignored: it is set
 * only in the access window, through its own route, and a caller silently ignored
 * would report it as set.
 */
export async function PUT(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    return NextResponse.json({ error: projectAccessInvalidMessage(), code: "invalid" }, { status: 400 });
  }
  if (bodyValue(body, "password") !== undefined) {
    return NextResponse.json({ error: passwordRefusedMessage(), code: "password_owner_only" }, { status: 400 });
  }
  const change = readGeneralAccessChange({
    access: bodyValue(body, "access"),
    linkRole: bodyValue(body, "linkRole"),
    indexing: bodyValue(body, "indexing"),
  });
  if (change === "invalid") {
    return NextResponse.json({ error: projectAccessInvalidMessage(), code: "invalid" }, { status: 400 });
  }
  const saved = await setGeneralAccess(reach.project, change);
  if (saved === null) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  // Read back from the stored row: the columns are free text, narrowed for the answer.
  const access = parseGeneralAccess(saved.generalAccess) ?? "invited";
  const linkRole = parseLinkRole(saved.linkRole) ?? "view";
  return NextResponse.json({
    access,
    linkRole,
    indexing: saved.indexing,
    passwordOn: saved.passwordOn,
    message: projectAccessSetMessage(saved.name, access, linkRole, saved.indexing, saved.passwordOn),
  });
}
