/**
 * The agent call event: one `agent_call` per request an identified agent
 * makes — every protocol method of the online connection. Product events
 * only see actions that changed something; this is the record of everything else, so
 * a connected agent that never creates a project can still be read step by step.
 *
 * It rides the same sink as every other product event: same identity, same surface
 * label, same silent failure.
 */

import { captureProductEvent, reportQuietly } from "@/lib/product-events/capture";

/** How the agent reaches the product. */
export type ConnectionKind = "online" | "embedded";

/** The two outcomes a call is recorded with. */
export type CallOutcome = "ok" | "error";

/**
 * Reasons a call fails without the operation naming one of its own. An operation's
 * own refusal code, when it states one, travels instead of these.
 */
export type CallFailure =
  | "refused"
  | "unknown_method"
  | "invalid_request"
  | "internal_error"
  | "aborted";

/** The cap on the error text an event carries. */
export const ERROR_TEXT_MAX = 1000;

/** Who made the call and through what; fixed for every call on one request. */
export interface CallOrigin {
  userId: string;
  /** The tool's name, or how to find it after the response so the lookup costs nothing. */
  client: string | (() => Promise<string | null>);
  connection: ConnectionKind;
}

/** One finished call as the instrumentation observed it. */
export interface AgentCall {
  method: string;
  /** The operation's name for a tool call; empty for everything else. */
  operation: string;
  outcome: CallOutcome;
  /** Empty on success. */
  reason: string;
  /** Empty on success and when the agent received nothing (an abort, a notification). */
  errorText: string;
  durationMs: number;
  /**
   * How to find the project the call was addressed to, resolved after the response
   * so the lookup costs the agent nothing. Null when the call names no single project.
   */
  project: (() => Promise<string | null>) | null;
}

/** A client that gave no name still needs a value a breakdown can group by. */
export function clientLabel(name: string | null | undefined): string {
  const trimmed = name?.trim() ?? "";
  return trimmed === "" ? "unknown" : trimmed;
}

/** Keep the error text within the cap. */
export function clipErrorText(text: string): string {
  if (text.length <= ERROR_TEXT_MAX) return text;
  const cut = text.slice(0, ERROR_TEXT_MAX);
  // A cut between a surrogate pair would leave half a character at the end.
  return /[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut;
}

/** The labels of one event, built apart from the send so tests can assert them. */
export function agentCallProperties(
  origin: Pick<CallOrigin, "connection">,
  client: string | null,
  call: AgentCall,
  projectId: string | null,
): Record<string, string | number> {
  return {
    method: call.method,
    operation: call.operation,
    client: clientLabel(client),
    connection: origin.connection,
    project_id: projectId ?? "",
    outcome: call.outcome,
    reason: call.outcome === "error" ? call.reason : "",
    error_text: call.outcome === "error" ? clipErrorText(call.errorText) : "",
    duration_ms: Math.max(0, Math.round(call.durationMs)),
  };
}

/** Run a label lookup; a failed one costs the label, never the event. */
async function lookup(find: (() => Promise<string | null>) | null): Promise<string | null> {
  if (!find) return null;
  try {
    return await find();
  } catch (_error: unknown) {
    return null;
  }
}

/** Record one call. Never throws and never delays the caller. */
export function captureAgentCall(origin: CallOrigin, call: AgentCall): void {
  const send = (client: string | null, projectId: string | null): void =>
    captureProductEvent({
      name: "agent_call",
      userId: origin.userId,
      surface: "agent",
      properties: agentCallProperties(origin, client, call, projectId),
    });
  // Labels already in hand: send now, like every other event with nothing to read.
  if (typeof origin.client === "string" && call.project === null) {
    send(origin.client, null);
    return;
  }
  const findClient = origin.client;
  reportQuietly(async () => {
    const client = typeof findClient === "string" ? findClient : await lookup(findClient);
    send(client, await lookup(call.project));
  });
}
