/**
 * The common limits: the same for every account, counted by the project's
 * OWNER, not by whoever is asking — a member of a shared project works inside the
 * owner's limits. The panel shows them, and the server asks them again on
 * the action, because that is what protects them.
 *
 * Domains, leads and hiding our branding have no limit at all.
 */

import { countLiveProjects } from "@/lib/projects/repo";

/** Live projects one account may hold. */
export const PROJECTS_LIMIT = 500;

/** What one project's live version may weigh. */
export const VERSION_BYTES = 50 * 1024 * 1024;

/** One counted limit: how much there is, what is taken, and whether one more fits. */
export interface Quota {
  limit: number;
  used: number;
  allowed: boolean;
}

/** Projects in the account against the common ceiling. */
export async function projectQuota(ownerId: string): Promise<Quota> {
  const used = await countLiveProjects(ownerId);
  return { limit: PROJECTS_LIMIT, used, allowed: used < PROJECTS_LIMIT };
}
