// Shared building blocks for the online MCP tools: the plain
// tool-result shape tests assert on, its MCP envelope wrapper, and the access-scoped
// project lookup every tool starts from. Kept separate so the per-concern tool
// modules (project, version, file) don't import each other.

import { ownerOnlyMessage, roleTooLowMessage } from "@/lib/publish";

import { projectForUser } from "@/lib/projects/access";
import {
  draftBuiltElsewhereText,
  noSuchProjectText,
} from "@/lib/projects/refusals";
import type { Project } from "@/lib/projects/repo";
import { canEditContent, type ProjectRole } from "@/lib/projects/roles";

// Tool result before the MCP content envelope; tests assert on this directly.
export interface ToolText {
  text: string;
  isError: boolean;
}

/** Wrap plain tool text into the MCP content envelope. */
export function asContent(result: ToolText): {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
} {
  return {
    content: [{ type: "text", text: result.text }],
    ...(result.isError ? { isError: true } : {}),
  };
}

/** The shared refusal for an address that resolves to nothing, as tool text. */
export async function noSuchProject(ownerId: string, given: string): Promise<ToolText> {
  return { text: await noSuchProjectText(ownerId, given), isError: true };
}

/** The same refusal for a draft that was uploaded with a build. */
export function draftBuiltElsewhereRefusal(version: number): ToolText {
  return { text: draftBuiltElsewhereText(version), isError: true };
}

/**
 * The project this connection may work on, by address; null for unknown, foreign and
 * revoked alike (a member's tools reach a shared project exactly as the
 * owner's do). A pasted address with stray whitespace still resolves — the lookup
 * trims it, so every surface behaves the same way here.
 *
 * The role is not returned: this is the lookup for everything a member may do as the
 * owner does — versions, publishing, forms, leads, stats. Anything that changes a
 * project's SETTINGS starts from `ownedProject` below instead.
 */
export async function reachableProject(ownerId: string, slug: string): Promise<Project | null> {
  const hit = await projectForUser(ownerId, slug);
  return hit?.project ?? null;
}

/**
 * The project this call may CHANGE, or the refusal to answer with. Unknown,
 * foreign and revoked read alike (non-probing); a member gets the owner-only wording
 * instead, because they can see the project and pretending it is not there would send
 * them hunting for the wrong problem.
 *
 * Every changing tool starts here, before it looks at its own arguments: coaching a
 * member to fix an email list for an operation they will never be allowed to run is
 * worse than telling them straight away whose it is.
 */
export async function ownedProject(
  ownerId: string,
  slug: string,
): Promise<{ project: Project } | { refusal: ToolText }> {
  const hit = await projectForUser(ownerId, slug);
  if (!hit) return { refusal: await noSuchProject(ownerId, slug) };
  if (hit.role !== "owner") return { refusal: { text: ownerOnlyMessage(), isError: true } };
  return { project: hit.project };
}

/**
 * The project this call may change the content of, or the refusal: a
 * "Comment" or "View" member's agent reads the project and is told plainly that the
 * role does not reach further and who hands out roles.
 */
export async function editableProject(
  ownerId: string,
  slug: string,
): Promise<{ project: Project; role: ProjectRole } | { refusal: ToolText }> {
  const hit = await projectForUser(ownerId, slug);
  if (!hit) return { refusal: await noSuchProject(ownerId, slug) };
  if (!canEditContent(hit.role)) return { refusal: { text: roleTooLowMessage(), isError: true } };
  return { project: hit.project, role: hit.role };
}
