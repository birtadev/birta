// The project-settings tools as the calling model sees them: names,
// argument schemas and descriptions. The MCP server registers from this one place.

import { z } from "zod";

import { MAX_LISTED_EMAILS } from "./settings";
import { TOOL_READS, TOOL_ADDS_OPEN_WORLD, TOOL_REPLACES_OPEN_WORLD } from "./tool-annotations";

const PROJECT_ARG = z.string().describe("Project address (use list_projects to find it)");

// Said the same way on both destructive tools: what the flag is for, and what its
// absence means. A model that reads "optional" without this reads it as noise.
const CONFIRM_NOTE =
  "Leave it out on the first call: nothing is changed and the answer says what would happen, " +
  "for the owner to hear. Pass true only after they have said to go ahead. There is no way to " +
  "confirm in advance — the flag counts only on the call that carries it.";

/**
 * Every settings tool's registration config, keyed by tool name. Spread straight into
 * the MCP server's registerTool.
 */
export const SETTINGS_TOOL_SPECS = {
  project_settings: {
    title: "Show a project's settings",
    annotations: TOOL_READS,
    description:
      "Read all of one project's settings at once: our branding on the published site, who opens the site — invited only, or anyone with the link and " +
      "the role by link — whether a password guards the link (never the password itself) and " +
      "indexing, the project's own domain with its state — plus what to put at the domain " +
      "registrar while it waits to be checked — and the people: the owner, every member with " +
      "their role, invitations still waiting for an account and, for the owner, requests for " +
      "access. A project with no domain and nobody else on it says so. The answer also names the " +
      "account this connection works under and its role — that is how you learn which email is " +
      "yours. Changing any of these belongs to the project's owner; members read them.",
    inputSchema: { project: PROJECT_ARG },
  },

  set_project_access: {
    title: "Set who opens a project",
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Change who opens the project's site, the role of whoever opens it by link, or whether " +
      "search engines index it. That setting covers the project address and its own domain; " +
      "version and draft addresses always open only for the owner and the people invited. Pass " +
      "only what changes — the rest stays as it was. There is no password here: the password on " +
      "the link is set only by the owner, in the access window of the panel or of the site's " +
      "menu, and changing access here leaves it as it was. Set it only when the owner has said " +
      "what they want. Only the project's owner can do this.",
    inputSchema: {
      project: PROJECT_ARG,
      access: z
        .enum(["invited", "link"])
        .optional()
        .describe(
          '"invited" — only the owner and the people invited, signed in. ' +
            '"link" — anyone holding the project address, with the role by link',
        ),
      link_role: z
        .enum(["view", "comment"])
        .optional()
        .describe(
          'What someone who opens the project by link may do: "view" — look at the site; ' +
            '"comment" — also read and leave remarks',
        ),
      indexing: z
        .boolean()
        .optional()
        .describe("Whether search engines may index the project address; only takes effect with \"link\" and no password"),
      // Named so a password the agent passes anyway is refused aloud rather than
      // dropped by the schema, which would read as done.
      password: z
        .unknown()
        .optional()
        .describe("Not accepted: the password is set only by the owner. Passing it changes nothing"),
    },
  },

  share_project: {
    title: "Invite people to a project",
    // Destructive although it only adds: every address gets an invitation email, and a
    // sent email cannot be taken back (the stores' line for irreversible sends).
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Invite one or more emails to the project with a role: \"edit\" — work on it as the owner " +
      "does (drafts, publishing, rollback, forms, leads, stats); \"comment\" — open every address " +
      "and leave remarks; \"view\" — open every address and look. A member sees the project in " +
      "their own panel and in their own agent's project list. Each email gets an invitation " +
      "email; an email nobody has an account with yet becomes an invitation, and the role starts " +
      "when they first sign in with it. The answer reports every address separately. " +
      `At most ${MAX_LISTED_EMAILS} addresses in one call — a longer list is refused whole, ` +
      "with nobody invited, so split it. Only the project's owner can do this.",
    inputSchema: {
      project: PROJECT_ARG,
      emails: z
        .array(z.string())
        .max(MAX_LISTED_EMAILS)
        .describe(`Emails to invite, as the owner spells them; up to ${MAX_LISTED_EMAILS}`),
      role: z
        .enum(["edit", "comment", "view"])
        .optional()
        .describe('The role every email in this call gets; "edit" when left out'),
    },
  },

  change_role: {
    title: "Change someone's role in a project",
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Change the role of a member, or of an invitation still waiting for an account, by the email " +
      "the settings list them under. Takes effect on their next action. Only the project's owner " +
      "can do this.",
    inputSchema: {
      project: PROJECT_ARG,
      email: z.string().describe("Email of the member or the invitation"),
      role: z.enum(["edit", "comment", "view"]).describe("The new role"),
    },
  },

  revoke_access: {
    title: "Take someone's access to a project away",
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Take one person's access to the project away, or withdraw an invitation, by the email the " +
      "settings list them under. The project disappears from their panel and from their agent's " +
      "project list; everything they published or wrote stays part of the project. Only the " +
      `project's owner can do this. ${CONFIRM_NOTE}`,
    inputSchema: {
      project: PROJECT_ARG,
      email: z.string().describe("Email of the person or the invitation to take off the project"),
      confirm: z
        .boolean()
        .optional()
        .describe("true only on the repeat call, after the owner has agreed to the consequences"),
    },
  },

  connect_domain: {
    title: "Connect the owner's own domain to a project",
    annotations: TOOL_ADDS_OPEN_WORLD,
    description:
      "Connect a domain the owner controls to the project. It starts out waiting to be checked: " +
      "the site does not open on it yet, and the project's standard address works as before. The " +
      "answer carries what to set at the domain registrar so the domain points at us — pass those " +
      "values on exactly as they are, the owner copies them. Then call verify_domain. One own " +
      "domain per project.",
    inputSchema: {
      project: PROJECT_ARG,
      domain: z
        .string()
        .describe("The domain to connect, like example.com or shop.example.com"),
    },
  },

  verify_domain: {
    title: "Check whether a project's domain points at us",
    annotations: TOOL_ADDS_OPEN_WORLD,
    description:
      "Check the project's connected domain on demand — the only thing that makes it live. If it " +
      "points at us, it becomes active and the site opens on it over a secure connection, which " +
      "is arranged automatically. If it does not yet, it stays waiting and the answer says so; a " +
      "registrar's change takes a while to spread. One check per project per short window — a " +
      "call inside it is refused and says how long to wait.",
    inputSchema: { project: PROJECT_ARG },
  },

  disconnect_domain: {
    title: "Disconnect a project's own domain",
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Let the project's own domain go. The site stops opening on it and opens on its standard " +
      "address; the domain is then free to be connected again, here or to another project. " +
      `${CONFIRM_NOTE}`,
    inputSchema: {
      project: PROJECT_ARG,
      confirm: z
        .boolean()
        .optional()
        .describe("true only on the repeat call, after the owner has agreed to the consequences"),
    },
  },
} as const;
