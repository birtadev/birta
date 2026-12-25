import { NextResponse } from "next/server";

import { createRejectionMessage } from "@/lib/publish";

import { getS3Config } from "@/lib/config";
import { projectAddress } from "@/lib/site/addresses";
import { uniqueViolationConstraint } from "@/lib/db/errors";
import { deleteDomainForProject } from "@/lib/domains/repo";
import { deleteLeadsForProject } from "@/lib/leads/lead-repo";
import { deleteFormsForProject } from "@/lib/leads/repo";
import { deleteThreadsForProject } from "@/lib/review/writes";
import { events } from "@/extensions/events";
import {
  captureProjectDeleted,
  captureProjectRenamed,
} from "@/lib/product-events/events";
import { projectForRequest } from "@/lib/projects/http";
import { checkProjectIcon, checkProjectName } from "@/lib/projects/name";
import {
  markStorageCleared,
  NAME_CONSTRAINT,
  renameProject,
  softDeleteProject,
} from "@/lib/projects/repo";
import { deleteByPrefix, getS3Client } from "@/lib/s3";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** Extract a trimmed string field from a parsed JSON body, or null. */
function readText(body: unknown, key: string): string | null {
  if (typeof body !== "object" || body === null || !(key in body)) return null;
  const value: unknown = Reflect.get(body, key);
  return typeof value === "string" ? value.trim() : null;
}

/**
 * Rename a project: only the owner-facing label changes — the address,
 * the published site and every link already handed out stay as they are. The caller
 * is the signed-in person in the panel, and a project's members rename it as its
 * owner does.
 */
export async function PATCH(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { need: "edit", change: true });
  if ("response" in reach) return reach.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  // A rename may carry the name, the icon or both; one of them is needed.
  const name = readText(body, "name");
  const icon = readText(body, "icon");
  if (name === null && icon === null) {
    return NextResponse.json({ error: "Name is required." }, { status: 400 });
  }
  const nameCheck = name === null ? null : checkProjectName(name);
  if (nameCheck !== null && !nameCheck.ok) {
    return NextResponse.json(
      { error: createRejectionMessage(nameCheck.reason), code: nameCheck.reason },
      { status: 400 },
    );
  }
  if (icon !== null && !checkProjectIcon(icon).ok) {
    return NextResponse.json(
      { error: createRejectionMessage("icon_invalid"), code: "icon_invalid" },
      { status: 400 },
    );
  }

  try {
    const renamed = await renameProject(reach.project.id, {
      ...(name === null ? {} : { name }),
      ...(icon === null ? {} : { icon }),
    });
    // The row was resolved a moment ago; it is only gone if it was deleted in between.
    if (!renamed) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    captureProjectRenamed(reach.actor);
    return NextResponse.json({
      name: renamed.name,
      icon: renamed.icon,
      slug: renamed.slug,
      address: projectAddress(renamed.slug),
    });
  } catch (e: unknown) {
    if (uniqueViolationConstraint(e) === NAME_CONSTRAINT) {
      // Names are unique inside the account the project belongs to, so a member
      // collides with names they cannot see — the refusal has to say whose they are.
      const code = reach.role === "owner" ? "name_taken" : "name_taken_by_owner";
      return NextResponse.json({ error: createRejectionMessage(code), code }, { status: 409 });
    }
    throw e;
  }
}

/**
 * Delete the project: freeze the address (soft-delete) and drop its served files so
 * it stops opening. Sources stay archived. The project's owner only and
 * only from the panel — the one irreversible action no agent performs (mission).
 * It disappears for its members too: every lookup filters deleted projects out.
 */
export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true });
  if ("response" in reach) return reach.response;

  const deleted = await softDeleteProject(reach.project.id);
  if (!deleted) return NextResponse.json({ error: "Project not found." }, { status: 404 });

  // Reported off the frozen row: whether a site was ever live is the one thing the
  // cleanup below is about to make unanswerable.
  captureProjectDeleted(reach.actor.userId, {
    wasPublished: deleted.activePublicationId !== null,
  });
  events.ownerChanged(reach.project.userId, { kind: "projects" });

  // Free any connected domain: the project row stays (soft-delete), so the FK
  // cascade never fires — drop it here so the domain stops serving and is
  // available to connect again.
  await deleteDomainForProject(deleted.id);

  // Same reason: the soft-deleted row never fires the FK cascade, and a deleted
  // project's declared forms and received leads must go with it.
  await deleteFormsForProject(deleted.id);
  await deleteLeadsForProject(deleted.id);
  // And its review threads, which are the project's rather than any version's.
  await deleteThreadsForProject(deleted.id);

  // Freeze first (above) so the address can't be reclaimed even if storage cleanup
  // fails; then drop both the served files and the archived sources. Only after both
  // are gone may the owner take the address back for a new project.
  const s3 = getS3Config();
  // The stored address, not the request's: the row is what storage was keyed by.
  const prefix = `${deleted.slug}/`;
  await deleteByPrefix(getS3Client(s3, s3.S3_BUCKET), prefix);
  await deleteByPrefix(getS3Client(s3, s3.S3_SOURCES_BUCKET), prefix);
  await markStorageCleared(deleted.id);

  return NextResponse.json({ status: "deleted" });
}
