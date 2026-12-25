import { NextResponse } from "next/server";

import { requireAdminApi } from "@/lib/admin/api-guard";
import { createAccount } from "@/lib/admin/create-account";
import { issueInviteLink } from "@/lib/admin/invite-link";
import { badRequest, jsonObject } from "@/lib/admin/http";
import { errorMessage, logQuietly } from "@/lib/logger";

/** Create an account from the admin section. */
export async function POST(req: Request): Promise<Response> {
  const admin = await requireAdminApi(req);
  if (admin instanceof NextResponse) return admin;
  const body = await jsonObject(req);
  if (body === null || typeof body.email !== "string" || typeof body.generatePassword !== "boolean") {
    return badRequest();
  }
  const outcome = await createAccount({ email: body.email, generatePassword: body.generatePassword }, admin.email);
  switch (outcome.kind) {
    case "created": {
      // Every created account gets its invite link, mailed where the stack
      // has mail and shown to the admin either way.
      // The account already exists: a failed link must not hide it (or its password)
      // behind a 500 — the admin can issue a new link from the record.
      let invite: Awaited<ReturnType<typeof issueInviteLink>> | null = null;
      try {
        invite = await issueInviteLink(outcome.userId, admin.email);
      } catch (error: unknown) {
        logQuietly("error", "admin.invite_issue_failed", { userId: outcome.userId, error: errorMessage(error) });
      }
      const link =
        invite?.kind === "issued" ? { url: invite.url, mailed: invite.mailed, mailEnabled: invite.mailEnabled } : null;
      return NextResponse.json(
        { userId: outcome.userId, password: outcome.password, invite: link },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }
    case "exists":
      return NextResponse.json({ error: "exists", code: "exists", userId: outcome.userId }, { status: 409 });
    case "bad_email":
      return badRequest(outcome.kind);
  }
}
