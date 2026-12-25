// What each role may do in a project — the rows of the matrix as
// predicates, so every surface asks "may this role do that" instead of comparing role
// names itself. Kept pure: no I/O, no config, importable from anywhere.

import type { LinkRole, MemberRole } from "@/lib/publish/projects-access";

/** How a signed-in account stands in a project: its creator, or a member with a role. */
export type ProjectRole = "owner" | MemberRole;

/**
 * Whoever is looking at the project right now: a project role, or the role by link of
 * someone who opened it through general access without being a member.
 */
export type ViewerRole = ProjectRole | LinkRole;

/** Upload, edit, discard and publish the draft, roll back, rename, forms. */
export function canEditContent(role: ViewerRole | null): boolean {
  return role === "owner" || role === "edit";
}

/** Read threads and leave remarks and replies. */
export function canComment(role: ViewerRole | null): boolean {
  return role === "owner" || role === "edit" || role === "comment";
}

/** Mark a thread resolved and take the mark off. */
export function canResolve(role: ViewerRole | null): boolean {
  return canEditContent(role);
}

/** Call the built-in agent into a thread by mentioning it. */
export function canMention(role: ViewerRole | null): boolean {
  return canEditContent(role);
}

/** Invite, change roles, decide requests, general access, password, indexing, domain. */
export function isOwner(role: ViewerRole | null): boolean {
  return role === "owner";
}

/**
 * Whether the menu shows at all: to everyone who may comment, and to a
 * signed-in viewer — who gets only "Comment", which asks for access. A guest who may
 * only view sees the site exactly as a visitor does.
 */
export function canSeeMenu(role: ViewerRole | null, signedIn: boolean): boolean {
  if (role === null) return false;
  return canComment(role) || signedIn;
}
