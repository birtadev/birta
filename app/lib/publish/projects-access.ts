// Who opens a project and what each person may do in it, as every client
// says it.
//
// Apart from projects.ts because it is a whole subject of its own — the general access,
// the roles, the invitations a creation sends and what came of them — while that file
// is about naming and addressing a project. The two meet only where a creation reports
// both.
//
// Exported from the package under its own subpath as well as the index, for the same
// reason body.ts is: the panel's create form needs the defaults as VALUES. This
// module depends on nothing at all, so it is safe from a client component. Keep it
// that way: an import added here is an import added to the bundle.

/**
 * Who opens every address of a project: "invited" — the owner and the
 * project's members; "link" — anyone holding an address, with the role by link.
 */
export type GeneralAccess = "invited" | "link";

/** A member's role, from the most to the least they may do. */
export type MemberRole = "edit" | "comment" | "view";

/** The role of whoever opens the project by link without being a member. */
export type LinkRole = "view" | "comment";

/** What a project gets when its owner said nothing about access. */
export const DEFAULT_GENERAL_ACCESS: GeneralAccess = "invited";

/** The role by link until the owner chose one. */
export const DEFAULT_LINK_ROLE: LinkRole = "view";

/** The role an invitation or a granted request carries until the owner chose one. */
export const DEFAULT_MEMBER_ROLE: MemberRole = "edit";

/** Whether search engines index a new project's address. */
export const DEFAULT_INDEXING = false;

/** The shortest password a project accepts. */
export const PASSWORD_MIN_LENGTH = 6;

/** Roles in ascending order — what "the next role" is read against. */
export const ROLE_ORDER: readonly MemberRole[] = ["view", "comment", "edit"];

/** Narrow an arbitrary value to a general access, or null — one parser for every surface. */
export function parseGeneralAccess(value: unknown): GeneralAccess | null {
  return value === "invited" || value === "link" ? value : null;
}

/** Narrow an arbitrary value to a member role, or null. */
export function parseMemberRole(value: unknown): MemberRole | null {
  return value === "edit" || value === "comment" || value === "view" ? value : null;
}

/** Narrow an arbitrary value to a role by link, or null. */
export function parseLinkRole(value: unknown): LinkRole | null {
  return value === "view" || value === "comment" ? value : null;
}

/** The role one step above this one, or null at the top. */
export function nextRole(role: MemberRole): MemberRole | null {
  const at = ROLE_ORDER.indexOf(role);
  return ROLE_ORDER[at + 1] ?? null;
}

/** One email a creation or a share invites, with the role it is invited to. */
export interface Invitation {
  email: string;
  // Omitted means DEFAULT_MEMBER_ROLE.
  role?: MemberRole;
}

/** What a creation call may say about access besides the name and the address. */
export interface CreateAccess {
  // Omitted means DEFAULT_GENERAL_ACCESS: a project nobody said anything about is
  // private.
  access?: GeneralAccess;
  // Only meaningful with "link"; omitted means DEFAULT_LINK_ROLE.
  linkRole?: LinkRole;
  // Omitted means DEFAULT_INDEXING.
  indexing?: boolean;
  invites?: Invitation[];
}

/** One email a creation or a share reached, and how. */
export interface InvitedLine {
  email: string;
  role: MemberRole;
  // "member" — an account already uses the email and the role is in force; "invite" —
  // nobody does yet, and the role starts when they first sign in with it; "owner" —
  // the owner's own email, which needs no invitation and got none.
  how: "member" | "invite" | "owner";
}

/** Narrow one line of a server answer to an invited line, or null. */
function toInvitedLine(value: unknown): InvitedLine | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("email" in value) || typeof value.email !== "string") return null;
  const role = "role" in value ? parseMemberRole(value.role) : null;
  const how = "how" in value ? value.how : null;
  if (role === null || (how !== "member" && how !== "invite" && how !== "owner")) return null;
  return { email: value.email, role, how };
}

/** Narrow a server's list of invited lines, dropping anything malformed. */
export function parseInvitedLines(value: unknown): InvitedLine[] {
  if (!Array.isArray(value)) return [];
  return value.map(toInvitedLine).filter((line): line is InvitedLine => line !== null);
}

/** What a creation did about access, as the server stored it. */
export interface CreatedAccess {
  access: GeneralAccess;
  linkRole: LinkRole;
  indexing: boolean;
  invited: InvitedLine[];
  /** Whether the instance sends mail, so the answer promises no email where it does not. */
  mail: boolean;
}

/** A role as an agent's answer names it. */
export function roleWord(role: MemberRole | "owner"): string {
  switch (role) {
    case "owner":
      return "owner";
    case "edit":
      return "can edit";
    case "comment":
      return "can comment";
    case "view":
      return "can view";
  }
}

/** The general access as one sentence of an agent's answer. */
export function generalAccessLine(access: GeneralAccess, linkRole: LinkRole): string {
  return access === "invited"
    ? "Who opens the site: invited only — every address of the project, versions and the draft " +
        "included, opens only for the owner and the people invited, signed in."
    : `Who opens the site: anyone with the link — the project address opens for whoever holds it, ` +
        `who ${roleWord(linkRole)}. Version and draft addresses still open only for the owner ` +
        "and the people invited.";
}

/** How someone without an account hears of the invitation: an instance without mail sends nothing. */
export function newcomerNews(mail: boolean): string {
  return mail
    ? "an invitation email went out"
    : "Birta sends no mail here, so an administrator has to give them a sign-in link";
}

/** Who a creation or a share reached, one line per email. */
export function invitedLines(invited: InvitedLine[], mail: boolean): string[] {
  return invited.map((line) => {
    switch (line.how) {
      case "member":
        return `${line.email} now ${roleWord(line.role)}.`;
      case "invite":
        return (
          `${line.email} has no account here yet: ${newcomerNews(mail)}, and the role ` +
          `(${roleWord(line.role)}) starts when they first sign in with that email.`
        );
      case "owner":
        return `${line.email} is the owner's own email: the owner has the project already, so no invitation went out.`;
    }
  });
}

/**
 * What the creation did about access, said plainly. The closing sentence answers "and
 * now change it": all of this is a setting of the project from here on.
 */
export function accessLines(sharing: CreatedAccess, agentSetsPassword = false): string[] {
  const lines = [generalAccessLine(sharing.access, sharing.linkRole)];
  if (sharing.access === "link") {
    lines.push(
      sharing.indexing
        ? "Search engines may index the project address."
        : "Search engines do not index the project address.",
    );
  }
  lines.push(...invitedLines(sharing.invited, sharing.mail));
  lines.push(
    "All of this is a setting of the project from now on: set_project_access changes the " +
      "setting of who opens the site, the role by link and indexing; share_project, change_role and " +
      "revoke_access change who reaches it; project_settings reads all of it. " +
      // The panel's own agent sets the password itself; an outside agent never does.
      (agentSetsPassword
        ? "set_project_access also sets and removes a password on the link."
        : "A password on the link is set only by the owner, in the access window."),
  );
  return lines;
}
