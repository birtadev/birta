import { NextResponse } from "next/server";

import { refused, sessionUser, unauthorized } from "@/lib/webhooks/session";
import {
  deleteWebhook,
  field,
  isInputProblem,
  parseWebhookInput,
  setWebhookEnabled,
  updateWebhook,
} from "@/lib/webhooks/store";

// One webhook of the account. Session only — see lib/webhooks/session.ts.
// Somebody else's webhook answers exactly like one that does not exist.

interface Context {
  params: Promise<{ id: string }>;
}

function notFound(): NextResponse {
  return NextResponse.json({ error: "No such webhook.", code: "not_found" }, { status: 404 });
}

/** The row's switch sends only its position; the window sends the whole webhook. */
function enabledOnly(body: unknown): boolean | null {
  if (typeof body !== "object" || body === null) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "enabled") return null;
  const value = field(body, "enabled");
  return typeof value === "boolean" ? value : null;
}

/** Switch the webhook on or off, or save it as edited. */
export async function PATCH(req: Request, context: Context): Promise<NextResponse> {
  const userId = await sessionUser(req);
  if (userId === null) return unauthorized();
  const { id } = await context.params;
  const body: unknown = await req.json().catch(() => null);
  const enabled = enabledOnly(body);
  if (enabled !== null) {
    const switched = await setWebhookEnabled(userId, id, enabled);
    return switched === null ? notFound() : NextResponse.json({ webhook: switched });
  }
  const input = parseWebhookInput(body);
  if (isInputProblem(input)) return refused(input);
  const webhook = await updateWebhook(userId, id, input);
  return webhook === null ? notFound() : NextResponse.json({ webhook });
}

/** Remove the webhook. */
export async function DELETE(req: Request, context: Context): Promise<NextResponse> {
  const userId = await sessionUser(req);
  if (userId === null) return unauthorized();
  const { id } = await context.params;
  return (await deleteWebhook(userId, id)) ? NextResponse.json({ ok: true }) : notFound();
}
