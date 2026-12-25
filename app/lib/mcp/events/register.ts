// Wiring the events extension into the online MCP server. The SDK knows
// nothing of it, so the capability is declared and the methods are registered as
// plain request handlers; parameters are checked here so a malformed call is -32602,
// not an internal error.

import type { McpServer } from "@modelcontextprotocol/server";
import { ProtocolError } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { McpCaller } from "@/lib/mcp/session";

import { poll } from "./poll";
import { EventErrorCode, eventList, subscribe, unsubscribe } from "./subscriptions";

const Args = z.record(z.string(), z.unknown()).optional();

const SubscribeParams = z.object({
  name: z.string(),
  arguments: Args,
  delivery: z.object({ mode: z.string(), url: z.string().optional(), secret: z.string().optional() }),
  ttlMs: z.number().int().positive().nullable().optional(),
});

const PollParams = z.object({
  name: z.string(),
  arguments: Args,
  cursor: z.string().nullable().optional(),
  // Taken and not applied: mentions are kept, so there is no retention floor to set.
  maxAgeMs: z.number().nullable().optional(),
  maxEvents: z.number().int().positive().nullable().optional(),
});

const UnsubscribeParams = z.object({
  name: z.string(),
  arguments: Args,
  delivery: z.object({ url: z.string() }),
});

// The SDK only routes by method; params are parsed by the handler, so a malformed call
// gets our -32602 message rather than the SDK's.
const ANY_PARAMS = { params: z.unknown() };

// SEP-3415 declares the extension under `extensions`, where Claude Code reads it; ChatGPT
// still reads the prototype's top-level `events`, a key the SDK's type does not know, so
// both stay. `tools` is only the overlap that lets the type accept the unknown key.
const EVENTS_CAPABILITY = {
  tools: {},
  extensions: { "io.modelcontextprotocol/events": {} },
  events: { listChanged: false },
};

/** Parse params or answer -32602 with what was wrong. */
function parse<T>(schema: z.ZodType<T>, params: unknown): T {
  const result = schema.safeParse(params ?? {});
  if (!result.success) throw new ProtocolError(EventErrorCode.InvalidParams, z.prettifyError(result.error));
  return result.data;
}

/** Declare the events capability and answer its methods for this caller. */
export function registerEvents(server: McpServer, caller: McpCaller): void {
  server.server.registerCapabilities(EVENTS_CAPABILITY);
  server.server.setRequestHandler("events/list", ANY_PARAMS, () => eventList());
  server.server.setRequestHandler("events/subscribe", ANY_PARAMS, async (raw) => {
    return await subscribe(caller, parse(SubscribeParams, raw));
  });
  server.server.setRequestHandler("events/poll", ANY_PARAMS, async (raw) => {
    const params = parse(PollParams, raw);
    return await poll(caller, { ...params, maxEvents: params.maxEvents ?? undefined });
  });
  server.server.setRequestHandler("events/unsubscribe", ANY_PARAMS, async (raw) => {
    const params = parse(UnsubscribeParams, raw);
    return await unsubscribe(caller, { name: params.name, arguments: params.arguments, url: params.delivery.url });
  });
}
