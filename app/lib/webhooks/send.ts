// How a webhook call leaves the process: one JSON POST in the shape a
// Grok Bot routine takes — the key, when there is one, as a Bearer token, the event as
// the body. Any 2xx means the receiver accepted the call; nothing more is read from it.

import { postJson, type WebhookResult } from "@/lib/mcp/events/webhook";

/** One call: where, with which key, and what. */
export interface WebhookCall {
  url: string;
  key: string | null;
  body: string;
}

export type SendCall = (call: WebhookCall) => Promise<WebhookResult>;

// Every call says it is one. A webhook may be pointed at a form of a Birta site, where
// its call arrives as a submission; the intake reads this mark and does not call
// webhooks for that lead in turn, so no arrangement of webhooks and forms can loop.
export const WEBHOOK_MARK = "x-birta-webhook";

const REAL: SendCall = async (call) =>
  await postJson(call.url, call.body, {
    [WEBHOOK_MARK]: "1",
    ...(call.key === null ? {} : { authorization: `Bearer ${call.key}` }),
  });

let send: SendCall = REAL;

/** Swap the sender for a test; undefined restores the real one. */
export function setTestWebhookSender(next: SendCall | undefined): void {
  send = next ?? REAL;
}

/** Send one call with the sender in effect. */
export async function sendCall(call: WebhookCall): Promise<WebhookResult> {
  return await send(call);
}
