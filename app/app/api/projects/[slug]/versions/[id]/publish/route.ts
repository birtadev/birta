import { NextResponse } from "next/server";

import { nothingToPublishText, publishRejectionText } from "@/lib/publish";

import { events } from "@/extensions/events";
import { noteProjectAction } from "@/lib/product-events/owner";
import { projectAddressUrl } from "@/lib/notifications/links";
import {
  captureLimitHit,
  capturePublishFailed,
  captureVersionPublished,
} from "@/lib/product-events/events";
import { projectForRequest } from "@/lib/projects/http";
import { findVersionByRef } from "@/lib/projects/repo";
import { publishDraftTarget } from "@/lib/publish/draft";
import { checkDescription } from "@/lib/publish/validate";

interface RouteContext {
  params: Promise<{ slug: string; id: string }>;
}

/**
 * Publish the project's draft — the single moment the project address
 * starts serving something else, asked for on its own by whoever decided the work
 * is done. A refusal leaves the
 * draft exactly as it was, address and remarks included, and names everything in
 * the way at once.
 *
 * The version is named by its number or by its token.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  // Same non-probing rule as everywhere: unknown, foreign and revoked alike.
  const { slug, id } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit", change: true });
  if ("response" in reach) return reach.response;
  const { project, actor } = reach;

  // A blank note counts as not given, whatever the client sent: it must not
  // overwrite the note the draft already carries.
  const description = new URL(req.url).searchParams.get("description")?.trim() || null;
  if (description !== null) {
    const problem = checkDescription(description);
    if (problem !== null) return NextResponse.json({ error: problem }, { status: 400 });
  }

  const target = await findVersionByRef(project.id, id);
  if (!target) {
    // `id` is whatever the caller put in the path — a number or a token — so only a
    // real version number reaches the sentence.
    const asNumber = Number(id);
    return NextResponse.json(
      {
        error: nothingToPublishText(
          "no-such-version",
          Number.isInteger(asNumber) && asNumber > 0 ? asNumber : null,
        ),
      },
      { status: 404 },
    );
  }

  // Read before the publish moves the pointer: afterwards every publish of this
  // project looks like a repeat one.
  const firstPublish = project.activePublicationId === null;
  const outcome = await publishDraftTarget(project, target, description);
  switch (outcome.kind) {
    case "not-a-draft":
      return NextResponse.json(
        { error: nothingToPublishText("not-a-draft", target.version) },
        { status: 409 },
      );
    case "already-published":
      return NextResponse.json(
        { error: nothingToPublishText("already-published", target.version) },
        { status: 409 },
      );
    case "rejected":
      capturePublishFailed(actor, { reason: "rejected" });
      return NextResponse.json(
        {
          error: publishRejectionText(
            target.version,
            outcome.violations.map((violation) => violation.message),
          ),
          violations: outcome.violations,
        },
        { status: 400 },
      );
    case "over-space":
      capturePublishFailed(actor, { reason: "over_version_space" });
      captureLimitHit(actor, { limit: "project_storage" });
      return NextResponse.json({ error: outcome.message, code: "limit" }, { status: 422 });
    case "storage-failed":
      capturePublishFailed(actor, { reason: "storage_failed" });
      return NextResponse.json(
        { error: `Storage error — please try again. Draft version ${target.version} is unchanged.` },
        { status: 500 },
      );
    case "activate-failed":
      capturePublishFailed(actor, { reason: "activate_failed" });
      return NextResponse.json(
        { error: "Could not finish publishing — please try again." },
        { status: 500 },
      );
    case "published":
      captureVersionPublished(actor, {
        source: outcome.fromPackage ? "package" : "draft",
        firstPublish,
      });
      noteProjectAction(actor.userId, project.userId, { kind: "publication" });
      // The owner's activation: credited to the project's owner, whoever
      // pressed publish, and reported only the first time.
      events.versionPublished(project, actor.surface);
      return NextResponse.json({
        status: "published",
        version: outcome.version,
        url: outcome.url,
        previewUrl: outcome.previewUrl,
        // The project address, where the published site is reviewed.
        reviewUrl: projectAddressUrl(project.slug),
        warnings: outcome.warnings,
        rootLinks: outcome.rootLinks,
      });
  }
}
