// Blocking and unblocking one project. Same shape as a ban: the block row
// is the state, the insert that wins sends the one mail, the delete lifts it silently.

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { and, eq, isNull } from "drizzle-orm";

import { links } from "@/extensions/links";
import { getCompanyConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { project, projectBlock } from "@/lib/db/schema";
import { renderProjectBlocked } from "@/lib/email/project-blocked";
import { errorMessage, logQuietly } from "@/lib/logger";
import { makeDeliverer } from "@/lib/notifications/deliver";
import { accountRecipient } from "@/lib/notifications/recipients";
import type { Project } from "@/lib/projects/repo";
import { siteAddress } from "@/lib/projects/settings";

/** How a block ended. */
export type BlockOutcome = { kind: "blocked" } | { kind: "already" } | { kind: "gone" };

/** The live project, or null once its owner deleted it. */
async function liveProject(projectId: string): Promise<Project | null> {
  const [row] = await getDb()
    .select()
    .from(project)
    .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
    .limit(1);
  return row ?? null;
}

/** Block the project, mailing its owner when this press is the one that blocked it. */
export async function blockProject(projectId: string, adminEmail: string): Promise<BlockOutcome> {
  const target = await liveProject(projectId);
  if (target === null) return { kind: "gone" };
  const db = getDb();
  const inserted = await db
    .insert(projectBlock)
    .values({ projectId, blockedByEmail: adminEmail })
    .onConflictDoNothing()
    .returning({ projectId: projectBlock.projectId });
  if (inserted.length === 0) return { kind: "already" };
  if (!(await mailBlock(target))) {
    await db.update(projectBlock).set({ emailFailed: true }).where(eq(projectBlock.projectId, projectId));
  }
  return { kind: "blocked" };
}

/** Lift the project's own block; the owner's ban, if any, still blocks it. */
export async function unblockProject(projectId: string): Promise<void> {
  await getDb().delete(projectBlock).where(eq(projectBlock.projectId, projectId));
}

/** Send the block mail; true when it went or the owner is gone. */
async function mailBlock(target: Project): Promise<boolean> {
  try {
    const owner = await accountRecipient(target.userId);
    if (owner === null) return true;
    const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
    return await makeDeliverer()(
      owner,
      renderProjectBlocked({
        productName: COMPANY_PRODUCT_NAME,
        projectName: target.name,
        address: siteAddress(target),
        supportEmail: links.supportEmail(),
        i18n: getI18nInstance(owner.locale),
      }),
      { kind: "project_blocked", project: target.slug },
    );
  } catch (error: unknown) {
    logQuietly("warn", "admin.block_mail_failed", { projectId: target.id, error: errorMessage(error) });
    return false;
  }
}
