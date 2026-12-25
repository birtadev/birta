// Online MCP version-lifecycle tools: the draft/published history a
// client starts from, plus create / publish / delete addressed by version
// number. The version core (lib/publish/draft.ts) owns the storage + DB moves;
// these functions only map its closed outcomes to agent-facing text.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  SPA_DELIVERY_BOUNDARY,
  UNCHANGED,
  deletedVersionText,
  ownerOnlyMessage,
  draftWorkspaceNote,
  draftLabel,
  MARKDOWN_DOCUMENTS_NOTE,
  NOTHING_LIVE_YET,
  nothingToPublishText,
  publishRejectionText,
  publishWhenReadyNote,
  openRemarksLine,
  projectAddressNote,
  publishedReviewNote,
  TOOL_READS,
  TOOL_ADDS_OPEN_WORLD,
  TOOL_REPLACES_OPEN_WORLD,
  versionLabel,
  type VersionEntry,
} from "@/lib/publish";

import { events } from "@/extensions/events";
import { noteProjectAction } from "@/lib/product-events/owner";
import { projectAddressUrl } from "@/lib/notifications/links";
import { isShared } from "@/lib/projects/access";
import { versionAuthors } from "@/lib/projects/authors";
import {
  agentActor,
  captureDraftCreated,
  captureDraftDiscarded,
  captureLimitHit,
  capturePublishFailed,
  captureVersionPublished,
} from "@/lib/product-events/events";
import {
  createDraftVersion,
  deleteVersionByNumber,
  publishDraftVersion,
} from "@/lib/publish/draft";
import { sameAsLive } from "@/lib/publish/unchanged";
import { checkDescription } from "@/lib/publish/validate";
import { draftEntryFor } from "@/lib/projects/draft-view";
import { rootLinksNote } from "@/lib/publish/root-links";
import { versionRoot } from "@/lib/site/addresses";
import {
  findDraft,
  findVersionByNumber,
  listVersions,
  type VersionRow,
} from "@/lib/projects/repo";
import { openThreadCount } from "@/lib/review/repo";

import {
  asContent,
  editableProject,
  noSuchProject,
  reachableProject,
  type ToolText,
} from "./shared";

/** Shape a published version the way the versions route does, for the shared label. */
function toEntry(
  v: VersionRow,
  slug: string,
  activePublicationId: string | null,
  author: string | null,
): VersionEntry {
  return {
    id: v.token,
    number: v.version,
    // The version's date is when it went live; createdAt is the draft-creation
    // time. The DTO field name stays `createdAt` for wire stability.
    createdAt: (v.publishedAt ?? v.createdAt).toISOString(),
    description: v.description,
    active: v.id === activePublicationId,
    previewUrl: versionRoot(v.token),
    // Only in a shared project: who uploaded a version is a question only then.
    author,
  };
}

/**
 * The project's version history for a client: the single draft (if
 * any) first, then the published versions newest-first. This is where every
 * other operation gets its version numbers.
 */
export async function listVersionsTool(ownerId: string, projectSlug: string): Promise<ToolText> {
  const project = await reachableProject(ownerId, projectSlug);
  if (!project) return await noSuchProject(ownerId, projectSlug);

  const draft = await findDraft(project.id);
  const published = await listVersions(project.id, project.activePublicationId);
  if (!draft && published.length === 0) {
    return {
      text: "No versions yet. Create one with create_version, edit its files, then publish it.",
      isError: false,
    };
  }

  // Authors only where more than one person can have uploaded a version — the
  // caller not being the owner is one such case.
  const shared = project.userId !== ownerId || (await isShared(project.id));
  const authors = shared
    ? await versionAuthors(draft === null ? published : [draft, ...published])
    : new Map<string, string>();

  const remarks = openRemarksLine(await openThreadCount(project.id));
  const lines = remarks === null ? [] : [remarks];
  if (draft) {
    lines.push(draftLabel(await draftEntryFor(draft, authors.get(draft.id) ?? null)));
  }
  for (const v of published) {
    lines.push(
      versionLabel(
        toEntry(
          v,
          project.slug,
          project.activePublicationId,
          authors.get(v.id) ?? null,
        ),
      ),
    );
  }
  return {
    text: [`Versions of ${project.name} (newest first):`, ...lines].join("\n"),
    isError: false,
  };
}

/**
 * Create a draft version to edit: from an existing version by number,
 * or empty from scratch. One draft per project — refuses while one exists.
 */
export async function createVersionTool(
  ownerId: string,
  projectSlug: string,
  fromVersion?: number,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const outcome = await createDraftVersion(project, fromVersion ?? null, ownerId);
  switch (outcome.kind) {
    case "draft-exists": {
      // A project has one draft however many people work on it, so who
      // left it open is the half of the answer that helps; nothing in it is touched.
      const whose = outcome.author === null ? "" : ` It was created by ${outcome.author}.`;
      return {
        text:
          `A draft already exists (version ${outcome.version}).${whose} Continue editing it, publish it ` +
          `with publish_version ${outcome.version}, or discard it with delete_version ${outcome.version} ` +
          "before creating another.",
        isError: true,
      };
    }
    case "no-such-version":
      return {
        text: `No version ${fromVersion} in this project. Use list_versions to pick one to create from.`,
        isError: true,
      };
    case "parent-needs-external-build":
      return {
        text:
          `Version ${outcome.version} is built from the project sources, so it can't be copied here — ` +
          "a copy would be a site nobody can rebuild from those sources. Create the draft from a " +
          "version published as one set (list_versions), or start from scratch by omitting from_version.",
        isError: true,
      };
    case "storage-failed":
      return { text: "Storage error — please try again.", isError: true };
    case "created": {
      captureDraftCreated(agentActor(ownerId));
      noteProjectAction(ownerId, project.userId, { kind: "version" });
      const from =
        outcome.fromVersion === null
          ? "from scratch"
          : `as a copy of version ${outcome.fromVersion}`;
      // An empty draft has no start page yet; a copy already carries one over.
      const layout =
        outcome.fromVersion === null
          ? "Paths are addressed from the site root: create index.html or index.md (the start page) " +
            "plus any CSS/JS/images or other markdown documents beside it; publishing is refused " +
            "without a start page.\n"
          : "";
      return {
        text:
          `Created draft version ${outcome.version} ${from}. Edit its files (write_file, edit_file, ` +
          `replace_lines, move_file, delete_file with version ${outcome.version}). None of it is ` +
          `live until you publish the draft: ${NOTHING_LIVE_YET}.\n` +
          layout +
          `${publishWhenReadyNote(outcome.version)}\n` +
          draftWorkspaceNote(),
        isError: false,
      };
    }
  }
}

/**
 * Publish a draft by its number: validates like every surface, then
 * makes the draft the live version. A blocking violation leaves the draft as is.
 */
export async function publishVersionTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  description?: string,
): Promise<ToolText> {
  if (description !== undefined) {
    const problem = checkDescription(description);
    if (problem !== null) return { text: `${problem} ${UNCHANGED}`, isError: true };
  }

  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const actor = agentActor(ownerId);
  // Read before the publish moves the pointer: afterwards every publish looks like
  // a repeat one.
  const firstPublish = project.activePublicationId === null;
  // Blank is no description, not an empty one: the panel's route already trims to
  // null, and a stored "" would print as a version line ending in a dash.
  const note = description?.trim() || null;
  // A draft that changes nothing is not published: it would add a version equal to the live
  // one, and an agent whose edit never landed would report it as done. Not an error — the
  // call was valid, there is just nothing to show.
  const draft = await findVersionByNumber(project.id, version);
  if (draft?.status === "draft") {
    const liveNumber = await sameAsLive(project, draft);
    if (liveNumber !== null) {
      return {
        text:
          `Nothing was published: the files of draft version ${version} are the same as those of ` +
          `live version ${liveNumber}, so the site would not change. If a change was meant, it is ` +
          "not in the draft — make it with the file tools and publish again.",
        isError: false,
      };
    }
  }
  const outcome = await publishDraftVersion(project, version, note);
  switch (outcome.kind) {
    // Three ways there is no draft behind this number by the time the call lands. The
    // wording is the shared one: what to do next is said once, in the publish tool's
    // description.
    case "no-such-version":
      return { text: nothingToPublishText("no-such-version", version), isError: true };
    case "not-a-draft":
      return { text: nothingToPublishText("not-a-draft", version), isError: true };
    case "already-published":
      return {
        text: `${nothingToPublishText("already-published", version)} It is already the current version at the project address.`,
        isError: false,
      };
    case "rejected":
      capturePublishFailed(actor, { reason: "rejected" });
      return {
        text: publishRejectionText(version, outcome.violations.map((v) => v.message)),
        isError: true,
      };
    // The draft is bigger than one version may take: the draft is left as it
    // is, so the answer says what to do about it rather than only that it failed.
    case "over-space":
      capturePublishFailed(actor, { reason: "over_version_space" });
      captureLimitHit(actor, { limit: "project_storage" });
      return { text: outcome.message, isError: true };
    case "storage-failed":
      capturePublishFailed(actor, { reason: "storage_failed" });
      return { text: `Storage error — please try again. Draft version ${version} is unchanged.`, isError: true };
    case "activate-failed":
      capturePublishFailed(actor, { reason: "activate_failed" });
      return { text: "Could not finish publishing — please try again.", isError: true };
    case "published": {
      captureVersionPublished(actor, {
        source: outcome.fromPackage ? "package" : "draft",
        firstPublish,
      });
      noteProjectAction(ownerId, project.userId, { kind: "publication" });
      events.versionPublished(project, actor.surface);
      const lines = [
        `Published version ${outcome.version}. Live at: ${outcome.url}`,
        projectAddressNote(projectAddressUrl(project.slug)),
        publishedReviewNote(outcome.version),
      ];
      if (outcome.warnings.length > 0) {
        lines.push("Skipped files (warnings):");
        for (const w of outcome.warnings) lines.push(`- ${w.path}: ${w.reason}`);
      }
      lines.push(...rootLinksNote(outcome.rootLinks));
      return { text: lines.join("\n"), isError: false };
    }
  }
}

/**
 * Delete a version by its number: a draft discards its edits, a
 * published non-active version leaves history. The live version is refused.
 */
export async function deleteVersionTool(
  ownerId: string,
  projectSlug: string,
  version: number,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project, role } = editable;
  // Throwing a draft away is editing; dropping a published version out of the
  // history is the owner's alone.
  const target = await findVersionByNumber(project.id, version);
  if (target && target.status !== "draft" && role !== "owner") {
    return { text: ownerOnlyMessage(), isError: true };
  }

  const outcome = await deleteVersionByNumber(project, version);
  switch (outcome.kind) {
    case "no-such-version":
      return { text: `No version ${version} in this project. Use list_versions to see them.`, isError: true };
    case "active":
      return {
        text:
          `Version ${version} is the live version and can't be deleted while active. Roll back to ` +
          "another version first (rollback), then delete it.",
        isError: true,
      };
    case "failed":
      return { text: "Could not delete the version — please try again.", isError: true };
    case "deleted":
      // Only a draft is work discarded before publication; deleting a published
      // version out of the history is not that.
      if (outcome.wasDraft) captureDraftDiscarded(agentActor(ownerId));
      return {
        text: deletedVersionText(outcome.version, outcome.wasDraft),
        isError: false,
      };
  }
}

/** Register the version-lifecycle tools for one authenticated owner. */
export function registerVersionTools(server: McpServer, ownerId: string): void {
  server.registerTool(
    "list_versions",
    {
      title: "List a project's versions and its draft",
      annotations: TOOL_READS,
      description:
        "Lists a project's versions newest-first: the single editable DRAFT (if any) " +
        "first — with what it holds, when it was last edited and how many remarks are still open on " +
        "it — then the published versions with their number, date, note, which is live, and the " +
        "address of each published version. The draft is listed without an address: it is your " +
        "workspace, never something to hand to a person. In a shared project each " +
        "version also says who uploaded it. Every other tool is addressed by the version NUMBER " +
        "shown here. A project has at most one draft at a time, whoever created it; a project " +
        "without one gets a draft from create_version.",
      inputSchema: {
        project: z.string().describe("Project address whose versions to list (use list_projects to find it)"),
      },
    },
    async ({ project }) => asContent(await listVersionsTool(ownerId, project)),
  );

  server.registerTool(
    "create_version",
    {
      title: "Create a draft version to edit",
      annotations: TOOL_ADDS_OPEN_WORLD,
      description:
        "Create a new DRAFT version to edit. Pass from_version to start as a copy of " +
        "an existing version (recommended — you then change only what you need), or omit it to start " +
        "empty (only option for a project with no versions yet). Only one draft can exist at a time, " +
        "for the whole project: in a shared project someone else may already have one open, and the " +
        "refusal says who. " +
        "The draft is your workspace for grouping edits into one version; its address is not for " +
        "people, so never give it out. " +
        "Nothing you do in it is live until the draft is published, which is a separate call: " +
        `${NOTHING_LIVE_YET}. When the edits the owner asked for are done, publish it with ` +
        "publish_version — it becomes the current version at the project address, and who opens " +
        "that address is the project's access setting (project_settings), not the publish. If the " +
        "owner asked not to publish yet, keep the edits in the draft and tell them what it holds. " +
        "Layout: paths are addressed from the site root, with index.html (or index.md) as the start " +
        "page — put HTML/CSS/JS/images or markdown documents beside it; there is no build folder, and " +
        "every file is part of the published site. Publishing is refused until a start page exists, so " +
        `an empty draft must add one first. ${MARKDOWN_DOCUMENTS_NOTE}.`,
      inputSchema: {
        project: z.string().describe("Project address to create the draft in (use list_projects to find it)"),
        from_version: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Version number to copy as the starting point; omit to start empty"),
      },
    },
    async ({ project, from_version: fromVersion }) =>
      asContent(await createVersionTool(ownerId, project, fromVersion)),
  );

  server.registerTool(
    "publish_version",
    {
      title: "Publish a draft version",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Publish a DRAFT by its version number: it becomes the current version at the project " +
        "address (and its domain). Publishing does not change who opens the site — that is the " +
        "project's access setting (project_settings). It is the last step of the edits the owner " +
        "asked for, not the tail of each file write. If the owner asked not to publish yet, publish " +
        "only once they say so; if they want to look first, publish. It is validated " +
        "(index.html or index.md at the site root required, all blocking issues reported at once) and, if it " +
        "passes, becomes the live site — nothing to resend, the draft's files are already stored. " +
        "A draft whose files are the same as the live version's is not published, and the answer says so. " +
        "The answer carries the project address: give the owner that one — it is the site and where " +
        "remarks are marked, and it stays the same after every publish. On a validation failure " +
        "the draft is left unchanged, files and remarks included, so you can fix it and publish again. " +
        "If the draft is gone by the time you call — published or discarded from the panel while " +
        "you worked — the answer says so and nothing moves; list_versions then shows where the " +
        "project stands, and the next round of changes goes into a new draft. " +
        "Optionally add a one-line note for history. " +
        // What the delivery does with an app that draws its pages in the browser, said
        // where the agent decides whether the task is possible at all.
        SPA_DELIVERY_BOUNDARY,
      inputSchema: {
        project: z.string().describe("Project address the draft belongs to (use list_projects to find it)"),
        version: z.number().int().positive().describe("The draft's version number (from list_versions)"),
        description: z
          .string()
          .optional()
          .describe(
            'Optional one-line note for this version, shown in history (e.g. "added the pricing block"); ' +
              "max 200 characters",
          ),
      },
    },
    async ({ project, version, description }) =>
      asContent(await publishVersionTool(ownerId, project, version, description)),
  );

  server.registerTool(
    "delete_version",
    {
      title: "Delete a version by number",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Delete a version by its number: a DRAFT discards its uncommitted edits; a published, " +
        "non-live version is removed from history along with its address. The live version cannot be " +
        "deleted while active — roll back to another one first. Numbers are never reused.",
      inputSchema: {
        project: z.string().describe("Project address the version belongs to (use list_projects to find it)"),
        version: z.number().int().positive().describe("Version number to delete (from list_versions)"),
      },
    },
    async ({ project, version }) => asContent(await deleteVersionTool(ownerId, project, version)),
  );
}
