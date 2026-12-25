import { looksLikeEmail } from "@/lib/admin/email-shape";
import { NextResponse } from "next/server";

import { bodyValue, roleInvalidMessage, shareTooManyAttemptsMessage } from "@/lib/publish";
import { DEFAULT_MEMBER_ROLE, parseMemberRole } from "@/lib/publish/projects-access";

import { getSharingConfig } from "@/lib/config";
import { grantAccess, type GrantOutcome } from "@/lib/projects/invites";
import { allowGrantAttempt } from "@/lib/projects/access-rate-limit";
import { withinInviteRecipientCap } from "@/lib/projects/invite-recipients";
import { projectForRequest } from "@/lib/projects/http";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** Read a trimmed `email` string from a parsed JSON body, or null when absent. */
function readEmail(body: unknown): string | null {
  const value = bodyValue(body, "email");
  return typeof value === "string" ? value.trim() : null;
}

/** The panel's one-address invitation, answered so its field can say what happened. */
function singleInviteResponse(outcome: GrantOutcome): NextResponse {
  switch (outcome.kind) {
    case "own-project":
      return NextResponse.json({ error: "This is your own project.", code: "own_project" }, { status: 409 });
    case "already-granted":
      return NextResponse.json(
        { error: "That person already has access.", code: "already_granted" },
        { status: 409 },
      );
    case "already-invited":
      return NextResponse.json(
        { error: "That email is already invited.", code: "already_invited" },
        { status: 409 },
      );
    case "invited":
      return NextResponse.json({ invite: outcome.invite }, { status: 201 });
    case "granted":
      return NextResponse.json({ member: outcome.member }, { status: 201 });
  }
}

/**
 * Invite one person to the project by email with a role. The
 * owner's alone. An email nobody uses yet is an invitation. The answer tells an email
 * with an account apart from one without, which is why the call is throttled.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const role = parseMemberRole(bodyValue(body, "role") ?? DEFAULT_MEMBER_ROLE);
  if (role === null) {
    return NextResponse.json({ error: roleInvalidMessage(), code: "invalid_role" }, { status: 400 });
  }
  const email = readEmail(body);
  // One address, not a list: a mailer would read "a@x, b@y" as two recipients.
  if (email === null || !looksLikeEmail(email)) {
    return NextResponse.json({ error: "An email is required.", code: "no_email" }, { status: 400 });
  }

  // Throttled here rather than at the top: a malformed request never reaches the
  // account lookup, so it neither probes anything nor spends the owner's budget.
  // The daily recipient cap goes first and records nothing, so its refusal does not
  // spend the per-attempt allowance meant for addresses already reached.
  if (!(await withinInviteRecipientCap(reach.actor.userId, [email]))) {
    return NextResponse.json({ error: shareTooManyAttemptsMessage(), code: "too_many" }, { status: 429 });
  }
  const { ACCESS_GRANT_WINDOW_SECONDS, ACCESS_GRANT_MAX } = getSharingConfig();
  if (!(await allowGrantAttempt(reach.actor.userId, ACCESS_GRANT_WINDOW_SECONDS, ACCESS_GRANT_MAX))) {
    return NextResponse.json(
      { error: "Too many attempts. Please try again in a moment.", code: "too_many" },
      { status: 429 },
    );
  }
  return singleInviteResponse(await grantAccess(reach.project, email, role));
}
