import { NextResponse } from "next/server";

import { createSlidingWindow } from "@/lib/rate-limit";
import { sendTest } from "@/lib/webhooks/deliver";
import { refused, sessionUser, unauthorized } from "@/lib/webhooks/session";
import { field, isWebhookUrl, keyFrom, storedKey } from "@/lib/webhooks/store";

// "Send test": one call to the address and key as they stand in the
// window, saved or not. Session only — see lib/webhooks/session.ts.

// Every test is a request Birta makes to an address of the person's choosing, so one
// account gets a handful a minute — plenty for trying an address, useless for a flood.
const WINDOW_SECONDS = 60;
const MAX_TESTS = 10;
const tests = createSlidingWindow("webhook-test");

export async function POST(req: Request): Promise<NextResponse> {
  const userId = await sessionUser(req);
  if (userId === null) return unauthorized();
  const body: unknown = await req.json().catch(() => null);
  const url = field(body, "url");
  if (typeof url !== "string" || !isWebhookUrl(url.trim())) return refused("bad_url");
  const typed = keyFrom(field(body, "key"));
  if (typeof typed === "string") return refused(typed);
  // The key field of a saved webhook opens empty: untouched, it means the stored key.
  const id = field(body, "id");
  const key =
    typed.key === undefined && typeof id === "string" ? await storedKey(userId, id) : (typed.key ?? null);
  if (!(await tests.allow(userId, WINDOW_SECONDS, MAX_TESTS))) {
    return NextResponse.json(
      { error: "Too many tests. Try again in a minute.", code: "too_many" },
      { status: 429 },
    );
  }
  const result = await sendTest(url.trim(), key);
  return NextResponse.json(
    result.ok
      ? { ok: true, status: result.status }
      : { ok: false, status: result.status, reason: result.error },
  );
}
