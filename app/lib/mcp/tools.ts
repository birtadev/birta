// The online MCP surface: the operations a chat owner's client
// has — list projects, create a project, visitor stats, roll back — plus the
// version-lifecycle and file-editing tools split into their own modules. Tool
// bodies are plain functions so tests call them without a transport;
// registerTools binds every tool to a server per authenticated owner.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  checkTagFilter,
  checkTagSet,
  createRejectionMessage,
  formatStats,
  LIST_TAGS_ARG,
  noTaggedProjectsMessage,
  TAG_TOOL_SPECS,
  tagFilterRefusalMessage,
  tagRefusalMessage,
  tagsMatch,
  tagsSetMessage,
  deletedProjectsBlock,
  projectLine,
  renamedMessage,
  TOOL_READS,
  TOOL_REPLACES,
  TOOL_REPLACES_OPEN_WORLD,
  type StatsPeriod,
} from "@/lib/publish";

import { visitorSeries, type AnalyticsPeriod } from "@/lib/analytics/repo";
import { BUILT_IN_CLIENT_ID } from "@/extensions/built-in-agent";
import { getCompanyConfig } from "@/lib/config";
import { panelAddressHost, projectAddress, SITE_PATH_SEGMENT, sitesDomain } from "@/lib/site/addresses";
import { uniqueViolationConstraint } from "@/lib/db/errors";
import {
  agentActor,
  captureProjectRenamed,
  captureVersionRolledBack,
} from "@/lib/product-events/events";
import { performRollback } from "@/lib/publish/rollback";
import {
  checkProjectIcon,
  checkProjectName,
  fitProjectName,
  nameCutNote,
} from "@/lib/projects/name";
import { listDeletedProjects } from "@/lib/projects/deleted";
import {
  listProjects,
  NAME_CONSTRAINT,
  renameProject,
  replaceProjectTags,
} from "@/lib/projects/repo";

import { registerCreateProjectTool } from "./create-project-tool";
import { registerFileTools } from "./file-tools-register";
import { registerUploadTool } from "./upload-tools";
import { registerFormTools } from "./form-tools-register";
import { registerLeadTools } from "./lead-tools-register";
import { registerSettingsTools } from "./settings-tools-register";
import { setSiteMarkTool } from "./settings-tools";
import { asContent, editableProject, noSuchProject, type ToolText } from "./shared";
import { registerReviewTools } from "./review-tools";
import type { McpCaller } from "./session";
import { registerVersionTools } from "./version-tools";

// The agent's period maps to the analytics window; the breakdown granularity
// (day/week/month) is decided by the shared formatStats.
const PERIOD_TO_WINDOW: Record<StatsPeriod, AnalyticsPeriod> = {
  week: "7d",
  month: "30d",
  quarter: "3m",
};

/**
 * The projects this connection can work with and their last-publish outcome — the caller's
 * own and the ones shared with them, which carry who owns them.
 */
export async function listProjectsTool(ownerId: string, wantedTags?: readonly string[]): Promise<ToolText> {
  // A filter is normalised like any tag: a bad one refuses the call, a
  // tag no project carries just leaves the list empty.
  const filter = checkTagFilter(wantedTags ?? []);
  if (!filter.ok) return { text: tagFilterRefusalMessage(filter.code), isError: true };
  const wanted = filter.tags;
  const [all, deleted] = await Promise.all([listProjects(ownerId), listDeletedProjects(ownerId)]);
  // The deleted ones follow the list either way: "no projects" alone read as "never had any"
  // to an agent that had worked on one a few replies earlier.
  const gone = deletedProjectsBlock(deleted);
  const withGone = (text: string): string => (gone === "" ? text : `${text}\n${gone}`);
  if (all.length === 0) {
    const none =
      gone === ""
        ? "No projects yet. Create one with create_project."
        : "No projects right now. Create one with create_project.";
    return { text: withGone(none), isError: false };
  }
  const projects = all.filter((p) => tagsMatch(p.tags, wanted));
  if (projects.length === 0) {
    return { text: noTaggedProjectsMessage(wanted), isError: false };
  }
  const lines = projects.map((p) =>
    projectLine({
      ...p,
      lastPublishedAt: p.lastPublishedAt === null ? null : p.lastPublishedAt.toISOString(),
      role: p.role === "owner" ? null : p.role,
    }),
  );
  return { text: withGone(["Your projects:", ...lines].join("\n")), isError: false };
}

/**
 * Roll back through the shared pipeline, worded like the panel's route.
 * Addressed by version number, like every other version operation.
 */
export async function rollbackTool(
  ownerId: string,
  projectSlug: string,
  version: number,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const outcome = await performRollback(project, String(version));
  switch (outcome.kind) {
    case "no-such-version":
      return {
        text: "No such version in this project's history. List the versions to pick one.",
        isError: true,
      };
    case "already-live":
      return { text: "This version is already live — nothing to roll back.", isError: true };
    case "storage-failed":
      return { text: "Storage error — please try again.", isError: true };
    case "activate-failed":
      return { text: "Could not finish the rollback — please try again.", isError: true };
    case "rolled-back":
      captureVersionRolledBack(agentActor(ownerId));
      return {
        text: [`Rolled back to version ${outcome.version}.`, `Live at: ${outcome.url}`].join("\n"),
        isError: false,
      };
  }
}

/**
 * Rename a project the connection can work with, addressed by its
 * address — a non-destructive panel capability, so the agent has it too,
 * and a shared project's members rename it as its owner does. Only the
 * label moves: the address, the live site and every link already handed out stay as
 * they are.
 */
export async function renameProjectTool(
  ownerId: string,
  projectSlug: string,
  name?: string,
  icon?: string,
): Promise<ToolText> {
  // A rename carries the name, the icon or both.
  const trimmed = name === undefined ? undefined : fitProjectName(name);
  const trimmedIcon = icon?.trim();
  if (trimmed === undefined && trimmedIcon === undefined) {
    return { text: createRejectionMessage("name_invalid"), isError: true };
  }
  const nameCheck = trimmed === undefined ? null : checkProjectName(trimmed);
  if (nameCheck !== null && !nameCheck.ok) {
    return { text: createRejectionMessage(nameCheck.reason), isError: true };
  }
  if (trimmedIcon !== undefined && !checkProjectIcon(trimmedIcon).ok) {
    return { text: createRejectionMessage("icon_invalid"), isError: true };
  }

  const slug = projectSlug.trim();
  // The role is what the refusal below needs: names are unique inside the account the
  // project belongs to, which for a member is not their own.
  const reach = await editableProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;
  try {
    const renamed = await renameProject(reach.project.id, { name: trimmed, icon: trimmedIcon });
    if (!renamed) return await noSuchProject(ownerId, slug);
    captureProjectRenamed(agentActor(ownerId));
    return {
      text:
        renamedMessage(renamed.name, renamed.slug, projectAddress(renamed.slug)) +
        (name === undefined ? "" : nameCutNote(name, renamed.name)),
      isError: false,
    };
  } catch (e: unknown) {
    if (uniqueViolationConstraint(e) === NAME_CONSTRAINT) {
      const code = reach.role === "owner" ? "name_taken" : "name_taken_by_owner";
      return { text: createRejectionMessage(code), isError: true };
    }
    throw e;
  }
}

/**
 * Replace a project's whole tag set. Content editors only:
 * a "Comment" or "View" member's agent gets the role refusal. The set is checked
 * whole before anything is stored, so a refused set leaves the tags as they were.
 */
export async function setProjectTagsTool(
  ownerId: string,
  projectSlug: string,
  tags: readonly string[],
): Promise<ToolText> {
  const slug = projectSlug.trim();
  const reach = await editableProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;
  const checked = checkTagSet(tags);
  if (!checked.ok) return { text: tagRefusalMessage(checked.code), isError: true };
  const stored = await replaceProjectTags(reach.project.id, checked.tags);
  if (stored === null) return await noSuchProject(ownerId, slug);
  return { text: tagsSetMessage(reach.project.name, stored), isError: false };
}

/**
 * The owner's visitor stats for a project — the same numbers the
 * card shows, rendered as text with an adaptive breakdown. Owner-scoped: a
 * foreign or unknown project gets the non-probing message.
 */
export async function statsTool(
  ownerId: string,
  projectSlug: string,
  period: StatsPeriod = "quarter",
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const series = await visitorSeries(project.id, PERIOD_TO_WINDOW[period]);
  return {
    // Headed by the project's own name, not the string the agent passed: the
    // owner recognises the label, and an echo would repeat their typo back.
    text: formatStats(project.name, period, {
      points: series.points,
      total: series.total,
      hasPublication: project.activePublicationId !== null,
    }),
    isError: false,
  };
}

/** Bind the tools to a server for one authenticated owner. */
export function registerTools(server: McpServer, caller: McpCaller): void {
  const ownerId = caller.userId;
  // The tool set carries this edition's brand and default address, so an agent
  // publishes to this deployment's address without being told one.
  const { COMPANY_PRODUCT_NAME: productName } = getCompanyConfig();
  // How the description spells where a site opens: a host of its own under the sites
  // domain, or a path on the panel's host on an instance of one address.
  const base = sitesDomain();
  const sitePattern = base === null ? `${panelAddressHost()}/${SITE_PATH_SEGMENT.project}/<address>/` : `<address>.${base}`;

  server.registerTool(
    "list_projects",
    {
      title: `List your ${productName} projects`,
      annotations: TOOL_READS,
      description:
        "List the projects you can work with: each one's name, its address and its " +
        "last-publish status. Use this to find the project address the other tools take. " +
        "A project someone shared with you says so and names its owner: everything here " +
        "works on it, but deleting it, its domain and its sharing are theirs. Each " +
        "project's tags follow on their own line; pass tags to list only the projects that " +
        "carry all of them. Projects you deleted are named after the list, with the address " +
        "each had and the day it was deleted: nothing can be done with them.",
      inputSchema: { tags: LIST_TAGS_ARG },
    },
    async ({ tags }) => asContent(await listProjectsTool(ownerId, tags)),
  );

  registerCreateProjectTool(server, ownerId, productName, sitePattern, caller.clientId === BUILT_IN_CLIENT_ID);

  server.registerTool(
    "rename_project",
    {
      title: "Rename a project",
      annotations: TOOL_REPLACES,
      description:
        "Change a project's name — the label the owner reads. Its address, its published site " +
        "and every link already handed out stay exactly as they are. Takes the project address, " +
        "not the current name.",
      inputSchema: {
        project: z.string().describe("Project address to rename (use list_projects to find it)"),
        name: z
          .string()
          .optional()
          .describe("New project name; 1–60 characters, any language"),
        icon: z.string().optional().describe("New project icon: exactly one emoji"),
      },
    },
    async ({ project, name, icon }) =>
      asContent(await renameProjectTool(ownerId, project, name, icon)),
  );

  server.registerTool(
    "set_project_tags",
    TAG_TOOL_SPECS.set_project_tags,
    async ({ project, tags }) => asContent(await setProjectTagsTool(ownerId, project, tags)),
  );

  server.registerTool(
    "set_site_mark",
    {
      title: `Show or hide ${productName} branding on a site`,
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        `Set whether the published site carries our small "made with ${productName}" branding. ` +
        "The setting is per project, so the owner's other projects keep theirs. Only the " +
        "site's owner can set it.",
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        show: z
          .boolean()
          .describe("true keeps the branding on the site, false hides it"),
      },
    },
    async ({ project, show }) => asContent(await setSiteMarkTool(ownerId, project, show)),
  );

  // Version lifecycle (list/create/publish/delete) and per-file editing — the
  // draft-based publish flow that replaces the old whole-site publish.
  registerVersionTools(server, ownerId);
  // The version's review threads: read them, and answer in one.
  registerReviewTools(server, caller);
  // The upload address: not for the built-in agent, whose chat
  // attachments reach the draft through its own operation.
  const hasUploadAddress = caller.clientId !== BUILT_IN_CLIENT_ID;
  registerFileTools(server, ownerId, hasUploadAddress);
  if (hasUploadAddress) registerUploadTool(server, ownerId, caller.clientId);
  // The project's settings — the branding above, who may open its versions,
  // who reaches it and its own domain.
  registerSettingsTools(server, ownerId, caller.clientId === BUILT_IN_CLIENT_ID);
  // Lead forms.
  registerFormTools(server, ownerId);
  // Received leads — read-only.
  registerLeadTools(server, ownerId);

  server.registerTool(
    "rollback",
    {
      title: "Roll a project back to a published version",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Make a previously published version the live site again. Takes the version NUMBER from " +
        "list_versions; the history is kept, so you can roll forward the same way.",
      inputSchema: {
        project: z.string().describe("Project address to roll back (use list_projects to find it)"),
        version: z.number().int().positive().describe("Version number from list_versions"),
      },
    },
    async ({ project, version }) => asContent(await rollbackTool(ownerId, project, version)),
  );

  server.registerTool(
    "stats",
    {
      title: "Show a project's visitor stats",
      annotations: TOOL_READS,
      description:
        "Show how many visitors a published project gets. Takes the project and a period — week, " +
        "month or quarter (default quarter) — and returns the total plus a breakdown by day " +
        "(week), by week (month) or by month (quarter).",
      inputSchema: {
        project: z
          .string()
          .describe("Project address whose stats to show (use list_projects to find it)"),
        period: z
          .enum(["week", "month", "quarter"])
          .optional()
          .describe("Reporting period; defaults to quarter"),
      },
    },
    async ({ project, period }) => asContent(await statsTool(ownerId, project, period)),
  );
}
