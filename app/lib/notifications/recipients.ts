// Who a project's mail goes to: the account that owns it and every
// account it is shared with right now, as far as their role lets them read what the
// mail carries.
//
// There is no notification setting anywhere in the product — no switch, no separate
// recipient address, no confirmation. Mail goes to the account email of everyone who
// reaches the project, which is confirmed by the fact that they signed in with it. The
// only way to stop receiving it is to stop reaching the project, so a revoked grant drops
// out of this query and nothing else has to know.

import { and, asc, eq, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { project, projectAccess, user } from "@/lib/db/schema";
import { DEFAULT_LOCALE, parseLocale, type Locale } from "@/lib/locale/locales";
import { parseMemberRole } from "@/lib/publish/projects-access";

import type { Project } from "@/lib/projects/repo";
import type { ProjectRole } from "@/lib/projects/roles";

/** One person a digest is addressed to, in the language their account reads in. */
export interface Recipient {
  userId: string;
  email: string;
  // The account's own name, empty when it never set one — the same fallback rule a
  // remark's signature and the access block follow.
  name: string;
  locale: Locale;
}

/**
 * A row of the user table as a recipient. The stored language is what the account
 * last signed in with; an account that predates that column falls back to
 * English, like every other unmarked surface.
 */
function toRecipient(row: {
  id: string;
  email: string;
  name: string;
  locale: string | null;
}): Recipient {
  return {
    userId: row.id,
    email: row.email,
    name: row.name,
    locale: row.locale === null ? DEFAULT_LOCALE : parseLocale(row.locale),
  };
}

/**
 * Everyone who receives this project's mail and whose role may read it: its owner
 * first, then the members in the order they were let in — the same order the access
 * block lists them. A lead or a remark mailed to a role that the panel would not show
 * it to would be the panel's refusal undone by the inbox.
 *
 * One query rather than the two `projectPeople` makes (lib/projects/access.ts): that
 * one hands its result to a client component, so it deliberately carries no account
 * language, and widening it would push the language of every member's account into
 * the panel's bundle.
 */
export async function projectRecipients(
  target: Project,
  mayRead: (role: ProjectRole) => boolean,
): Promise<Recipient[]> {
  const [owners, members] = await Promise.all([
    getDb()
      .select({ id: user.id, email: user.email, name: user.name, locale: user.locale })
      .from(user)
      .where(eq(user.id, target.userId))
      .limit(1),
    getDb()
      .select({
        id: user.id,
        email: user.email,
        name: user.name,
        locale: user.locale,
        role: projectAccess.role,
      })
      .from(projectAccess)
      .innerJoin(user, eq(projectAccess.userId, user.id))
      .where(and(eq(projectAccess.projectId, target.id), isNull(projectAccess.revokedAt)))
      .orderBy(asc(projectAccess.grantedAt)),
  ]);
  // A role the code does not know reads nothing: unknown means not allowed.
  const readers = members.filter((row) => {
    const role = parseMemberRole(row.role);
    return role !== null && mayRead(role);
  });
  return [...(mayRead("owner") ? owners : []), ...readers].map(toRecipient);
}

/**
 * One account as a recipient, or null when it is gone — what the access mail needs,
 * since the person it congratulates is named by id rather than found through a project.
 */
export async function accountRecipient(userId: string): Promise<Recipient | null> {
  const [row] = await getDb()
    .select({ id: user.id, email: user.email, name: user.name, locale: user.locale })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row === undefined ? null : toRecipient(row);
}

/**
 * The live project behind a queued batch, or null when it is gone. A soft-deleted
 * project sends nothing: its leads and remarks went with it, and mail about a site
 * the owner has just deleted would be the product arguing with them.
 */
export async function liveProject(projectId: string): Promise<Project | null> {
  const [row] = await getDb()
    .select()
    .from(project)
    .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
    .limit(1);
  return row ?? null;
}
