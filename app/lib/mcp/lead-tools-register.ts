// Registration of the online MCP's lead tools. Names, schemas and
// descriptions come from the shared spec in @/lib/publish.

import type { McpServer } from "@modelcontextprotocol/server";

import { LEAD_TOOL_SPECS } from "@/lib/publish";

import { getLeadTool, listLeadsTool } from "./lead-tools";
import { asContent } from "./shared";

/** Bind the lead tools to a server for one authenticated owner. */
export function registerLeadTools(server: McpServer, ownerId: string): void {
  server.registerTool(
    "list_leads",
    LEAD_TOOL_SPECS.list_leads,
    async ({ project, form, unread_only: unreadOnly }) =>
      asContent(await listLeadsTool(ownerId, project, form, unreadOnly)),
  );

  server.registerTool("get_lead", LEAD_TOOL_SPECS.get_lead, async ({ project, lead }) =>
    asContent(await getLeadTool(ownerId, project, lead)),
  );
}
