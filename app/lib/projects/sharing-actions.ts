// Giving people access to a project, changing their role and taking it away as one core,
// shared by the panel's route, the menu's access window and the agent's tools.
//
// Its own module for the reason lib/domains/actions.ts exists: the rules that hang off
// these two operations are not the storage's — the budget that keeps the refusals from
// becoming an account-existence probe, and the confirmation a revocation needs — and a
// second copy of them behind the agent's tools is how one surface starts taking
// somebody's access away on a first call.

import type { ShareResultLine } from "@/lib/publish";
import { DEFAULT_MEMBER_ROLE, parseMemberRole, type MemberRole } from "@/lib/publish/projects-access";

import { getSharingConfig } from "@/lib/config";

import { memberByEmail, revokeAccess } from "./access";
import { MAX_CREATE_EMAILS } from "./access-limits";
import { grantAccessOutcomes, readInvites, revokeInvite, setInviteRole, setMemberRole } from "./invites";
import { allowShareEmailsAttempt } from "./access-rate-limit";
import { withinInviteRecipientCap } from "./invite-recipients";
import type { Project } from "./repo";

export type ShareOutcome =
  // `repeated` are the spellings folded into a line of `results`, so the answer can stay
  // a line per address the owner named.
  | { kind: "shared"; results: ShareResultLine[]; repeated: string[] }
  | { kind: "no-emails" }
  | { kind: "invalid-emails" }
  | { kind: "too-many-emails"; max: number }
  | { kind: "too-many-attempts" };

/**
 * Invite a list of addresses at once — each item an email or
 * `{ email, role }`; `role` is the role of an item that names none. Every address is
 * reported, an email nobody uses yet becoming an invitation.
 *
 * The list spends the allowance sized for a list, not the panel field's: one call
 * naming twenty colleagues must not leave the owner unable to add the twenty-first by
 * hand for the rest of the window.
 */
export async function shareProjectWith(
  ownerId: string,
  target: Project,
  invites: unknown,
  role: MemberRole = DEFAULT_MEMBER_ROLE,
): Promise<ShareOutcome> {
  const named = readInvites(invites, role);
  if (named === "too_many") return { kind: "too-many-emails", max: MAX_CREATE_EMAILS };
  if (named === "invalid") return { kind: "invalid-emails" };
  if (named.invites.length === 0) return { kind: "no-emails" };

  // One slot per address, because that is what the answer discloses: it tells an email
  // with an account apart from one without. Sharing's own allowance, not the
  // creation's — a creation is bounded by the projects an account may hold, this is bounded by this.
  const { ACCESS_GRANT_WINDOW_SECONDS, ACCESS_SHARE_MAX } = getSharingConfig();
  // The day's ceiling on distinct recipients first: it spends nothing, so a refusal
  // here leaves the per-attempt allowance untouched.
  if (!(await withinInviteRecipientCap(ownerId, named.invites.map((i) => i.email)))) {
    return { kind: "too-many-attempts" };
  }
  if (
    !(await allowShareEmailsAttempt(
      ownerId,
      ACCESS_GRANT_WINDOW_SECONDS,
      ACCESS_SHARE_MAX,
      named.invites.length,
    ))
  ) {
    return { kind: "too-many-attempts" };
  }
  return {
    kind: "shared",
    results: await grantAccessOutcomes(target, named.invites),
    repeated: named.repeated,
  };
}

export type RoleChangeOutcome =
  | { kind: "changed"; email: string; role: MemberRole; invited: boolean }
  | { kind: "no-email" }
  | { kind: "invalid-role" }
  | { kind: "no-such-member"; email: string }
  | { kind: "owner" };

/**
 * Change the role of a member or of a pending invitation, by email. Takes
 * effect on the person's next request: every surface reads the role afresh.
 */
export async function changeRoleByEmail(
  target: Project,
  email: unknown,
  role: unknown,
): Promise<RoleChangeOutcome> {
  const asked = typeof email === "string" ? email.trim() : "";
  if (asked === "") return { kind: "no-email" };
  const next = parseMemberRole(role);
  if (next === null) return { kind: "invalid-role" };

  const found = await memberByEmail(target, asked);
  if (found.kind === "owner") return { kind: "owner" };
  if (found.kind === "none") return { kind: "no-such-member", email: asked };
  // False only when the row went between the lookup and the write — then nobody by
  // that email is there any more, which is the truth to report.
  const changed =
    found.kind === "member"
      ? await setMemberRole(target.id, found.userId, next)
      : await setInviteRole(target.id, found.inviteId, next);
  if (!changed) return { kind: "no-such-member", email: asked };
  return { kind: "changed", email: asked, role: next, invited: found.kind === "invite" };
}

export type RevokeOutcome =
  | { kind: "revoked"; email: string }
  // Nothing was touched and the caller has to say what would happen.
  | { kind: "needs-confirmation"; email: string }
  | { kind: "no-email" }
  | { kind: "no-such-member"; email: string }
  | { kind: "owner" };

/**
 * Take one person's access away by the email they are listed under.
 *
 * The lookup happens BEFORE the confirmation gate on purpose: warning about a person
 * who has no access — a typo, or somebody who already left — would ask the owner to
 * agree to consequences that do not exist, and then refuse the call they agreed to.
 */
export async function revokeMemberByEmail(
  target: Project,
  email: unknown,
  confirmed: boolean,
): Promise<RevokeOutcome> {
  const asked = typeof email === "string" ? email.trim() : "";
  if (asked === "") return { kind: "no-email" };

  const found = await memberByEmail(target, asked);
  if (found.kind === "owner") return { kind: "owner" };
  if (found.kind === "none") return { kind: "no-such-member", email: asked };
  if (!confirmed) return { kind: "needs-confirmation", email: asked };

  // False only if a concurrent revocation got there first, and then "nobody by that
  // email has access" is the truth. An invitation is withdrawn the same way.
  const revoked =
    found.kind === "member"
      ? await revokeAccess(target.id, found.userId)
      : await revokeInvite(target.id, found.inviteId);
  return revoked ? { kind: "revoked", email: asked } : { kind: "no-such-member", email: asked };
}
