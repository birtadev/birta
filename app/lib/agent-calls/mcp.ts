/**
 * Agent call events for the online connection: every protocol method a
 * chat sends — handshake, listings, tool calls, notifications — is recorded once,
 * after it is answered.
 *
 * The hook sits on the protocol's request middleware rather than on each tool, because
 * the calls that matter most for diagnosis never reach a tool: an unknown operation,
 * arguments that fail the schema, a method nobody serves. Middleware has no wildcard,
 * so the methods a client may send are named here and anything else is caught by the
 * fallback handler. Notifications have no middleware: their table is private to the
 * SDK and read defensively — a shape this does not recognise simply records nothing.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";

import { logQuietly } from "@/lib/logger";

import { captureAgentCall, type AgentCall, type CallOrigin } from "./event";
import { projectBySlug, projectCreatedSince } from "./project";

/** Any handler or tool callback; called through, never inspected. */
type Handler = (...args: unknown[]) => unknown;

/** The slice of a JSON-RPC message this needs. */
interface Message {
  method: string;
  params?: Record<string, unknown>;
}

/** The slice of the SDK's per-request context this needs. */
interface Extra {
  signal?: AbortSignal;
  /** The request's JSON-RPC id, which ties a tool's throw to its call. */
  id?: string | number;
}

/**
 * The request methods a client of either protocol era may send this server: the
 * handshake and discovery, the listings and calls, and the events extension. One the
 * server does not serve still passes its middleware and is answered as unknown, so the
 * list may be generous.
 */
const WATCHED_METHODS = [
  "initialize",
  "server/discover",
  "ping",
  "tools/list",
  "tools/call",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "prompts/list",
  "prompts/get",
  "completion/complete",
  "logging/setLevel",
  "events/list",
  "events/subscribe",
  "events/unsubscribe",
] as const;

/** The SDK's own sentence for arguments that failed a tool's schema. */
const INPUT_INVALID = "Input validation error";
/** The SDK's own sentence for a tool whose answer broke its declared shape. */
const OUTPUT_INVALID = "Output validation error";

/** Narrow a value to a callable without asserting its signature. */
function isHandler(value: unknown): value is Handler {
  return typeof value === "function";
}

/** Narrow a value to a plain object whose fields can be read by name. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read a JSON-RPC message the SDK hands its handlers. */
function asMessage(value: unknown): Message | null {
  if (!isRecord(value) || typeof value.method !== "string") return null;
  return { method: value.method, params: isRecord(value.params) ? value.params : undefined };
}

/** The operation a tool call names; empty for every other method. */
function operationOf(message: Message): string {
  return typeof message.params?.name === "string" ? message.params.name : "";
}

/** Read the per-request context (`ctx.mcpReq`), tolerating its absence. */
function asExtra(value: unknown): Extra {
  if (!isRecord(value) || !isRecord(value.mcpReq)) return {};
  const req = value.mcpReq;
  const extra: Extra = {};
  if (req.signal instanceof AbortSignal) extra.signal = req.signal;
  if (typeof req.id === "string" || typeof req.id === "number") extra.id = req.id;
  return extra;
}

/** The text a tool result carries, as the agent reads it. */
function resultText(result: unknown): string {
  if (!isRecord(result) || !Array.isArray(result.content)) return "";
  return result.content
    .map((part: unknown) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
    .filter((text) => text !== "")
    .join("\n");
}

/** Whether a tool result is a refusal. */
function isErrorResult(result: unknown): boolean {
  return isRecord(result) && result.isError === true;
}

/** The reason for a thrown protocol error, by its JSON-RPC code. */
function reasonForThrown(error: unknown): string {
  if (!(error instanceof ProtocolError)) return "internal_error";
  if (error.code === ProtocolErrorCode.MethodNotFound) return "unknown_method";
  if (error.code === ProtocolErrorCode.InvalidParams) return "invalid_request";
  return "internal_error";
}

/** The SDK's private notification table, when it still looks like one. */
function notificationTable(target: McpServer["server"]): Map<string, unknown> | null {
  const table: unknown = Reflect.get(target, "_notificationHandlers");
  return table instanceof Map ? table : null;
}

/** What to record about a tool call once it has answered. */
interface ToolOutcome {
  operation: string;
  outcome: AgentCall["outcome"];
  reason: string;
  errorText: string;
}

/**
 * Classify a tool call's answer. A tool that threw is marked by the wrapped handler;
 * the SDK folds that throw into an ordinary refusal, so the mark is the only way to
 * tell a crash from a deliberate "no".
 */
function toolOutcome(
  operation: string,
  result: unknown,
  known: (name: string) => boolean,
  crashed: boolean,
): ToolOutcome {
  if (!isErrorResult(result)) return { operation, outcome: "ok", reason: "", errorText: "" };
  const errorText = resultText(result);
  let reason = "refused";
  if (!known(operation)) reason = "unknown_method";
  else if (errorText.includes(INPUT_INVALID)) reason = "invalid_request";
  else if (crashed || errorText.includes(OUTPUT_INVALID)) reason = "internal_error";
  return { operation, outcome: "error", reason, errorText };
}

/** The project a tool call is about. */
function projectOf(
  origin: CallOrigin,
  outcome: ToolOutcome,
  args: unknown,
  startedAt: Date,
): AgentCall["project"] {
  if (outcome.operation === "create_project") {
    return outcome.outcome === "ok" ? projectCreatedSince(origin.userId, startedAt) : null;
  }
  if (isRecord(args) && typeof args.project === "string" && args.project !== "") {
    return projectBySlug(origin.userId, args.project);
  }
  return null;
}

/**
 * Wrap every tool registered from now on so a throw inside it is remembered against
 * the request that caused it, by the request id the tool's context carries. The SDK
 * keeps its tool table private, so the hook sits on the public registerTool.
 */
function markCrashes(server: McpServer, crashed: Set<string | number>): (name: string) => boolean {
  const register: unknown = Reflect.get(server, "registerTool");
  if (!isHandler(register)) {
    // Without the hook every name counts as known: no unknown_method, no crash marks.
    logQuietly("warn", "agent_calls.unrecognised_sdk", { method: "registerTool" });
    return () => true;
  }
  const names = new Set<string>();
  const original = register.bind(server);
  Reflect.set(server, "registerTool", (name: unknown, config: unknown, callback: unknown): unknown => {
    if (typeof name === "string") names.add(name);
    if (!isHandler(callback)) return original(name, config, callback);
    const marked = async (...args: unknown[]): Promise<unknown> => {
      try {
        return await callback(...args);
      } catch (error: unknown) {
        const id = asExtra(args.at(-1)).id;
        if (id !== undefined) crashed.add(id);
        throw error;
      }
    };
    return original(name, config, marked);
  });
  return (name: string) => names.has(name);
}

/** How a wrapped request handler finished: its result, or what it threw. */
type Answer = { threw: false; result: unknown } | { threw: true; thrown: unknown };

/** Record a request that finished, however it finished. */
function recordRequest(
  origin: CallOrigin,
  message: Message,
  extra: Extra,
  startedAt: Date,
  answer: Answer,
  tools: { known: (name: string) => boolean; crashed: boolean },
): void {
  const durationMs = Date.now() - startedAt.getTime();
  const base = { method: message.method, durationMs };
  const operation = operationOf(message);
  if (extra.signal?.aborted === true) {
    captureAgentCall(origin, {
      ...base,
      operation,
      outcome: "error",
      reason: "aborted",
      errorText: "",
      project: null,
    });
    return;
  }
  if (answer.threw) {
    // SDK v2 answers a call to a tool it does not have with a thrown -32602.
    const unknownTool = message.method === "tools/call" && !tools.known(operation);
    captureAgentCall(origin, {
      ...base,
      operation,
      outcome: "error",
      reason: unknownTool ? "unknown_method" : reasonForThrown(answer.thrown),
      errorText: answer.thrown instanceof Error ? answer.thrown.message : String(answer.thrown),
      project: null,
    });
    return;
  }
  if (message.method !== "tools/call") {
    captureAgentCall(origin, {
      ...base,
      operation: "",
      outcome: "ok",
      reason: "",
      errorText: "",
      project: null,
    });
    return;
  }
  const outcome = toolOutcome(operation, answer.result, tools.known, tools.crashed);
  captureAgentCall(origin, {
    ...base,
    ...outcome,
    project: projectOf(origin, outcome, message.params?.arguments, startedAt),
  });
}

/** The SDK's request middleware: the request, its context and the handler it wraps. */
type Middleware = (request: unknown, ctx: unknown, next: (request: unknown, ctx: unknown) => Promise<unknown>) => Promise<unknown>;

/** Record one request's answer after it is produced, around whatever answers it. */
function recordingMiddleware(
  origin: CallOrigin,
  known: (name: string) => boolean,
  crashed: Set<string | number>,
): Middleware {
  return async (request, ctx, next) => {
    const startedAt = new Date();
    const message = asMessage(request) ?? { method: "unknown" };
    const extra = asExtra(ctx);
    const finish = (answer: Answer): void => {
      const crashedHere = extra.id !== undefined && crashed.has(extra.id);
      recordRequest(origin, message, extra, startedAt, answer, { known, crashed: crashedHere });
    };
    try {
      const result = await next(request, ctx);
      finish({ threw: false, result });
      return result;
    } catch (error: unknown) {
      finish({ threw: true, thrown: error });
      throw error;
    }
  };
}

/** Wrap one notification handler: accepted unless it throws. */
function wrapNotification(origin: CallOrigin, original: Handler): Handler {
  return async (...args: unknown[]): Promise<unknown> => {
    const startedAt = new Date();
    const method = asMessage(args[0])?.method ?? "unknown";
    const record = (outcome: AgentCall["outcome"], reason: string): void =>
      captureAgentCall(origin, {
        method,
        operation: "",
        outcome,
        reason,
        errorText: "",
        durationMs: Date.now() - startedAt.getTime(),
        project: null,
      });
    try {
      const result = await original(...args);
      record("ok", "");
      return result;
    } catch (error: unknown) {
      record("error", "internal_error");
      throw error;
    }
  };
}

/**
 * Instrument a server. Call before any tool is registered: crash marks and the set of
 * known tools hook tool registration. Request middleware applies to handlers
 * registered later as well.
 */
export function instrumentMcpServer(server: McpServer, origin: CallOrigin): void {
  const protocol = server.server;
  const crashed = new Set<string | number>();
  const known = markCrashes(server, crashed);
  const middleware = recordingMiddleware(origin, known, crashed);

  const watched = new Set<string>();
  for (const method of WATCHED_METHODS) {
    try {
      protocol.use(method, middleware as Parameters<typeof protocol.use>[1]);
      watched.add(method);
    } catch (error: unknown) {
      // A method this side can never receive: the SDK refuses middleware on it.
      logQuietly("warn", "agent_calls.method_not_watched", {
        method,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const notifications = notificationTable(protocol);
  if (notifications) {
    for (const [method, handler] of notifications) {
      if (isHandler(handler)) notifications.set(method, wrapNotification(origin, handler));
    }
  } else {
    logQuietly("warn", "agent_calls.unrecognised_sdk", { table: "_notificationHandlers" });
  }

  // Methods nobody serves: the SDK would answer them without a trace, so these record
  // the refusal and give the SDK's own answer. A watched one was recorded already.
  protocol.fallbackRequestHandler = async (request, ctx): Promise<never> => {
    const refuse = async (): Promise<never> => {
      throw new ProtocolError(ProtocolErrorCode.MethodNotFound, "Method not found");
    };
    if (watched.has(request.method)) return await refuse();
    await middleware(request, ctx, refuse);
    // Unreachable: the middleware always rethrows the refusal above.
    return await refuse();
  };
  protocol.fallbackNotificationHandler = async (notification: unknown): Promise<void> => {
    captureAgentCall(origin, {
      method: asMessage(notification)?.method ?? "unknown",
      operation: "",
      outcome: "error",
      reason: "unknown_method",
      errorText: "",
      // Nothing ran to time: the SDK has no handler for it.
      durationMs: 0,
      project: null,
    });
  };
}
