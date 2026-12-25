// Registration of the online connection's project-settings tools. Names,
// schemas and descriptions come from the shared spec in @/lib/publish.

import type { McpServer } from "@modelcontextprotocol/server";

import { z } from "zod";

import { SETTINGS_TOOL_SPECS } from "@/lib/publish";
import { PASSWORD_MIN_LENGTH } from "@/lib/publish/projects-access";

import {
  connectDomainTool,
  disconnectDomainTool,
  verifyDomainTool,
} from "./domain-tools";
import {
  projectSettingsTool,
  changeRoleTool,
  revokeAccessTool,
  setProjectAccessTool,
  shareProjectTool,
} from "./settings-tools";
import { asContent } from "./shared";

// What the panel's own agent reads for set_project_access: it sets the password, so the
// shared text ("there is no password here") would send it to the access window instead.
// Outside clients keep the shared spec untouched — the stores review that one.
const EMBEDDED_SET_PROJECT_ACCESS = {
  ...SETTINGS_TOOL_SPECS.set_project_access,
  description:
    "Change who opens the project's site, the role of whoever opens it by link, whether search " +
    "engines index it, or the password on the link. That setting covers the project address and " +
    "its own domain; version and draft addresses always open only for the owner and the people " +
    "invited. Pass only what changes — the rest stays as it was. Only the project's owner can do this.",
  inputSchema: {
    ...SETTINGS_TOOL_SPECS.set_project_access.inputSchema,
    // Unknown like the shared spec's field: the tool reads the value and says what is wrong
    // with it, where a schema refusal would name a type and nothing else.
    password: z
      .unknown()
      .optional()
      .describe(
        `Text of at least ${PASSWORD_MIN_LENGTH} characters sets or replaces the password asked of ` +
          'whoever opens the site by link; false switches it off. It guards only with access "link"',
      ),
  },
};

/** Bind the settings tools to a server for one authenticated owner. */
export function registerSettingsTools(server: McpServer, ownerId: string, embedded: boolean): void {
  server.registerTool(
    "project_settings",
    SETTINGS_TOOL_SPECS.project_settings,
    async ({ project }) => asContent(await projectSettingsTool(ownerId, project)),
  );

  server.registerTool(
    "set_project_access",
    embedded ? EMBEDDED_SET_PROJECT_ACCESS : SETTINGS_TOOL_SPECS.set_project_access,
    async ({ project, access, link_role, indexing, password }) =>
      asContent(
        await setProjectAccessTool(ownerId, project, { access, linkRole: link_role, indexing, password }, embedded),
      ),
  );

  server.registerTool(
    "share_project",
    SETTINGS_TOOL_SPECS.share_project,
    async ({ project, emails, role }) => asContent(await shareProjectTool(ownerId, project, emails, role)),
  );

  server.registerTool(
    "change_role",
    SETTINGS_TOOL_SPECS.change_role,
    async ({ project, email, role }) => asContent(await changeRoleTool(ownerId, project, email, role)),
  );

  server.registerTool(
    "revoke_access",
    SETTINGS_TOOL_SPECS.revoke_access,
    async ({ project, email, confirm }) =>
      asContent(await revokeAccessTool(ownerId, project, email, confirm)),
  );

  server.registerTool(
    "connect_domain",
    SETTINGS_TOOL_SPECS.connect_domain,
    async ({ project, domain }) => asContent(await connectDomainTool(ownerId, project, domain)),
  );

  server.registerTool("verify_domain", SETTINGS_TOOL_SPECS.verify_domain, async ({ project }) =>
    asContent(await verifyDomainTool(ownerId, project)),
  );

  server.registerTool(
    "disconnect_domain",
    SETTINGS_TOOL_SPECS.disconnect_domain,
    async ({ project, confirm }) => asContent(await disconnectDomainTool(ownerId, project, confirm)),
  );
}
