// Asking the owner for access or for a higher role, and the
// owner's answer. A request is decided once; until then a repeat is the same request
// and sends no second email, and after a decline the next one goes through.

import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import { DEFAULT_MEMBER_ROLE, parseMemberRole, type MemberRole } from "@/lib/publish/projects-access";

import { getDb } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { accessRequest, projectAccess, user } from "@/lib/db/schema";
import { notifyAccessRequest, notifyRequestAnswer } from "@/lib/notifications/access";

import { storedRole } from "./access";
import { grantRequested } from "./invites";
import type { Project } from "./repo";

/** One undecided request, as the owner's access block lists it. */
export interface PendingRequest {
  id: string;
  userId: string;
  email: string;
  name: string;
  // What the person holds now as a member; null for someone who is not one.
  currentRole: MemberRole | null;
  // The role preselected on "Grant": what they asked for, else the default.
  requestedRole: MemberRole;
}

/** Whether this person has a request on this project nobody has decided yet. */
export async function hasPendingRequest(projectId: string, userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: accessRequest.id })
    .from(accessRequest)
    .where(
      and(
        eq(accessRequest.projectId, projectId),
        eq(accessRequest.userId, userId),
        eq(accessRequest.status, "pending"),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * File a request and tell the owner. "pending" when one was already
 * waiting: the person sees "request sent" again and the owner gets no second email.
 * `currentRole` is what the person holds now — a member's role or the role by link —
 * and is only named in the email.
 */
export async function requestAccess(
  target: Project,
  userId: string,
  requestedRole: MemberRole | null,
  currentRole: MemberRole | null,
): Promise<"sent" | "pending"> {
  const id = randomUUID();
  try {
    await getDb().insert(accessRequest).values({
      id,
      projectId: target.id,
      userId,
      requestedRole,
    });
  } catch (e: unknown) {
    if (isUniqueViolation(e)) return "pending";
    throw e;
  }
  notifyAccessRequest(target, id, userId, currentRole, requestedRole ?? DEFAULT_MEMBER_ROLE);
  return "sent";
}

/** The undecided requests of a project, oldest first. */
export async function listPendingRequests(projectId: string): Promise<PendingRequest[]> {
  const rows = await getDb()
    .select({
      id: accessRequest.id,
      userId: accessRequest.userId,
      email: user.email,
      name: user.name,
      requestedRole: accessRequest.requestedRole,
      memberRole: projectAccess.role,
      revokedAt: projectAccess.revokedAt,
    })
    .from(accessRequest)
    .innerJoin(user, eq(accessRequest.userId, user.id))
    .leftJoin(
      projectAccess,
      and(
        eq(projectAccess.projectId, accessRequest.projectId),
        eq(projectAccess.userId, accessRequest.userId),
      ),
    )
    .where(and(eq(accessRequest.projectId, projectId), eq(accessRequest.status, "pending")))
    .orderBy(asc(accessRequest.createdAt));
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    email: row.email,
    name: row.name,
    currentRole: row.memberRole === null || row.revokedAt !== null ? null : storedRole(row.memberRole),
    requestedRole: parseMemberRole(row.requestedRole) ?? DEFAULT_MEMBER_ROLE,
  }));
}

/**
 * Decide one request: grant with a role, or decline. False when there
 * was nothing undecided to decide — another tab got there first. The decision is
 * claimed by the update itself, so two owners' clicks cannot both send an email.
 */
export async function decideRequest(
  target: Project,
  requestId: string,
  decision: { grant: MemberRole } | "decline",
): Promise<boolean> {
  const [row] = await getDb()
    .update(accessRequest)
    .set({ status: decision === "decline" ? "declined" : "granted", decidedAt: sql`now()` })
    .where(
      and(
        eq(accessRequest.id, requestId),
        eq(accessRequest.projectId, target.id),
        eq(accessRequest.status, "pending"),
      ),
    )
    .returning({ userId: accessRequest.userId });
  if (row === undefined) return false;
  if (decision === "decline") {
    notifyRequestAnswer(target, row.userId, null);
    return true;
  }
  await grantRequested(target.id, row.userId, decision.grant);
  notifyRequestAnswer(target, row.userId, decision.grant);
  return true;
}
