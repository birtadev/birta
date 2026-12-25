import { NextResponse } from "next/server";

import { refused, sessionUser, unauthorized } from "@/lib/webhooks/session";
import { createWebhook, isInputProblem, listWebhooks, parseWebhookInput } from "@/lib/webhooks/store";

// The account's webhooks. Session only — see lib/webhooks/session.ts.

/** The person's webhooks; the key is never part of the answer. */
export async function GET(req: Request): Promise<NextResponse> {
  const userId = await sessionUser(req);
  if (userId === null) return unauthorized();
  return NextResponse.json(
    { webhooks: await listWebhooks(userId) },
    { headers: { "cache-control": "no-store" } },
  );
}

/** Add a webhook. */
export async function POST(req: Request): Promise<NextResponse> {
  const userId = await sessionUser(req);
  if (userId === null) return unauthorized();
  const input = parseWebhookInput(await req.json().catch(() => null));
  if (isInputProblem(input)) return refused(input);
  const webhook = await createWebhook(userId, input);
  if (webhook === null) {
    return NextResponse.json(
      { error: "This account already has as many webhooks as it can hold.", code: "too_many" },
      { status: 409 },
    );
  }
  return NextResponse.json({ webhook }, { status: 201 });
}
