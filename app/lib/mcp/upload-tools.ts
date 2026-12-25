// The upload address of a draft on the online connection: a short-lived
// URL an agent that can make its own HTTP requests sends files to, instead of carrying
// them base64-encoded through tool calls. The built-in agent never gets this tool —
// its attachments go through its own operation.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { TOOL_ADDS_OPEN_WORLD } from "@/lib/publish";

import { getPublicBaseUrl } from "@/lib/config";
import { uploadLimitRefusal } from "@/lib/uploads/rate-limit";
import { issueUploadAddress } from "@/lib/uploads/repo";

import { isRefusal, resolveDraft } from "./draft-target";
import { asContent, type ToolText } from "./shared";

// How a send is made, said by the tool itself: the server is listed in the stores
// without the plugin, so nothing here may lean on a skill being installed.
const HOW_TO_SEND =
  "Send one HTTP POST to it: multipart/form-data with one part per file, each part's file " +
  "name being the file's path in the draft, or a zip archive (content-type application/zip) " +
  "whose root is the draft's root.";

/** The address of one upload: the service's base plus the token's route. */
function uploadUrl(token: string): string {
  return `${getPublicBaseUrl()}/api/uploads/${token}`;
}

/** Issue a new upload address for a draft, refused exactly like a per-file edit would be. */
export async function uploadAddressTool(
  ownerId: string,
  clientId: string,
  projectSlug: string,
  version: number,
): Promise<ToolText> {
  const resolved = await resolveDraft(ownerId, projectSlug, version);
  if (isRefusal(resolved)) return { text: resolved.text, isError: true };
  const overLimit = await uploadLimitRefusal(ownerId);
  if (overLimit !== null) return { text: overLimit, isError: true };
  const issued = await issueUploadAddress({
    publicationId: resolved.target.id,
    version: resolved.target.version,
    projectId: resolved.project.id,
    projectSlug: resolved.project.slug,
    userId: ownerId,
    clientId,
  });
  return {
    text:
      `Upload address for draft version ${resolved.target.version}: ${uploadUrl(issued.token)} — ` +
      `it takes one send until ${issued.expiresAt.toISOString()}. ${HOW_TO_SEND}`,
    isError: false,
  };
}

/** Register the upload-address tool for one connection that is not the built-in agent. */
export function registerUploadTool(server: McpServer, ownerId: string, clientId: string): void {
  server.registerTool(
    "get_upload_address",
    {
      title: "Get an address to upload files into a draft",
      annotations: TOOL_ADDS_OPEN_WORLD,
      description:
        "Get a short-lived address that takes one HTTP send of files into a draft, merged over " +
        "its files. Each call counts toward the account's hourly and daily upload limits. " +
        `${HOW_TO_SEND} The send is answered with JSON ` +
        "fields refused, reason, version, written [{path, bytes}], rejected [{path, reason}], " +
        "excluded, repeat and text.",
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: z.number().int().positive().describe("Draft version number from list_versions"),
      },
    },
    async ({ project, version }) => asContent(await uploadAddressTool(ownerId, clientId, project, version)),
  );
}
