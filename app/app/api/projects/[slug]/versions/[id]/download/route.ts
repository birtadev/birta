import { NextResponse } from "next/server";

import { zipSync } from "fflate";

import { logger } from "@/lib/logger";
import { captureVersionSourceDownloaded } from "@/lib/product-events/events";
import { collectVersionArchive, versionTarget } from "@/lib/projects/files";
import { projectForRequest } from "@/lib/projects/http";
import { findVersionInHistory } from "@/lib/projects/repo";

interface RouteContext {
  params: Promise<{ slug: string; id: string }>;
}

/**
 * Download a stored version's sources as one zip — for a version
 * published as one set that is the very set the address serves. Addressed by the
 * version id (the preview token) while the version is still in the visible
 * history. Read-only — the history, numbers and active version stay untouched.
 * Reached from the admin panel (session), by the
 * project's owner and by the people it is shared with — the version
 * history is theirs to read.
 */
export async function GET(req: Request, ctx: RouteContext): Promise<NextResponse> {
  // Same non-probing rule as publish: unknown, foreign and revoked answer alike.
  const { slug, id } = await ctx.params;
  const reach = await projectForRequest(req, slug);
  if ("response" in reach) return reach.response;
  const { project } = reach;

  // Same availability boundary as rollback: versions that left the
  // history window are not served, even though their preview keeps working.
  const target = await findVersionInHistory(project.id, project.activePublicationId, id);
  if (!target) {
    return NextResponse.json(
      { error: "No such version in this project's history. List the versions to pick one." },
      { status: 404 },
    );
  }

  let archive: Uint8Array<ArrayBuffer>;
  try {
    // The version's sources: for a version published as one set that
    // is the same as what the address serves.
    const files = await collectVersionArchive(versionTarget(project, target));
    // A stored version always has files (publish writes them before the row
    // becomes reachable) — an empty snapshot means storage is broken.
    if (Object.keys(files).length === 0) {
      throw new Error(`Version snapshot "${target.token}" has no files`);
    }
    // Copy into a fresh ArrayBuffer-backed view — Response's BodyInit rejects
    // fflate's ArrayBufferLike-typed output.
    archive = new Uint8Array(zipSync(files));
  } catch (e: unknown) {
    // Generic message so we don't leak bucket names or driver internals.
    logger.error("download.storage_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return NextResponse.json({ error: "Storage error — please try again." }, { status: 500 });
  }

  // Reported once the archive exists: a storage failure above is not a download.
  captureVersionSourceDownloaded(reach.actor);

  // The archive is named by the address, not the free-form project name:
  // an address is a constrained DNS label, so the filename needs no escaping.
  return new NextResponse(archive, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${project.slug}-v${target.version}.zip"`,
    },
  });
}
