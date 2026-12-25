// What the access block shows: one read for the panel's Settings tab,
// the project page before the first publish and the menu's access window, so the two
// places that "show the same thing and change together" are built from one answer.

import {
  parseGeneralAccess,
  parseLinkRole,
  type GeneralAccess,
  type LinkRole,

} from "@/lib/publish/projects-access";

import { projectAddressUrl } from "@/lib/notifications/links";
import { decryptPassword } from "@/lib/visibility/password";

import { listInvites, projectPeople, type PendingInvite, type ProjectMember } from "./access";
import { hasPendingRequest, listPendingRequests, type PendingRequest } from "./access-requests";
import type { Project } from "./repo";
import { isOwner, type ProjectRole } from "./roles";

/** The block as its reader is allowed to see it. */
export interface AccessBlock {
  role: ProjectRole;
  owner: Omit<ProjectMember, "role">;
  members: ProjectMember[];
  invites: PendingInvite[];
  // Undecided requests — the owner's to decide, so empty for everyone else.
  requests: PendingRequest[];
  access: GeneralAccess;
  linkRole: LinkRole;
  indexing: boolean;
  passwordOn: boolean;
  // The stored password in the clear, for its owner to see and copy; null for
  // everyone else, and when none was ever set.
  password: string | null;
  // The address "Copy link" hands over: the project's, whatever the access.
  link: string;
  // Whether the reader already asked for more and nobody answered yet.
  requestPending: boolean;
}

/** Read the block for a reader with this role. */
export async function loadAccessBlock(
  target: Project,
  role: ProjectRole,
  viewerId: string,
): Promise<AccessBlock> {
  const owning = isOwner(role);
  const [people, invites, requests, requestPending] = await Promise.all([
    projectPeople(target),
    listInvites(target.id),
    owning ? listPendingRequests(target.id) : Promise.resolve([]),
    owning ? Promise.resolve(false) : hasPendingRequest(target.id, viewerId),
  ]);
  return {
    role,
    owner: people.owner,
    members: people.members,
    invites,
    requests,
    // The columns are free text; a value this build does not know reads as the
    // closed default rather than as an open project.
    access: parseGeneralAccess(target.generalAccess) ?? "invited",
    linkRole: parseLinkRole(target.linkRole) ?? "view",
    indexing: target.indexing,
    passwordOn: target.passwordOn,
    password: owning ? decryptPassword(target.passwordCipher) : null,
    link: projectAddressUrl(target.slug),
    requestPending,
  };
}

