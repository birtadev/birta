// Handing a project over to other people: invitations by
// email with a role — to an account at once, to an email nobody uses yet as an
// invitation that turns into membership at its first sign-in — role changes, and the
// batch reading both surfaces share.
//
// Apart from access.ts, which answers "who reaches this project and how": that one is
// asked on every request of every surface, this one only when the owner acts.

import { looksLikeEmail } from "@/lib/admin/email-shape";
import { randomUUID } from "node:crypto";

import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import {
  DEFAULT_MEMBER_ROLE,
  parseMemberRole,
  type InvitedLine,
  type MemberRole,
} from "@/lib/publish/projects-access";

import { getDb } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { accessRequest, projectAccess, projectInvite, user } from "@/lib/db/schema";
import { notifyInvited } from "@/lib/notifications/access";

import { storedRole, type PendingInvite, type ProjectMember } from "./access";
import { MAX_CREATE_EMAILS } from "./access-limits";
import type { Project } from "./repo";

// What one grant came to, in the owner's terms. Every one of them is a state the owner
// can see and fix, so none is an error.
export type GrantOutcome =
  | { kind: "granted"; member: ProjectMember }
  | { kind: "invited"; invite: PendingInvite }
  | { kind: "own-project" }
  | { kind: "already-granted" }
  | { kind: "already-invited" };

/**
 * Close a person's pending request for this project as granted: an
 * owner who invites them directly has answered it, and the invitation is the one
 * email they get.
 */
async function closePendingRequest(projectId: string, userId: string): Promise<void> {
  await getDb()
    .update(accessRequest)
    .set({ status: "granted", decidedAt: sql`now()` })
    .where(
      and(
        eq(accessRequest.projectId, projectId),
        eq(accessRequest.userId, userId),
        eq(accessRequest.status, "pending"),
      ),
    );
}

/**
 * Make an account a member with this role, reviving a revoked row rather than adding
 * a second. False when the account is already a live member — nothing changed.
 */
async function addMember(projectId: string, userId: string, role: MemberRole): Promise<boolean> {
  // A tombstone from an earlier revocation is revived rather than duplicated — the
  // unique (project, person) index is what makes that the only option.
  const revived = await getDb()
    .update(projectAccess)
    .set({ revokedAt: null, grantedAt: sql`now()`, role })
    .where(
      and(
        eq(projectAccess.projectId, projectId),
        eq(projectAccess.userId, userId),
        isNotNull(projectAccess.revokedAt),
      ),
    )
    .returning({ id: projectAccess.id });
  if (revived.length > 0) return true;
  try {
    await getDb().insert(projectAccess).values({ id: randomUUID(), projectId, userId, role });
  } catch (e: unknown) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
  return true;
}

/**
 * Invite one email to a project with a role. An email an account uses
 * becomes a member at once; one nobody uses yet becomes an invitation that turns into
 * membership at that email's first sign-in. Either way an invitation email goes out.
 */
export async function grantAccess(
  target: Project,
  email: string,
  role: MemberRole = DEFAULT_MEMBER_ROLE,
): Promise<GrantOutcome> {
  const trimmed = email.trim();
  const [account] = await getDb()
    .select({ id: user.id, email: user.email, name: user.name })
    .from(user)
    // Emails are compared case-insensitively: the owner types what they read off a
    // business card, not what the other account signed up with.
    .where(sql`lower(${user.email}) = lower(${trimmed})`)
    .limit(1);

  if (!account) {
    const invite: PendingInvite = { id: randomUUID(), email: trimmed.toLowerCase(), role };
    try {
      await getDb().insert(projectInvite).values({
        id: invite.id,
        projectId: target.id,
        email: invite.email,
        role,
      });
    } catch (e: unknown) {
      if (isUniqueViolation(e)) return { kind: "already-invited" };
      throw e;
    }
    notifyInvited(target, { email: invite.email, role, userId: null });
    return { kind: "invited", invite };
  }
  if (account.id === target.userId) return { kind: "own-project" };

  // Told from here rather than from the surfaces: the panel, the menu's access window
  // and the agent's tools all hand access over through this function, so a copy of
  // this call on each of them is how one of them ends up silently telling nobody.
  if (!(await addMember(target.id, account.id, role))) return { kind: "already-granted" };
  await closePendingRequest(target.id, account.id);
  notifyInvited(target, { email: account.email, role, userId: account.id });
  return {
    kind: "granted",
    member: { userId: account.id, email: account.email, name: account.name, role },
  };
}

/**
 * Make a member of whoever asked for access, with the role the owner picked. Not an
 * invitation: the email they get is the answer to their request, sent by the caller.
 */
export async function grantRequested(
  projectId: string,
  userId: string,
  role: MemberRole,
): Promise<void> {
  if (await addMember(projectId, userId, role)) return;
  // Already a member asking for more: the request is the role change.
  await setMemberRole(projectId, userId, role);
}

/** Change a member's role. False when there was no live member to change. */
export async function setMemberRole(
  projectId: string,
  userId: string,
  role: MemberRole,
): Promise<boolean> {
  const [row] = await getDb()
    .update(projectAccess)
    .set({ role })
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

/** Change a pending invitation's role, as for a member. */
export async function setInviteRole(
  projectId: string,
  inviteId: string,
  role: MemberRole,
): Promise<boolean> {
  const [row] = await getDb()
    .update(projectInvite)
    .set({ role })
    .where(
      and(
        eq(projectInvite.projectId, projectId),
        eq(projectInvite.id, inviteId),
        isNull(projectInvite.revokedAt),
      ),
    )
    .returning({ id: projectInvite.id });
  return row !== undefined;
}

/** Revoke a pending invitation: signing in with that email then gives nothing. */
export async function revokeInvite(projectId: string, inviteId: string): Promise<boolean> {
  const [row] = await getDb()
    .update(projectInvite)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(projectInvite.projectId, projectId),
        eq(projectInvite.id, inviteId),
        isNull(projectInvite.revokedAt),
      ),
    )
    .returning({ id: projectInvite.id });
  return row !== undefined;
}

/**
 * Turn the live invitations to this email into memberships — run once,
 * when the account is created, whatever way it signed in. Each invitation is spent:
 * revoked once redeemed, so it cannot be redeemed twice.
 */
export async function redeemInvites(email: string, userId: string): Promise<void> {
  const invites = await getDb()
    .update(projectInvite)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(projectInvite.email, email.trim().toLowerCase()),
        isNull(projectInvite.revokedAt),
      ),
    )
    .returning({ projectId: projectInvite.projectId, role: projectInvite.role });
  for (const invite of invites) {
    await addMember(invite.projectId, userId, storedRole(invite.role));
  }
}

/** The invitations a call named, and the spellings folded into them. */
export interface NamedInvites {
  // Trimmed, blanks dropped, one address per person however often it was written.
  invites: { email: string; role: MemberRole }[];
  // The later spellings of an address already in the list. Reported rather than
  // swallowed: the answer promises a line per address the owner named.
  repeated: string[];
}

/**
 * The invitations a call should send, as every surface reads them: each item an email
 * or `{ email, role }`, trimmed, blanks dropped, and one address written twice reduced
 * to once. `fallbackRole` is the role of an item that names none.
 *
 * Over the cap it refuses rather than truncating: quietly dropping the tail of a pasted
 * column would hand back a success screen for colleagues who never got in. A role that
 * is not one of the three is refused as invalid rather than read as the default.
 */
export function readInvites(
  value: unknown,
  fallbackRole: MemberRole = DEFAULT_MEMBER_ROLE,
): NamedInvites | "too_many" | "invalid" {
  if (value === undefined || value === null) return { invites: [], repeated: [] };
  if (!Array.isArray(value)) return "invalid";
  const seen = new Set<string>();
  const invites: { email: string; role: MemberRole }[] = [];
  const repeated: string[] = [];
  for (const raw of value) {
    let email: string;
    let role = fallbackRole;
    if (typeof raw === "string") {
      email = raw.trim();
    } else if (typeof raw === "object" && raw !== null && "email" in raw && typeof raw.email === "string") {
      email = raw.email.trim();
      if ("role" in raw && raw.role !== undefined && raw.role !== null) {
        const parsed = parseMemberRole(raw.role);
        if (parsed === null) return "invalid";
        role = parsed;
      }
    } else {
      continue;
    }
    if (email === "") continue;
    // One address per entry: a mailer reads "a@x, b@y" as two recipients, which would
    // send to more people than the caps counted.
    if (!looksLikeEmail(email)) return "invalid";
    const key = email.toLowerCase();
    if (seen.has(key)) {
      repeated.push(email);
      continue;
    }
    seen.add(key);
    invites.push({ email, role });
  }
  return invites.length > MAX_CREATE_EMAILS ? "too_many" : { invites, repeated };
}

// What one email of a batch came to, as both surfaces report it.
export type ShareOutcome = GrantOutcome["kind"];

/** One email of a batch and its outcome, in the order they were named. */
export interface ShareResult {
  email: string;
  role: MemberRole;
  outcome: ShareOutcome;
}

/**
 * Invite several emails at once and report what became of EACH of them. Serial rather than
 * concurrent: the same email twice in one list must resolve to one row, and two parallel
 * grants of it would race for it.
 */
export async function grantAccessOutcomes(
  target: Project,
  invites: { email: string; role: MemberRole }[],
): Promise<ShareResult[]> {
  const results: ShareResult[] = [];
  for (const { email, role } of invites) {
    const outcome = await grantAccess(target, email, role);
    results.push({
      // A granted address is reported as its ACCOUNT spells it, the rest as they were
      // asked about: the owner has to recognise the address they typed.
      email: outcome.kind === "granted" ? outcome.member.email : email.trim(),
      role,
      outcome: outcome.kind,
    });
  }
  return results;
}

/**
 * The same batch as a CREATION reports it: who now reaches the project
 * and who was sent an invitation. The owner's own email and a repeat are not among
 * them — nothing was sent for either.
 */
export async function grantAccessBatch(
  target: Project,
  invites: { email: string; role: MemberRole }[],
): Promise<InvitedLine[]> {
  const results = await grantAccessOutcomes(target, invites);
  // The owner's own email is said too (the answer tells whom invitations
  // reached), so it does not read as invited; the repeats of a fresh project are not.
  return results.flatMap((r): InvitedLine[] =>
    r.outcome === "granted"
      ? [{ email: r.email, role: r.role, how: "member" }]
      : r.outcome === "invited"
        ? [{ email: r.email, role: r.role, how: "invite" }]
        : r.outcome === "own-project"
          ? [{ email: r.email, role: r.role, how: "owner" }]
          : [],
  );
}
