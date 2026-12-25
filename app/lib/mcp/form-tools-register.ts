// Registration of the online MCP's lead-form tools. Names, schemas and
// descriptions come from the shared spec in @/lib/publish.

import type { McpServer } from "@modelcontextprotocol/server";

import { FORM_TOOL_SPECS } from "@/lib/publish";

import {
  createFormTool,
  deleteFormTool,
  getFormTool,
  listFormsTool,
  updateFormTool,
} from "./form-tools";
import { asContent } from "./shared";

/** Bind the form tools to a server for one authenticated owner. */
export function registerFormTools(server: McpServer, ownerId: string): void {
  server.registerTool("list_forms", FORM_TOOL_SPECS.list_forms, async ({ project }) =>
    asContent(await listFormsTool(ownerId, project)),
  );

  server.registerTool("get_form", FORM_TOOL_SPECS.get_form, async ({ project, form }) =>
    asContent(await getFormTool(ownerId, project, form)),
  );

  server.registerTool(
    "create_form",
    FORM_TOOL_SPECS.create_form,
    async ({ project, form, label, fields }) =>
      asContent(await createFormTool(ownerId, project, form, label, fields)),
  );

  server.registerTool(
    "update_form",
    FORM_TOOL_SPECS.update_form,
    async ({ project, form, label, fields }) =>
      asContent(await updateFormTool(ownerId, project, form, label, fields)),
  );

  server.registerTool("delete_form", FORM_TOOL_SPECS.delete_form, async ({ project, form }) =>
    asContent(await deleteFormTool(ownerId, project, form)),
  );
}
