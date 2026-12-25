import { NextResponse } from "next/server";

import { PASSWORD_MIN_LENGTH } from "@/lib/publish/projects-access";

import { projectForRequest } from "@/lib/projects/http";
import { decryptPassword, setProjectPassword, type PasswordChange } from "@/lib/visibility/password";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** The change the body asks for, or null when it is neither "off" nor "on with a value". */
function readChange(body: unknown): PasswordChange | null {
  if (typeof body !== "object" || body === null || !("on" in body)) return null;
  if (body.on === false) return { on: false };
  if (body.on !== true || !("password" in body) || typeof body.password !== "string") return null;
  return { on: true, password: body.password };
}

/**
 * Switch the project's password or set a new one. The panel's owner
 * alone — never an agent. The
 * answer carries the value back for the owner to see and copy.
 */
export async function PUT(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    body = null;
  }
  const change = readChange(body);
  if (change === null) return NextResponse.json({ error: "Invalid request body.", code: "invalid" }, { status: 400 });
  const saved = await setProjectPassword(reach.project, change);
  if (saved === "too_short") {
    return NextResponse.json({ code: "too_short", min: PASSWORD_MIN_LENGTH }, { status: 400 });
  }
  if (saved === null) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json({ on: saved.passwordOn, password: decryptPassword(saved.passwordCipher) });
}
