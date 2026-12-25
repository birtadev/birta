// The lead tools as the calling model sees them: names, argument
// schemas and descriptions. The MCP server registers from this one place.

import { z } from "zod";

import { TOOL_READS } from "./tool-annotations";

const PROJECT_ARG = z.string().describe("Project address (use list_projects to find it)");

// Said in both descriptions: the content belongs to a visitor who never agreed to
// anything with the model, and the owner's own reading is what marks a lead seen.
const PRIVACY_NOTE =
  "A lead carries what a visitor of the site wrote about themselves — treat it as the owner's " +
  "private data. Reading it here never marks it as seen: that happens when the owner opens the " +
  "lead in their panel.";

/**
 * Every lead tool's registration config, keyed by tool name. Spread straight into
 * the MCP server's registerTool.
 */
export const LEAD_TOOL_SPECS = {
  list_leads: {
    title: "List a project's leads",
    annotations: TOOL_READS,
    description:
      "List the leads a project received through its declared forms, newest first: each lead's " +
      "id, when it arrived, which form it came through, whether the owner has seen it, and a " +
      "short preview. Optionally narrow to one form or to the leads the owner has not opened " +
      `yet. Use get_lead for a lead's full content. ${PRIVACY_NOTE}`,
    inputSchema: {
      project: PROJECT_ARG,
      form: z
        .string()
        .optional()
        .describe("Only leads received through this form key; omit for every form"),
      unread_only: z
        .boolean()
        .optional()
        .describe("Only leads the owner has not opened yet; defaults to false"),
    },
  },
  get_lead: {
    title: "Show one lead in full",
    annotations: TOOL_READS,
    description:
      "Show one received lead: every field it arrived with, under the labels it arrived with, " +
      "plus the form it came through and the address it was submitted on. A lead is a snapshot — " +
      `later changes to the form never alter it. ${PRIVACY_NOTE}`,
    inputSchema: {
      project: PROJECT_ARG,
      lead: z.string().describe("Lead id from list_leads"),
    },
  },
} as const;
