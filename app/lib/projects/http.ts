// The access boundary as an HTTP answer. Every route that works on a
// project starts here, so "who may touch this project" is decided in one place and
// the three answers a caller can get — not signed in, cannot see it, cannot do this
// one thing — read the same way everywhere.

import { NextResponse } from "next/server";

import { ownerOnlyMessage, roleTooLowMessage } from "@/lib/publish";

import { bannedRefusal, projectBlockedResponse } from "@/lib/admin/refusals";
import { isProjectBlocked } from "@/lib/admin/state";
import { resolveOwner, type ActingOwner } from "@/lib/owner";

import { projectForUser, type ProjectRole } from "./access";
import { canEditContent } from "./roles";
import { noSuchProjectText } from "./refusals";
import type { Project } from "./repo";

export type RequestedProject =
  // The caller rides along with the project: product analytics labels the action with
  // them. Their role says what they may do with it.
  | { project: Project; role: ProjectRole; actor: ActingOwner }
  | { response: NextResponse };

export interface ProjectRequestOptions {
  // Refuse a member: the few actions kept with the project's owner.
  ownerOnly?: boolean;
  // Refuse a member whose role does not edit: everything that
  // changes the project's content, forms, leads and stats.
  need?: "edit";
  // The action changes the project: refused while it is blocked. Reads,
  // deleting the project and removing a participant leave this off.
  change?: boolean;
}

/**
 * The project this request may work on, or the refusal to answer with.
 *
 * Unknown, foreign and revoked projects answer alike (404, non-probing) — the wording
 * inside is what differs, and `noSuchProjectText` owns that. A member reaching for an
 * owner-only action gets 403 rather than 404: they can see the project, so pretending
 * it does not exist would send them hunting for the wrong problem.
 */
export async function projectForRequest(
  req: Request,
  slug: string,
  opts: ProjectRequestOptions = {},
): Promise<RequestedProject> {
  const actor = await resolveOwner(req);
  if (actor === null) {
    return { response: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  }

  // A banned account does nothing at all.
  const banned = await bannedRefusal(actor.userId);
  if (banned) return { response: banned };

  const hit = await projectForUser(actor.userId, slug);
  if (!hit) {
    return {
      response: NextResponse.json(
        { error: await noSuchProjectText(actor.userId, slug), code: "no_such_project" },
        { status: 404 },
      ),
    };
  }

  if (opts.ownerOnly === true && hit.role !== "owner") {
    return {
      response: NextResponse.json(
        { error: ownerOnlyMessage(), code: "owner_only" },
        { status: 403 },
      ),
    };
  }

  if (opts.need === "edit" && !canEditContent(hit.role)) {
    return {
      response: NextResponse.json(
        { error: roleTooLowMessage(), code: "role_too_low" },
        { status: 403 },
      ),
    };
  }

  if (opts.change === true && (await isProjectBlocked(hit.project))) {
    return { response: projectBlockedResponse() };
  }

  return { project: hit.project, role: hit.role, actor };
}
