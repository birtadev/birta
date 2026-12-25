import { NextResponse } from "next/server";

import { projectForRequest } from "@/lib/projects/http";
import { decodeCursor, eventsPage } from "@/lib/projects/events";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/**
 * Older events for the project overview feed — the "Show earlier"
 * pagination. Access-scoped with the same non-probing 404 as the analytics route.
 */
export async function GET(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit" });
  if ("response" in reach) return reach.response;
  const { project } = reach;

  // A cursor that was ASKED for and cannot be read is refused rather than answered
  // with page one. Serving page one would look like success to the feed, which appends
  // what comes back: the ten rows already on screen arrive a second time, every key
  // collides, and the button hands back the same page for ever. That is what a tab
  // left open across a deploy holds — a cursor of a kind this build no longer knows.
  const asked = new URL(req.url).searchParams.get("before");
  const before = decodeCursor(asked);
  if (asked !== null && before === null) {
    return NextResponse.json({ error: "Unusable cursor.", code: "bad_cursor" }, { status: 400 });
  }
  return NextResponse.json(await eventsPage(project.id, before ?? undefined));
}
