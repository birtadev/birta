// The online connection's create_project: the panel's
// creation, with who opens the project and who to invite said in the same call.
// Its own module so the tool list stays readable; the rules and the wording are the
// shared ones every surface uses.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  checkTagSet,
  CREATE_TAGS_ARG,
  createdMessage,
  createRejectionMessage,
  tagRefusalMessage,
  TOOL_ADDS_OPEN_WORLD,
} from "@/lib/publish";
import { parseGeneralAccess, parseLinkRole } from "@/lib/publish/projects-access";

import { getSharingConfig, mailEnabled } from "@/lib/config";
import { projectAddress } from "@/lib/site/addresses";
import { isUniqueViolation, uniqueViolationConstraint } from "@/lib/db/errors";
import { events } from "@/extensions/events";
import { projectQuota } from "@/lib/limits";
import { projectLimitRefusal } from "@/lib/limits/refusals";
import { reportQuietly } from "@/lib/product-events/capture";
import { agentActor, captureLimitHit, captureProjectCreated } from "@/lib/product-events/events";
import { MAX_CREATE_EMAILS } from "@/lib/projects/access-limits";
import { allowCreateEmailsAttempt } from "@/lib/projects/access-rate-limit";
import { readCreateAccess } from "@/lib/projects/create-access";
import { withinInviteRecipientCap } from "@/lib/projects/invite-recipients";
import { grantAccessBatch } from "@/lib/projects/invites";
import {
  checkProjectIcon,
  checkProjectName,
  checkProjectSlug,
  deriveSlug,
  fitProjectName,
  MAX_SLUG_LENGTH,
  nameCutNote,
} from "@/lib/projects/name";
import { countLiveProjects, createProject, NAME_CONSTRAINT, type Project } from "@/lib/projects/repo";

import { asContent, type ToolText } from "./shared";

/** What the agent may say when it creates a project. */
export interface CreateProjectInput {
  name: string;
  address?: string;
  access?: string;
  linkRole?: string;
  indexing?: boolean;
  invites?: { email: string; role?: string }[];
  icon?: string;
  tags?: string[];
}

/**
 * Create a project for the owner — the same capability the panel has. Takes the name
 * the owner used in conversation and, optionally, the address; the answer reports
 * both so the agent can say where the site will open.
 *
 * Access and invitations ride in the same call, so a creation the owner
 * already described in words needs no second call. An email nobody uses yet becomes an
 * invitation; the owner's own email is skipped, as nothing would be sent for it.
 */
export async function createProjectTool(
  ownerId: string,
  input: CreateProjectInput,
  // The built-in agent never comes back to the person over a taken address: it takes the
  // first free one with a numeric suffix and says so. Others are refused.
  // It also sets the link password itself, so the answer does not call it the owner's alone.
  embedded = false,
): Promise<ToolText> {
  const trimmedName = fitProjectName(input.name);
  const nameCheck = checkProjectName(trimmedName);
  if (!nameCheck.ok) {
    return { text: createRejectionMessage(nameCheck.reason), isError: true };
  }
  // Absent or blank takes the default icon; a value that is not one emoji refuses the
  // creation rather than quietly dropping what the agent asked for.
  const trimmedIcon = input.icon?.trim() ?? "";
  if (trimmedIcon !== "" && !checkProjectIcon(trimmedIcon).ok) {
    return { text: `${createRejectionMessage("icon_invalid")} Nothing was created.`, isError: true };
  }

  // Tags are checked whole before anything exists: a bad set creates nothing.
  const checkedTags = checkTagSet(input.tags ?? []);
  if (!checkedTags.ok) {
    return { text: tagRefusalMessage(checkedTags.code).replace("Nothing was changed.", "Nothing was created."), isError: true };
  }

  const asked = readCreateAccess({
    access: input.access,
    linkRole: input.linkRole,
    indexing: input.indexing,
    invites: input.invites,
  });
  if (asked === "access_invalid") {
    return {
      text:
        'Pass access as "invited" or "link", link_role as "view" or "comment", and indexing as ' +
        "true or false. Nothing was created.",
      isError: true,
    };
  }
  if (asked === "too_many_emails") {
    return { text: `Name at most ${MAX_CREATE_EMAILS} emails at once. Nothing was created.`, isError: true };
  }
  if (asked === "emails_invalid") {
    return {
      text: 'Pass invites as a list of { email, role } with role "edit", "comment" or "view". Nothing was created.',
      isError: true,
    };
  }
  const { invites } = asked;

  // The same budget the panel's routes spend, for the same reason: the answer names
  // which addresses are accounts and which got an invitation. One slot per address.
  if (invites.length > 0) {
    if (!(await withinInviteRecipientCap(ownerId, invites.map((i) => i.email)))) {
      return { text: "Too many people invited today. Nothing was created; try again tomorrow.", isError: true };
    }
    const { ACCESS_GRANT_WINDOW_SECONDS, ACCESS_CREATE_MAX } = getSharingConfig();
    if (!(await allowCreateEmailsAttempt(ownerId, ACCESS_GRANT_WINDOW_SECONDS, ACCESS_CREATE_MAX, invites.length))) {
      return { text: "Too many addresses asked about just now. Try again in a moment.", isError: true };
    }
  }

  // A blank address counts as not given: an agent that passes an empty string has
  // chosen nothing, and deriving beats refusing on a technicality.
  const given = input.address?.trim() ?? "";
  const slug = given === "" ? deriveSlug(trimmedName) : given;
  if (slug === "") return { text: createRejectionMessage("no_address"), isError: true };
  const check = checkProjectSlug(slug);
  if (!check.ok) return { text: createRejectionMessage(check.reason), isError: true };

  // The common ceiling on projects; the refusal names the limit.
  const sites = await projectQuota(ownerId);
  if (!sites.allowed) {
    captureLimitHit(agentActor(ownerId), { limit: "projects" });
    return { text: projectLimitRefusal(sites), isError: true };
  }

  let created: Project;
  let candidate = slug;
  for (let attempt = 1; ; attempt += 1) {
    try {
      created = await createProject(ownerId, {
        name: trimmedName,
        slug: candidate,
        icon: trimmedIcon === "" ? undefined : trimmedIcon,
        tags: checkedTags.tags,
        ...asked.settings,
      });
      break;
    } catch (e: unknown) {
      // Two unique constraints can fire: a taken or frozen (soft-deleted) address,
      // and a name the owner already uses. They need different wording.
      if (uniqueViolationConstraint(e) === NAME_CONSTRAINT) {
        return { text: createRejectionMessage("name_taken"), isError: true };
      }
      if (!isUniqueViolation(e)) throw e;
      const next = embedded ? suffixedSlug(slug, attempt + 1) : null;
      if (next === null) return { text: createRejectionMessage("taken"), isError: true };
      candidate = next;
    }
  }

  // Outside that catch: it maps unique violations to "that address is taken", and an
  // invitation that failed for its own reasons would then report an address collision
  // for a project that already exists.
  const invited = invites.length === 0 ? [] : await grantAccessBatch(created, invites);
  reportQuietly(async () =>
    captureProjectCreated(agentActor(ownerId), { projectCount: await countLiveProjects(ownerId) }),
  );
  events.ownerChanged(ownerId, { kind: "projects" });
  const message = createdMessage(created.name, created.slug, projectAddress(created.slug), {
    access: parseGeneralAccess(created.generalAccess) ?? "invited",
    linkRole: parseLinkRole(created.linkRole) ?? "view",
    indexing: created.indexing,
    invited,
    mail: mailEnabled(),
  }, embedded);
  const moved =
    created.slug === slug
      ? ""
      : `\nThe address "${slug}" was taken, so the project got "${created.slug}" instead. ` +
        "Tell the owner about it in your answer.";
  return { text: message + moved + nameCutNote(input.name, created.name), isError: false };
}

// How many suffixed addresses the built-in agent tries before it gives up.
const MAX_ADDRESS_SUFFIX = 50;

/**
 * The address with "-n" on the end, trimmed so it still fits; null past the last try or
 * when the result is no valid address.
 */
export function suffixedSlug(base: string, n: number): string | null {
  if (n > MAX_ADDRESS_SUFFIX) return null;
  const tail = `-${n}`;
  const head = base.slice(0, MAX_SLUG_LENGTH - tail.length).replace(/-+$/, "");
  const candidate = `${head}${tail}`;
  return checkProjectSlug(candidate).ok ? candidate : null;
}

/** Bind create_project to a server for one authenticated owner. */
export function registerCreateProjectTool(
  server: McpServer,
  ownerId: string,
  productName: string,
  // Where a project's site opens, with `<address>` standing for its address.
  sitePattern: string,
  // The panel's own chat: a taken address gets a suffix rather than a refusal.
  embedded: boolean,
): void {
  server.registerTool(
    "create_project",
    {
      title: `Create a ${productName} project`,
      annotations: TOOL_ADDS_OPEN_WORLD,
      description:
        "Create a new project to publish a site to. Takes the project name as the owner says " +
        "it — any language, spaces and capitals are fine. The site address is derived from the " +
        "name unless you pass one; the answer reports both, so you can tell the owner where " +
        `the site will open (${sitePattern}) once something is published there. Then ` +
        "create a version with create_version, write its files, and publish it with publish_version " +
        "when the work the owner asked for is ready.\n" +
        "A new project opens only for its owner and the people invited. You can also say here who " +
        "opens it and who to invite with which role, if the owner has said what they want. All of " +
        "it stays a setting of the project: set_project_access, share_project and change_role " +
        "change it, project_settings reads it. " +
        // The panel's own agent sets the password itself; sending it to the access window is wrong there.
        (embedded
          ? "There is no password here — set_project_access sets it."
          : "There is no password here — the owner sets it in the access window."),
      inputSchema: {
        name: z.string().describe("Project name as the owner says it; 1–60 characters"),
        address: z
          .string()
          .optional()
          .describe(
            "Optional site address — the label before the dot; lowercase letters, digits and " +
              "hyphens. Omit it and it is derived from the name",
          ),
        access: z
          .enum(["invited", "link"])
          .optional()
          .describe(
            '"invited" (the default) — only the owner and the ' +
              "people invited, signed in. " +
              '"link" — anyone holding the project address, with the role by link. Pass it only ' +
              "if the owner said which they want",
          ),
        link_role: z
          .enum(["view", "comment"])
          .optional()
          .describe(
            'With "link": what whoever opens it by link may do; "view" when left out',
          ),
        indexing: z
          .boolean()
          .optional()
          .describe("Whether search engines index the site; off when left out, and only in force with link and no password"),
        invites: z
          .array(
            z.object({
              email: z.string(),
              role: z.enum(["edit", "comment", "view"]).optional(),
            }),
          )
          .max(MAX_CREATE_EMAILS)
          .optional()
          .describe(
            'People to invite right away, each with a role — "edit" when left out. For an ' +
              "email with no account yet the role starts when they first sign in",
          ),
        icon: z
          .string()
          .optional()
          .describe("One emoji shown before the project name; omit for the default globe"),
        tags: CREATE_TAGS_ARG,
      },
    },
    async ({ name, address, access, link_role, indexing, invites, icon, tags }) =>
      asContent(
        await createProjectTool(
          ownerId,
          { name, address, access, linkRole: link_role, indexing, invites, icon, tags },
          embedded,
        ),
      ),
  );
}
