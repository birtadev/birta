// Resolving a version address to the version behind it.
//
// Its own module rather than a corner of repo.ts because it is the one place that
// decides whether an address names a version at all — the check every public surface
// leans on, and the reason a forged label cannot be told from one that never existed.

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { deletedVersion, project, publication } from "@/lib/db/schema";

import { isVersionRow, type Project, type VersionRow } from "./repo";
import { parseVersionAddress } from "./version-address";

/** A version and the live project it belongs to, as every caller here consumes it. */
type Resolved = { project: Project; version: VersionRow };

/** Resolve a version address to its version and live project, or null. */
export async function findPublicationByAddress(label: string): Promise<Resolved | null> {
  const parsed = parseVersionAddress(label);
  if (parsed === null) return null;
  return await findPublicationByToken(parsed.token);
}

/**
 * Resolve a version token to its version and live project, or null. Soft-deleted
 * projects are excluded — their versions must stop opening.
 */
export async function findPublicationByToken(token: string): Promise<Resolved | null> {
  const [row] = await getDb()
    .select({ project, publication })
    .from(publication)
    .innerJoin(project, eq(publication.projectId, project.id))
    .where(and(eq(publication.token, token), isNull(project.deletedAt)))
    .limit(1);
  if (!row || !isVersionRow(row.publication)) return null;
  return { project: row.project, version: row.publication };
}

/**
 * The live project a deleted version's address belonged to, or null:
 * what lets that address say "this version was deleted" to someone with access.
 */
export async function findDeletedVersionProject(label: string): Promise<Project | null> {
  const parsed = parseVersionAddress(label);
  if (parsed === null) return null;
  const [row] = await getDb()
    .select({ project })
    .from(deletedVersion)
    .innerJoin(project, eq(deletedVersion.projectId, project.id))
    .where(and(eq(deletedVersion.token, parsed.token), isNull(project.deletedAt)))
    .limit(1);
  return row?.project ?? null;
}
