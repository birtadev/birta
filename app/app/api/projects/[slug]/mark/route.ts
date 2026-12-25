import { NextResponse } from "next/server";

import { markSetMessage } from "@/lib/publish";

import { getCompanyConfig } from "@/lib/config";
import { projectForRequest } from "@/lib/projects/http";
import { setProjectMark } from "@/lib/projects/repo";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** Read a `show` boolean from the request body, or null if the body is unusable. */
async function readShow(req: Request): Promise<boolean | null> {
  const body: unknown = await req.json().catch(() => null);
  if (typeof body !== "object" || body === null || !("show" in body)) return null;
  return typeof body.show === "boolean" ? body.show : null;
}

/**
 * Show or hide the "made with Birta" mark on this site. An ordinary
 * project setting — but the project's OWNER only: a member acting inside a shared project
 * does not decide it.
 */
export async function PUT(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  const show = await readShow(req);
  if (show === null) {
    return NextResponse.json(
      { error: "Pass show: true to keep the branding on the site, or false to hide it." },
      { status: 400 },
    );
  }

  const updated = await setProjectMark(reach.project.id, !show);
  // The row was resolved a moment ago; it is only gone if it was deleted in between.
  if (!updated) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const shown = !updated.hideBadge;
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  return NextResponse.json({
    show: shown,
    message: markSetMessage(shown, COMPANY_PRODUCT_NAME),
  });
}
