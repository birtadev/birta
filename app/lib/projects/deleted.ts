// The owner's deleted projects, as agents are told about them. A deletion keeps the row
// (deleted_at) and wipes the files; before this, an agent holding the address from earlier
// in a conversation heard "no such project" and rebuilt the site from nothing.

import { and, desc, eq, isNotNull, notLike } from "drizzle-orm";

import type { DeletedProject } from "@/lib/publish";

import { getDb } from "@/lib/db";
import { project } from "@/lib/db/schema";

// How many deleted projects a list names: the recent ones are what a conversation may
// still hold an address of.
const LISTED = 10;

// A deleted row whose address the owner took again carries a tombstone suffix (createProject
// in ./repo). Such an address is live once more, so the row is not listed: "cake" both live
// and deleted in one answer would send the agent asking about a project that is there.
const TOMBSTONED = "%--deleted-%";

/** The account's own deleted projects, newest deletion first. Shared ones are not theirs to list. */
export async function listDeletedProjects(userId: string): Promise<DeletedProject[]> {
  const rows = await getDb()
    .select({ name: project.name, slug: project.slug, deletedAt: project.deletedAt })
    .from(project)
    .where(and(eq(project.userId, userId), isNotNull(project.deletedAt), notLike(project.slug, TOMBSTONED)))
    .orderBy(desc(project.deletedAt))
    .limit(LISTED);
  return rows.flatMap((row) =>
    row.deletedAt === null
      ? []
      : [{ name: row.name, address: row.slug, deletedAt: row.deletedAt.toISOString() }],
  );
}

/**
 * The owner's deleted project that still holds this address, or null. Exact slug only: once
 * the owner makes a new project there, the address resolves to that one and never gets here.
 */
export async function findDeletedProject(userId: string, slug: string): Promise<DeletedProject | null> {
  const [row] = await getDb()
    .select({ name: project.name, slug: project.slug, deletedAt: project.deletedAt })
    .from(project)
    .where(and(eq(project.userId, userId), eq(project.slug, slug.trim()), isNotNull(project.deletedAt)))
    .limit(1);
  if (!row || row.deletedAt === null) return null;
  return { name: row.name, address: row.slug, deletedAt: row.deletedAt.toISOString() };
}
