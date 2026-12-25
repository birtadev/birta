// Online MCP review tools: read the threads marked up on a version,
// and answer in one — reply, close it with a report, or reopen it. The shared
// rendering lives in @/lib/publish.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  LIST_MENTIONS_DESCRIPTION,
  LIST_VERSION_COMMENTS_DESCRIPTION,
  REPLY_TO_THREAD_DESCRIPTION,
  TOOL_READS,
  TOOL_REPLACES_OPEN_WORLD,
  mentionsText,
  threadReplyText,
  versionCommentsLabel,
  versionCommentsText,
} from "@/lib/publish";

import { BUILT_IN_CLIENT_ID } from "@/extensions/built-in-agent";
import { registeredClientName } from "@/lib/mcp/client-name";
import { events } from "@/extensions/events";
import { noSuchProjectText } from "@/lib/projects/refusals";
import { findVersionByNumber } from "@/lib/projects/repo";
import { versionCommentThreads } from "@/lib/review/agent";
import { onlineHandle } from "@/lib/review/agent-handles";
import { mentionList } from "@/lib/review/agent-mentions";
import { replyToThread } from "@/lib/review/agent-write";

import type { McpCaller } from "./session";
import { asContent, editableProject, noSuchProject, reachableProject, type ToolText } from "./shared";

/**
 * The threads marked up on one version. Addressed by version number, like
 * every other tool here; a draft answers the same way a published version does,
 * because both are reviewed at their own address.
 */
export async function listVersionCommentsTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  // Called once the remarks were read, with the project's id.
  onRead: (projectId: string) => Promise<void> = async () => {},
): Promise<ToolText> {
  const project = await reachableProject(ownerId, projectSlug);
  if (!project) return await noSuchProject(ownerId, projectSlug);

  const target = await findVersionByNumber(project.id, version);
  if (!target) {
    return {
      text: `No version ${version} in this project. Use list_versions to pick one.`,
      isError: true,
    };
  }
  const threads = await versionCommentThreads(project, target);
  await onRead(project.id);
  return {
    text: versionCommentsText(versionCommentsLabel(target.version), threads),
    isError: false,
  };
}

/**
 * The agent's message in a thread of its version, signed with the tool the
 * chat registered under and the person the connection acts for.
 */
export async function replyToThreadTool(
  caller: McpCaller,
  projectSlug: string,
  thread: number,
  message: string,
  state: "resolved" | "open" | undefined,
): Promise<ToolText> {
  const editable = await editableProject(caller.userId, projectSlug);
  if ("refusal" in editable) {
    // A project out of reach is named as the reason; a role that only
    // reads gets the role refusal.
    const reach = await reachableProject(caller.userId, projectSlug);
    if (reach !== null) return editable.refusal;
    return threadReplyText({ kind: "no-project", detail: await noSuchProjectText(caller.userId, projectSlug) });
  }
  const { project } = editable;
  const name = await registeredClientName(caller.clientId);
  const outcome = await replyToThread(project, {
    userId: caller.userId,
    agentName: name === "" ? null : name,
    thread,
    message,
    state: state ?? null,
  });
  return threadReplyText(outcome);
}

/** The calling chat's own mentions in open threads, by its short name. */
export async function listMentionsTool(caller: McpCaller): Promise<ToolText> {
  const agent = await onlineHandle(caller.clientId);
  return { text: mentionsText(await mentionList(caller.userId, agent?.handle ?? null)), isError: false };
}

/** Register the review tools for one authenticated caller. */
export function registerReviewTools(server: McpServer, caller: McpCaller): void {
  server.registerTool(
    "list_version_comments",
    {
      title: "Read the remarks left on a version",
      annotations: TOOL_READS,
      description: LIST_VERSION_COMMENTS_DESCRIPTION,
      inputSchema: {
        project: z.string().describe("Project address the version belongs to (use list_projects to find it)"),
        version: z.number().int().positive().describe("Version number to read (from list_versions)"),
      },
    },
    async ({ project, version }) =>
      asContent(
        await listVersionCommentsTool(caller.userId, project, version, (projectId) =>
          events.remarksRead(caller.userId, caller.clientId, projectId),
        ),
      ),
  );

  // The built-in agent is called by its own queue, never by a mention it would list.
  if (caller.clientId !== BUILT_IN_CLIENT_ID) {
    server.registerTool(
      "list_mentions",
      {
        title: "Read the messages that mention you",
        annotations: TOOL_READS,
        description: LIST_MENTIONS_DESCRIPTION,
        inputSchema: {},
      },
      async () => asContent(await listMentionsTool(caller)),
    );
  }

  server.registerTool(
    "reply_to_thread",
    {
      title: "Answer in a review thread, close it or reopen it",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description: REPLY_TO_THREAD_DESCRIPTION,
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        thread: z.number().int().positive().describe("The thread's number (from list_version_comments)"),
        message: z
          .string()
          .describe("Your message: what you changed and in which version, or why you could not"),
        state: z
          .enum(["resolved", "open"])
          .optional()
          .describe('"resolved" closes the thread, "open" reopens it; omit to leave its state as it is'),
      },
    },
    async ({ project, thread, message, state }) =>
      asContent(await replyToThreadTool(caller, project, thread, message, state)),
  );
}
