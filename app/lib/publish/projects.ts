import { tagsLabel } from "./tags";
import { accessLines, type CreatedAccess, roleWord, type MemberRole } from "./projects-access";
import { utcStamp } from "./http";

/** One project as a client sees it: its label, address and last publish. */
export interface ProjectSummary {
  name: string;
  slug: string;
  address: string;
  lastPublishedAt: string | null;
  lastStatus: string | null;
  // Shared with this account by someone else, and by whom. An agent has
  // to be able to tell "your site" from "a site you were let into": the owner is who
  // decides about the address and the domain.
  shared?: boolean;
  ownerEmail?: string | null;
  // The reader's role in a shared project: what the agent may do there.
  role?: MemberRole | null;
  // Blocked by an admin, or its owner banned: reads still work, changes are refused.
  blocked?: boolean;
  // The project's tags in the order they were added; empty when it has none.
  tags?: string[];
}

/** Render one project's last-publish state consistently across clients. */
export function lastPublishLabel(project: ProjectSummary): string {
  if (project.lastPublishedAt === null) return "not published yet";
  return `last published ${utcStamp(project.lastPublishedAt)} (${project.lastStatus})`;
}

/**
 * One line of the project list, as an agent reads it: both identities
 * (the name is what the person calls the site, the address is what the
 * other tools take), the site, the last publish, and for a shared project who owns
 * it.
 */
export function projectLine(project: ProjectSummary): string {
  const role = project.role === undefined || project.role === null ? "" : `, your role: ${roleWord(project.role)}`;
  const owner =
    project.shared === true
      ? ` — shared with you by ${project.ownerEmail ?? "its owner"}${role}`
      : "";
  const blocked =
    project.blocked === true ? " — BLOCKED: the project can be read but not changed" : "";
  // Tags go on a line of their own under the project: the line above is
  // parsed by its shape elsewhere (the chat's projects block), and a list of free text
  // appended to it would make that shape ambiguous.
  const tags = project.tags === undefined ? "" : `\n  tags: ${tagsLabel(project.tags)}`;
  return (
    `- ${project.name} — address: ${project.slug} — site: ${project.address} ` +
    `(${lastPublishLabel(project)})${owner}${blocked}${tags}`
  );
}

/** A project its owner deleted: the row stays, the files and the site are gone. */
export interface DeletedProject {
  name: string;
  /** The address it had while it lived. */
  address: string;
  /** ISO timestamp of the deletion. */
  deletedAt: string;
}

/** The day of a deletion, without the time: enough to tell "just now" from "last month". */
function deletionDay(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * Explain that the address belongs to a project its owner deleted. Said apart from "no
 * such project": an agent that still holds the address from earlier in a conversation
 * would otherwise take the project for a typo, or rebuild it without a word.
 */
export function projectDeletedMessage(deleted: DeletedProject): string {
  return (
    `The project "${deleted.name}" at the address "${deleted.address}" was deleted from the ` +
    `panel on ${deletionDay(deleted.deletedAt)}. Its files and its site are gone and cannot be ` +
    "brought back; nothing can be done with it here. Tell the owner, and make a new project at " +
    "that address only if they ask for it."
  );
}

/** The deleted projects as a block under the projects list; empty when there are none. */
export function deletedProjectsBlock(deleted: readonly DeletedProject[]): string {
  if (deleted.length === 0) return "";
  const lines = deleted.map(
    (each) => `  · ${each.name} — was at ${each.address}, deleted ${deletionDay(each.deletedAt)}`,
  );
  return [
    "Deleted projects (their files and sites are gone; listed so an address from earlier is not mistaken for a typo):",
    ...lines,
  ].join("\n");
}

/** Explain that project operations require the immutable site address. */
export function noSuchProjectMessage(address: string): string {
  return (
    `No project with the address "${address}". Projects are addressed by their site ` +
    "address, not by their name — use list_projects to see both."
  );
}

/**
 * Explain that a project this connection used to reach is no longer shared with it. Said
 * in its own words rather than as "no such project": the owner took the access back or the
 * person left the project, and an agent that hears the address is unknown would go looking
 * for a mistake that is not there. Only ever sent to someone who genuinely had access, so
 * it reveals nothing to a stranger.
 */
export function accessRevokedMessage(address: string): string {
  return (
    `You no longer have access to the project "${address}", so nothing can be done with it ` +
    "here. Everything already published to it stays part of the project. Its owner can share " +
    "it with you again."
  );
}

/**
 * Explain that this is one of the few things only a project's owner does. Names what is
 * theirs, so an agent working on a shared project stops retrying and tells the person what
 * to ask the owner for.
 *
 * The project's SETTINGS are named as a group: every one of them is the
 * owner's, and a refusal that listed only some would read as if the others were open.
 */
export function ownerOnlyMessage(): string {
  return (
    "Only the project's owner can do this — who has access and with which role, who opens " +
    "the site, the password, indexing, its own domain, our branding on the site, deleting " +
    "published versions or the project stay with them. Reading the settings is yours."
  );
}

/**
 * Explain that the caller's role in a shared project does not allow this operation: what
 * the role does allow, and who changes it.
 */
export function roleTooLowMessage(): string {
  return (
    "Your role in this project doesn't allow this. With it you can open the version history, " +
    "read the files of versions and the remarks. Roles are granted by the project's owner."
  );
}

export type CreateRejectionCode =
  | "invalid"
  // Two hyphens in a row are what tells a version address from a site address, so a site
  // address may not spell them.
  | "double_hyphen"
  | "reserved"
  | "taken"
  | "name_invalid"
  // The name is or holds a link (a scheme or "www."): it travels into invitation emails.
  | "name_link"
  // The name is used by another project of the caller's own account…
  | "name_taken"
  // …or of the account a shared project belongs to: a member renaming it
  // collides with names they cannot see, so the refusal has to say whose they are.
  | "name_taken_by_owner"
  | "no_address"
  // The icon is not exactly one emoji.
  | "icon_invalid";

/** Render a create or rename rejection consistently across clients. */
export function createRejectionMessage(code: CreateRejectionCode): string {
  switch (code) {
    case "invalid":
      return (
        "That site address can't be used. Use 1–63 characters: lowercase letters, " +
        "digits and hyphens, not starting or ending with a hyphen."
      );
    case "double_hyphen":
      return (
        "That site address can't be used: two hyphens in a row are reserved for version " +
        "addresses. Use single hyphens."
      );
    case "reserved":
      return "That site address is reserved. Pass a different address.";
    case "taken":
      return (
        "That site address is already taken — it may belong to another project, or to a " +
        "deleted one (addresses stay reserved after deletion). Pass a different address."
      );
    case "name_invalid":
      return "A project needs a name of 1–60 characters, on one line.";
    case "name_link":
      return "A project name can't be or contain a link. Name the project without the web address.";
    case "name_taken":
      return "You already have a project with that name. Pick a different name.";
    case "name_taken_by_owner":
      return (
        "The owner of this project already has a project with that name — names are unique " +
        "within the account the project belongs to. Pick a different name."
      );
    case "icon_invalid":
      return "A project icon must be exactly one emoji.";
    case "no_address":
      return (
        "No site address could be built from that name, so nothing was created. " +
        "Pass the address explicitly — lowercase letters, digits and hyphens."
      );
  }
}

/**
 * Whether the site carries the mark, as a change of it is reported.
 *
 * The brand is passed in, never spelled here: it is the edition's own, and
 * this package is shared by both.
 */
export function markSetMessage(shown: boolean, productName: string): string {
  return shown
    ? `The site now carries our branding that says it was made with ${productName}. Visitors see it on every page.`
    : "Our branding is off for this project: visitors no longer see it. It is set per project, so the owner's other projects keep theirs.";
}

/** Render a successful project creation consistently across clients. */
export function createdMessage(
  name: string,
  slug: string,
  address: string,
  sharing: CreatedAccess,
  agentSetsPassword = false,
): string {
  const head =
    `Created project "${name}" at the address ${slug}. Its site will be at ${address} once ` +
    `you publish to it. Pass "${slug}" as the project in the other tools.`;
  return [head, ...accessLines(sharing, agentSetsPassword)].join("\n");
}

/** Render a rename while making the unchanged address explicit. */
export function renamedMessage(name: string, slug: string, address: string): string {
  return (
    `Renamed the project to "${name}". Its address is still ${slug} and the site keeps ` +
    `opening at ${address} — links already handed out are unaffected.`
  );
}
