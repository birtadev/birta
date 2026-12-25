/**
 * The project label of an agent call: the project the call named, or for a
 * creation the project it made. Resolved after the response, off the agent's path.
 */

import { and, desc, eq, gte } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { project } from "@/lib/db/projects-schema";
import { projectForUser } from "@/lib/projects/access";

/** The id behind an address the caller may reach; null for unknown or foreign ones. */
export function projectBySlug(userId: string, slug: string): () => Promise<string | null> {
  return async () => (await projectForUser(userId, slug))?.project.id ?? null;
}

/**
 * The project a successful creation made. The creating call does not hand its id
 * back in a form worth parsing, so this takes the caller's newest project created
 * since the call began — the one that call made.
 */
export function projectCreatedSince(userId: string, since: Date): () => Promise<string | null> {
  return async () => {
    const [row] = await getDb()
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.userId, userId), gte(project.createdAt, since)))
      .orderBy(desc(project.createdAt))
      .limit(1);
    return row?.id ?? null;
  };
}
