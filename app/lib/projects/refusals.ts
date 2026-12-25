// The one refusal every surface uses when a project address resolves to nothing. Lives
// outside lib/mcp because the HTTP routes answer with the same sentence: the panel and the
// MCP must not word this differently.

import { accessRevokedMessage, noSuchProjectMessage, projectDeletedMessage } from "@/lib/publish";

import { accessRevoked, findAccessibleProjectByName } from "./access";
import { findDeletedProject } from "./deleted";

/**
 * Why the given project address matched nothing. Unknown and foreign addresses
 * answer alike (non-probing), with three exceptions that leak nothing: an address the
 * caller used to have access to and no longer does says so, the caller's own
 * deleted project says it was deleted, and a string
 * that is the NAME of a project they can reach names that project's address — the
 * mistake to expect, since every operation but create takes the address,
 * never the name.
 */
export async function noSuchProjectText(ownerId: string, given: string): Promise<string> {
  // First, because it is the one case where the caller knows the project exists:
  // telling them the address is unknown would send them hunting for a typo.
  if (await accessRevoked(ownerId, given)) return accessRevokedMessage(given.trim());

  const byName = await findAccessibleProjectByName(ownerId, given);
  if (!byName) {
    // After the name, so a live project with this name wins over a deleted one at this address.
    const deleted = await findDeletedProject(ownerId, given);
    return deleted ? projectDeletedMessage(deleted) : noSuchProjectMessage(given);
  }
  return (
    `"${given}" is a project name, not its address. Use "${byName.slug}" as the project — ` +
    "list_projects shows both."
  );
}

/**
 * Why a DRAFT that was uploaded with a build cannot be edited file by file: its site is
 * the built output, so a written file would never be served.
 * The way out is a fresh draft written as one set.
 */
export function draftBuiltElsewhereText(version: number): string {
  return (
    `Draft version ${version} was uploaded with a build, so its site is the built output and ` +
    "the sources sit beside it. A file written here would land outside the served set and never " +
    "reach the address the owner is looking at, so it is not changed file by file. Delete this " +
    "draft (delete_version) and create one from scratch (create_version without from_version), " +
    "then write or upload the whole site into it. Reading this version's sources (list_files, " +
    "read_file) still works."
  );
}
