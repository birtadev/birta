// Who may work with a project besides the account that created it.
//
// Every surface — the panel, the business API, the agent connection and the
// version address — asks this module instead of comparing `project.user_id` to the
// caller itself. That is the whole point of it: the boundary that keeps one account's
// sites out of another's reach is one function, not fifteen copies of a comparison.

import { and, asc, eq, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";

import { parseMemberRole, type MemberRole } from "@/lib/publish/projects-access";

import { getDb } from "@/lib/db";
import { project, projectAccess, projectInvite, user } from "@/lib/db/schema";

import type { Project } from "./repo";
import type { ProjectRole } from "./roles";

export type { ProjectRole } from "./roles";

/** A stored role, read defensively: an unknown value is the least one, never more. */
export function storedRole(value: string): MemberRole {
  return parseMemberRole(value) ?? "view";
}

export interface ProjectWithRole {
  project: Project;
  role: ProjectRole;
}

/**
 * The join condition that attaches one account's live grant to a project row —
 * narrowed inside the join, so a project shared with many people still yields a
 * single row, and `projectAccess.id is not null` in the WHERE then means "this
 * account reaches it". Exported because the project list is built in the repo, from
 * the rows, but the reach rule is this module's.
 */
export function accessOf(userId: string): SQL | undefined {
  return and(
    eq(projectAccess.projectId, project.id),
    eq(projectAccess.userId, userId),
    isNull(projectAccess.revokedAt),
  );
}

/**
 * A live project the caller can reach carrying this name, compared the same
 * case-insensitive way the per-owner unique index does. Only used to answer "you
 * passed a name where an address is needed" with the right address —
 * projects are never addressed by name.
 *
 * Shared projects count: a member types the name they read in their own panel as
 * often as an owner does, and the hint is only ever about a project they can already
 * see. Which is also why the order matters: the name index is per owner, so two
 * projects a member reaches can carry the same name — their own and one shared with
 * them. Their own wins, and the oldest breaks a remaining tie, because the hint names
 * an address the agent will then publish to; picking whichever row the database
 * happened to return would send that publish to the other site.
 */
export async function findAccessibleProjectByName(
  userId: string,
  name: string,
): Promise<Project | null> {
  const [row] = await getDb()
    .select({ project })
    .from(project)
    .leftJoin(projectAccess, accessOf(userId))
    .where(
      and(
        or(eq(project.userId, userId), isNotNull(projectAccess.id)),
        sql`lower(${project.name}) = lower(${name.trim()})`,
        isNull(project.deletedAt),
      ),
    )
    .orderBy(sql`(${project.userId} = ${userId}) desc`, asc(project.createdAt))
    .limit(1);
  return row?.project ?? null;
}

/**
 * How this account reaches this address right now. `revoked` is deliberately its own
 * answer rather than folded into `none`: it is the only thing that lets a former
 * member's agent be told their access ended, while a stranger keeps getting the
 * answer an unknown address gets.
 */
export type ProjectReach =
  | { kind: "owner" | "revoked"; project: Project }
  | { kind: "member"; project: Project; role: MemberRole }
  | { kind: "none" };

/** The one lookup behind every access question: the live project plus this account's grant. */
async function reachProject(userId: string, slug: string): Promise<ProjectReach> {
  const [row] = await getDb()
    .select({
      project,
      accessId: projectAccess.id,
      revokedAt: projectAccess.revokedAt,
      role: projectAccess.role,
    })
    .from(project)
    // Narrowed to this account inside the join, so a project with many members
    // still yields one row.
    .leftJoin(
      projectAccess,
      and(eq(projectAccess.projectId, project.id), eq(projectAccess.userId, userId)),
    )
    .where(and(eq(project.slug, slug.trim()), isNull(project.deletedAt)))
    .limit(1);
  if (!row) return { kind: "none" };
  if (row.project.userId === userId) return { kind: "owner", project: row.project };
  if (row.accessId === null || row.role === null) return { kind: "none" };
  if (row.revokedAt !== null) return { kind: "revoked", project: row.project };
  return { kind: "member", project: row.project, role: storedRole(row.role) };
}

/**
 * The project at this address the account may work with, and how they reach it.
 * Null covers unknown, foreign and revoked alike — the non-probing answer every
 * surface gives; the wording of the refusal is where the difference shows.
 */
export async function projectForUser(
  userId: string,
  slug: string,
): Promise<ProjectWithRole | null> {
  const reach = await reachProject(userId, slug);
  if (reach.kind === "owner") return { project: reach.project, role: "owner" };
  if (reach.kind === "member") return { project: reach.project, role: reach.role };
  return null;
}

/**
 * How this account stands in an already-resolved project, or null when it is not a
 * member. For the paths that hold the row and not the address — the site, version and
 * domain hosts — where looking the project up again would be a second query for an
 * answer already in hand. The owner costs no query at all.
 */
export async function roleInProject(userId: string, target: Project): Promise<ProjectRole | null> {
  if (target.userId === userId) return "owner";
  const [row] = await getDb()
    .select({ role: projectAccess.role })
    .from(projectAccess)
    .where(
      and(
        eq(projectAccess.projectId, target.id),
        eq(projectAccess.userId, userId),
        isNull(projectAccess.revokedAt),
      ),
    )
    .limit(1);
  return row === undefined ? null : storedRole(row.role);
}

/** Whether this account had access to this address and no longer has — what the refusal reads. */
export async function accessRevoked(userId: string, slug: string): Promise<boolean> {
  return (await reachProject(userId, slug)).kind === "revoked";
}

/** One person the project is shared with, as the access block and its refusals name them. */
export interface ProjectMember {
  userId: string;
  email: string;
  // The account's own name, empty when it never set one; the block falls back to
  // the email, the same rule a remark's signature follows.
  name: string;
  role: MemberRole;
}

/** An invitation to an email nobody has signed up with yet. */
export interface PendingInvite {
  id: string;
  email: string;
  role: MemberRole;
}

/** Who the project is shared with right now, oldest grant first — the access block's list. */
export async function listMembers(projectId: string): Promise<ProjectMember[]> {
  const rows = await getDb()
    .select({ userId: user.id, email: user.email, name: user.name, role: projectAccess.role })
    .from(projectAccess)
    .innerJoin(user, eq(projectAccess.userId, user.id))
    .where(and(eq(projectAccess.projectId, projectId), isNull(projectAccess.revokedAt)))
    .orderBy(asc(projectAccess.grantedAt));
  return rows.map((row) => ({ ...row, role: storedRole(row.role) }));
}

/** The live invitations of a project, oldest first — the "invite sent" rows. */
export async function listInvites(projectId: string): Promise<PendingInvite[]> {
  const rows = await getDb()
    .select({ id: projectInvite.id, email: projectInvite.email, role: projectInvite.role })
    .from(projectInvite)
    .where(and(eq(projectInvite.projectId, projectId), isNull(projectInvite.revokedAt)))
    .orderBy(asc(projectInvite.createdAt));
  return rows.map((row) => ({ ...row, role: storedRole(row.role) }));
}

/**
 * Everyone the access block lists: the project's owner and the people it is shared
 * with. Two queries rather than one join, because the owner is not a row in the
 * access table — they are the project — and folding them together would need a union
 * to say something this simple.
 */
export async function projectPeople(
  target: Project,
): Promise<{ owner: Omit<ProjectMember, "role">; members: ProjectMember[] }> {
  const [rows, members] = await Promise.all([
    getDb()
      .select({ userId: user.id, email: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, target.userId))
      .limit(1),
    listMembers(target.id),
  ]);
  // The project has an owner by foreign key; the fallback only keeps the type honest.
  const owner = rows[0] ?? { userId: target.userId, email: "", name: "" };
  return { owner, members };
}

/**
 * Take a person's access away — the owner revoking it and a member leaving are the
 * same move, and the project keeps everything they did. False
 * means there was nothing live to take, which the caller has to report rather than
 * answer as done.
 */
export async function revokeAccess(projectId: string, userId: string): Promise<boolean> {
  const [row] = await getDb()
    .update(projectAccess)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(projectAccess.projectId, projectId),
        eq(projectAccess.userId, userId),
        isNull(projectAccess.revokedAt),
      ),
    )
    .returning({ id: projectAccess.id });
  return row !== undefined;
}

// Who an email names on this project. Addressed by email, because that
// is what the settings list a person under and what the owner says out loud — the
// account id behind them is ours, not theirs.
export type FoundMember =
  | { kind: "member"; userId: string; role: MemberRole }
  | { kind: "invite"; inviteId: string; role: MemberRole }
  | { kind: "owner" }
  | { kind: "none" };

/**
 * The person this email reaches the project as: one of its members, its owner, or
 * nobody. Asked before anything is done to them, so a revocation can say "nobody by
 * that email" instead of warning about consequences that do not exist.
 *
 * The owner is their own answer rather than "nobody": they ARE listed among the
 * people, so pretending otherwise would send the agent hunting for a typo instead of
 * hearing that an owner cannot be taken off their own project.
 */
export async function memberByEmail(target: Project, email: string): Promise<FoundMember> {
  const trimmed = email.trim();
  const [row] = await getDb()
    .select({ userId: user.id, role: projectAccess.role })
    .from(projectAccess)
    .innerJoin(user, eq(projectAccess.userId, user.id))
    .where(
      and(
        eq(projectAccess.projectId, target.id),
        isNull(projectAccess.revokedAt),
        // Compared case-insensitively, like every other email comparison here.
        sql`lower(${user.email}) = lower(${trimmed})`,
      ),
    )
    .limit(1);
  if (row) return { kind: "member", userId: row.userId, role: storedRole(row.role) };

  const [invite] = await getDb()
    .select({ id: projectInvite.id, role: projectInvite.role })
    .from(projectInvite)
    .where(
      and(
        eq(projectInvite.projectId, target.id),
        isNull(projectInvite.revokedAt),
        eq(projectInvite.email, trimmed.toLowerCase()),
      ),
    )
    .limit(1);
  if (invite) return { kind: "invite", inviteId: invite.id, role: storedRole(invite.role) };

  const [owner] = await getDb()
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, target.userId), sql`lower(${user.email}) = lower(${trimmed})`))
    .limit(1);
  return owner ? { kind: "owner" } : { kind: "none" };
}

/** Whether anyone else works on this project — what decides if versions carry an author. */
export async function isShared(projectId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: projectAccess.id })
    .from(projectAccess)
    .where(and(eq(projectAccess.projectId, projectId), isNull(projectAccess.revokedAt)))
    .limit(1);
  return row !== undefined;
}
