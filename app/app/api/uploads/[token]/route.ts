import { NextResponse } from "next/server";

import { captureAgentCall } from "@/lib/agent-calls/event";
import { logger } from "@/lib/logger";
import { chatClient } from "@/lib/mcp/chat-client";
import { receiveUpload } from "@/lib/uploads/receive";

// The event's method: the request kind and the address without its secret part.
const METHOD = "POST /api/uploads/[token]";
const OPERATION = "upload_files";
const NO_STORE = { "cache-control": "no-store" };

/**
 * A send of files into a draft by its upload address. The address itself
 * is the credential — whoever holds it acts as the person whose connection asked for
 * it — so there is no session or token check here beyond the address.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const started = performance.now();
  const { token } = await params;
  let reply: Awaited<ReturnType<typeof receiveUpload>>;
  try {
    reply = await receiveUpload(req, token);
  } catch (e: unknown) {
    // Something under the send broke (the database, most likely): still a JSON answer.
    logger.error("upload.receive_failed", { error: e instanceof Error ? e.message : String(e) });
    const text = "Storage error: the send could not be handled. Send again to the same upload address.";
    return NextResponse.json({ refused: true, reason: "failed", text }, { status: 500, headers: NO_STORE });
  }
  // Never issued: no answer fields and no call event, as a refusal before any call.
  if (reply === null) return new NextResponse(null, { status: 404, headers: NO_STORE });

  const { answer, address } = reply;
  const refused = answer.body.refused === true;
  const reason = answer.body.reason;
  const text = answer.body.text;
  captureAgentCall(
    {
      userId: address.userId,
      client: async () => (await chatClient(address.clientId)).name,
      connection: "online",
    },
    {
      method: METHOD,
      operation: OPERATION,
      outcome: refused ? "error" : "ok",
      reason: refused && typeof reason === "string" ? reason : "",
      errorText: refused && typeof text === "string" ? text : "",
      durationMs: performance.now() - started,
      project: async () => address.projectId,
    },
  );
  return NextResponse.json(answer.body, { status: answer.status, headers: NO_STORE });
}
