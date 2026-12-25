import { NextResponse } from "next/server";

import {
  checkTag,
  normalizeTag,
  TAGS_MAX,
  tagRefusalMessage,
  type TagRefusalCode,
} from "@/lib/publish";

import { projectForRequest } from "@/lib/projects/http";
import { changeProjectTags, type TagChange } from "@/lib/projects/repo";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

function refused(code: TagRefusalCode, tags?: string[]): NextResponse {
  // A full project answers 409 with the tags it holds now: the panel shows them in
  // place of what it last knew. A bad text is the caller's mistake: 400.
  return NextResponse.json(
    { error: tagRefusalMessage(code), code, ...(tags === undefined ? {} : { tags }) },
    { status: code === "too_many_tags" && tags !== undefined ? 409 : 400 },
  );
}

const goneResponse = (): NextResponse =>
  NextResponse.json({ error: "Project not found.", code: "no_such_project" }, { status: 404 });

/** Read `{ add: string }` or `{ remove: string }`, still as typed. */
async function readChange(req: Request): Promise<TagChange | null> {
  const body: unknown = await req.json().catch(() => null);
  if (typeof body !== "object" || body === null) return null;
  if ("add" in body && typeof body.add === "string") return { add: body.add };
  if ("remove" in body && typeof body.remove === "string") return { remove: body.remove };
  return null;
}

/**
 * One add or one removal — the panel's editor saves each as it
 * happens. Applied to what the project holds at that moment, so the answer is the
 * current set, other people's changes included.
 */
export async function PATCH(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit", change: true });
  if ("response" in reach) return reach.response;

  const change = await readChange(req);
  if (change === null) {
    return NextResponse.json({ error: "Pass add or remove: one tag text." }, { status: 400 });
  }
  let normalized: TagChange;
  if ("add" in change) {
    const tag = normalizeTag(change.add);
    const refusal = checkTag(tag);
    if (refusal !== null) return refused(refusal);
    normalized = { add: tag };
  } else {
    normalized = { remove: normalizeTag(change.remove) };
  }

  const outcome = await changeProjectTags(reach.project.id, normalized, TAGS_MAX);
  if (outcome.kind === "gone") return goneResponse();
  if (outcome.kind === "full") return refused("too_many_tags", outcome.tags);
  return NextResponse.json({ tags: outcome.tags });
}
