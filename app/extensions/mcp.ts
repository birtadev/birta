import type { McpExtension } from "@/lib/extension-points/mcp";

/** Nobody watches an instance's tool calls. */
export const mcp: McpExtension = {
  wrap: (handler) => handler,
  watch: () => async (): Promise<void> => {},
};
