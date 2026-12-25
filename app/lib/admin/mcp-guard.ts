// Bans and blocks on the online MCP: a banned account's every tool call is refused,
// and a call that changes a blocked project is refused while reads go on. Applied as
// each tool is registered rather than inside each tool, so a tool added later is
// covered without anyone remembering to: whether it changes anything is already
// declared by its annotations (readOnlyHint), which every tool carries.

import type { McpServer } from "@modelcontextprotocol/server";

import { logQuietly } from "@/lib/logger";
import { asContent } from "@/lib/mcp/shared";
import { projectForUser } from "@/lib/projects/access";

import { accountBannedText, projectBlockedText } from "./refusals";
import { isBanned, isProjectBlocked } from "./state";

// Changing tools that stay open on a blocked project: the owner may still remove
// a participant. Creating a project touches no existing one; only the ban stops it.
const OPEN_WHILE_BLOCKED = new Set(["revoke_access", "create_project"]);

type Handler = (...args: unknown[]) => unknown;

/** Narrow an unknown to a plain record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Narrow an unknown to a callable tool handler. */
function isHandler(value: unknown): value is Handler {
  return typeof value === "function";
}

/** Whether the tool declares itself read-only; an undeclared tool counts as changing. */
function readsOnly(config: Record<string, unknown>): boolean {
  const annotations = config.annotations;
  return isRecord(annotations) && annotations.readOnlyHint === true;
}

/** The refusal to answer this call with, or null to let the tool run. */
async function refusalFor(
  ownerId: string,
  name: string,
  changes: boolean,
  input: unknown,
): Promise<string | null> {
  if (await isBanned(ownerId)) return accountBannedText();
  if (!changes || OPEN_WHILE_BLOCKED.has(name)) return null;
  const slug = isRecord(input) ? input.project : undefined;
  if (typeof slug !== "string") return null;
  // An address the caller cannot reach is left to the tool's own non-probing refusal.
  const hit = await projectForUser(ownerId, slug);
  if (hit && (await isProjectBlocked(hit.project))) return projectBlockedText();
  return null;
}

/**
 * Wrap every tool registered on this server from now on with the ban and block
 * refusals. Call before any tool is registered: the SDK keeps its tool table private,
 * so the hook sits on the public registerTool instead.
 */
export function guardMcpTools(server: McpServer, ownerId: string): void {
  const register: unknown = Reflect.get(server, "registerTool");
  if (!isHandler(register)) {
    // Failing open here would let a banned account act: loudly, and nothing registers.
    logQuietly("error", "admin.mcp_guard.unrecognised_sdk", {});
    throw new Error("MCP registerTool not found; cannot apply the ban and block guard.");
  }
  const original = register.bind(server);
  Reflect.set(server, "registerTool", (name: unknown, config: unknown, callback: unknown): unknown => {
    if (typeof name !== "string" || !isRecord(config) || !isHandler(callback)) {
      return original(name, config, callback);
    }
    const changes = !readsOnly(config);
    // A tool with an input schema gets (args, ctx); one without gets (ctx) alone.
    const takesInput = config.inputSchema !== undefined;
    const guarded = async (...args: unknown[]): Promise<unknown> => {
      const input = takesInput ? args[0] : undefined;
      const refusal = await refusalFor(ownerId, name, changes, input);
      return refusal === null ? callback(...args) : asContent({ text: refusal, isError: true });
    };
    return original(name, config, guarded);
  });
}
