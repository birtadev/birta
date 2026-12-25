// Ban and block as the rest of the app reads them. Every surface that has to
// refuse a banned account or a blocked project asks here, so "blocked" means the same
// thing on the site, in the panel and to an agent: the project's own block OR its
// owner's ban.

import { eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { accountBan, projectBlock, user } from "@/lib/db/schema";

export type AccountBanRow = typeof accountBan.$inferSelect;

/** The account's ban, or null when it is not banned. */
export async function findAccountBan(userId: string): Promise<AccountBanRow | null> {
  const [row] = await getDb().select().from(accountBan).where(eq(accountBan.userId, userId)).limit(1);
  return row ?? null;
}

/** Whether the account is banned; the one question every refusal point asks. */
export async function isBanned(userId: string): Promise<boolean> {
  return (await findAccountBan(userId)) !== null;
}

/** Whether the account carries the admin mark placed outside the product. */
export async function isAdmin(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ isAdmin: user.isAdmin })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row?.isAdmin === true;
}

/** The project facts the blocked question needs — every project row carries both. */
export interface BlockSubject {
  id: string;
  userId: string;
}

/** Whether the project behaves as blocked: its own block or its owner's ban. */
export async function isProjectBlocked(project: BlockSubject): Promise<boolean> {
  return (await blockedProjectIds([project])).has(project.id);
}

/**
 * Which of these projects behave as blocked, in two queries however many there are —
 * for lists (the project lists, list_projects) that would otherwise ask once per row.
 */
export async function blockedProjectIds(projects: readonly BlockSubject[]): Promise<Set<string>> {
  if (projects.length === 0) return new Set();
  const db = getDb();
  const ownerIds = [...new Set(projects.map((p) => p.userId))];
  const [own, bans] = await Promise.all([
    db
      .select({ projectId: projectBlock.projectId })
      .from(projectBlock)
      .where(inArray(projectBlock.projectId, projects.map((p) => p.id))),
    db.select({ userId: accountBan.userId }).from(accountBan).where(inArray(accountBan.userId, ownerIds)),
  ]);
  const ownBlocked = new Set(own.map((r) => r.projectId));
  const bannedOwners = new Set(bans.map((r) => r.userId));
  return new Set(
    projects.filter((p) => ownBlocked.has(p.id) || bannedOwners.has(p.userId)).map((p) => p.id),
  );
}
