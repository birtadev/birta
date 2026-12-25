// A project's settings as an agent reads them: the state
// — our branding on the published site, the project's general access, its own domain,
// the people who reach it with their roles, invitations and requests — and the one
// paragraph that reads it back.
//
// One renderer for every sentence. What CHANGING a setting says lives next door —
// settings-sharing.ts and settings-domain.ts — one subject per file.
//
// The brand is passed in, never spelled here — it is the edition's own.

import {
  generalAccessLine,
  roleWord,
  type GeneralAccess,
  type LinkRole,
  type MemberRole,
} from "./projects-access";

/**
 * The settings tools, by name. The MCP server registers exactly these,
 * and its test asserts against this list rather than against a copy of it.
 */
export const SETTINGS_TOOL_NAMES = [
  "project_settings",
  "set_project_access",
  "share_project",
  "change_role",
  "revoke_access",
  "connect_domain",
  "verify_domain",
  "disconnect_domain",
] as const;

/**
 * The most addresses one call may name. Stated here so the tool schema
 * can refuse a longer list before it is sent and the description can quote the number;
 * the server enforces the same cap, and a test pins the two to each other — the panel's
 * own field cannot import this package, so the number exists twice on purpose.
 */
export const MAX_LISTED_EMAILS = 20;

/** What the owner puts at their domain registrar to point a domain at us. */
export interface RegistrarTarget {
  // A-record value for a root domain: the edge's public address.
  ip: string;
  // CNAME target for a subdomain: the project's standard address.
  cname: string;
}

export type DomainState = "pending" | "active";

/** The project's own domain as an agent reads it. */
export interface SettingsDomain {
  domain: string;
  state: DomainState;
}

/** One person who reaches the project, named as the owner recognises them. */
export interface SettingsPerson {
  email: string;
  // The account's own name, absent when it never set one.
  name?: string;
}

/** A member with the role they hold. */
export interface SettingsMember extends SettingsPerson {
  role: MemberRole;
}

/** An invitation to an email with no account yet. */
export interface SettingsInvite {
  email: string;
  role: MemberRole;
}

/** Someone asking for access or a higher role, undecided. */
export interface SettingsAccessRequest extends SettingsPerson {
  requestedRole: MemberRole;
}

/** The project's general access as an agent reads it. */
export interface SettingsAccess {
  general: GeneralAccess;
  linkRole: LinkRole;
  // Whether a password guards the link — never the password itself.
  passwordOn: boolean;
  indexing: boolean;
}

/** Every setting of one project, read in one go. */
export interface ProjectSettings {
  name: string;
  slug: string;
  // The project's standard address — the one that works in every domain state.
  address: string;
  // The reader's own role: only the owner changes the settings; every
  // member reads them.
  role: "owner" | MemberRole;
  // Whether visitors see our branding; any owner may hide it.
  branding: { shown: boolean };
  access: SettingsAccess;
  // Null means no own domain is connected — an explicit empty state, not silence.
  domain: SettingsDomain | null;
  // What to put at the registrar. Only for someone who can act on it, so a member
  // gets null, exactly as the panel shows them no domain form.
  registrar: RegistrarTarget | null;
  // False on an instance where projects get no domain of their own.
  domainsAvailable: boolean;
  owner: SettingsPerson;
  // Empty means the project is shared with nobody.
  members: SettingsMember[];
  invites: SettingsInvite[];
  // Only the owner decides requests, so only the owner is told them; empty for a member.
  requests: SettingsAccessRequest[];
  // The email of the account this connection works under — one of the people above. Said
  // outright because an agent has no other way to learn whose agent it is: the token names
  // nobody, and guessing from the owner would be wrong for a member.
  you: string;
}

/** One person as a line names them: the email is the handle, the name is a courtesy. */
function personLabel(person: SettingsPerson): string {
  return person.name === undefined || person.name.trim() === ""
    ? person.email
    : `${person.name} (${person.email})`;
}

/**
 * Which of the people the reader is, as its own line rather than a mark on
 * the person's line: an agent looks for one sentence, not for a suffix that may sit
 * after a name, after an email, or on the owner's line. An empty email — a server
 * that does not name the reader yet, or a reader who lost access between two reads —
 * is said as unknown rather than as somebody else's.
 */
function youLine(you: string): string {
  return you === ""
    ? "You: unknown — the connection could not tell which account it works under."
    : `You: ${you} — the account this connection works under.`;
}

/**
 * What to set at the domain registrar, as the owner copies it. Both records are given
 * because only the owner knows which of the two their domain is, and the values are
 * passed through verbatim — they are copied into somebody else's control panel.
 */
export function registrarLines(target: RegistrarTarget): string[] {
  return [
    `  - a root domain (example.com): an A record pointing at ${target.ip}`,
    `  - a subdomain (shop.example.com): a CNAME record pointing at ${target.cname}`,
  ];
}

/**
 * The general access with what goes with it: the role by link, whether
 * a password guards it — never the value — and indexing.
 */
function accessLines(access: SettingsAccess, role: "owner" | MemberRole): string[] {
  const lines = [generalAccessLine(access.general, access.linkRole)];
  if (access.general === "link") {
    lines.push(
      access.passwordOn
        ? "Password: on — opening the link asks for the password; members are never asked."
        : "Password: off.",
    );
    lines.push(
      access.indexing && !access.passwordOn
        ? "Indexing: on — search engines may index the project address."
        : "Indexing: off — search engines do not index the project address.",
    );
  }
  if (role === "owner") {
    lines.push("set_project_access changes who opens the site, the role by link and indexing.");
  }
  return lines;
}

/**
 * Our branding on the published site. The tool that
 * changes it is named only for the owner: a member's call would be refused, and the
 * whole point of naming a tool is that the reader can use it.
 */
function brandingLine(
  branding: { shown: boolean },
  productName: string,
  role: "owner" | MemberRole,
): string {
  const seen = `Branding: visitors see the line saying the site was made with ${productName}.`;
  const hidden =
    "Branding: hidden — visitors see no line of ours. It is set per project, so the owner's other projects keep theirs.";
  if (!branding.shown) {
    // Both states name the way back for the owner: an agent told the mark is off and
    // given no way to put it back has to guess at one.
    return role === "owner" ? `${hidden} set_site_mark with show: true brings it back.` : hidden;
  }
  return role === "owner"
    ? `${seen} The owner can hide it (set_site_mark with show: false).`
    : `${seen} The owner can hide it.`;
}

/**
 * The own domain and what it means for where the site opens right now. Tool names only
 * for the owner, the same rule the branding line follows: a member's call would be
 * refused, and naming a tool to someone who cannot use it is coaching them into that.
 */
function domainLines(settings: ProjectSettings): string[] {
  const { domain, address, registrar, role } = settings;
  // A row left from before the instance lost its sites domain is moot as well.
  if (!settings.domainsAvailable) {
    return [`Own domain: not available on this server. The site opens at ${address}.`];
  }
  if (domain === null) {
    const none = `Own domain: none connected. The site opens at ${address}`;
    return [
      role === "owner"
        ? `${none}; connect_domain adds a domain of the owner's.`
        : `${none}. The owner can connect a domain of their own.`,
    ];
  }
  if (domain.state === "pending") {
    const lines = [
      `Own domain: ${domain.domain} — waiting to be checked. The site does not open on it yet, and ${address} works as before.`,
    ];
    if (registrar !== null) {
      lines.push("  At the domain registrar, point the domain at us:", ...registrarLines(registrar));
      lines.push("  Then call verify_domain; the check only ever runs when it is asked for.");
    }
    return lines;
  }
  return [
    `Own domain: ${domain.domain} — active, over a secure connection. The site opens on it, and ${address} keeps working.`,
  ];
}

/**
 * Who reaches the project: its owner, every member with their role, the invitations
 * still waiting for an account and the requests still waiting for the owner.
 */
function peopleLines(settings: ProjectSettings): string[] {
  const head = `People with access: the owner, ${personLabel(settings.owner)}.`;
  const lines =
    settings.members.length === 0
      ? [`${head} The project is shared with nobody else.`]
      : [head, ...settings.members.map((member) => `  - ${personLabel(member)} — ${roleWord(member.role)}`)];
  if (settings.invites.length > 0) {
    lines.push("Invited, no account yet — the role starts when they first sign in with that email:");
    lines.push(...settings.invites.map((invite) => `  - ${invite.email} — ${roleWord(invite.role)}`));
  }
  if (settings.requests.length > 0) {
    lines.push("Asking for access — the owner grants or declines it in the panel:");
    lines.push(
      ...settings.requests.map((request) => `  - ${personLabel(request)} asks for "${roleWord(request.requestedRole)}"`),
    );
  }
  lines.push(youLine(settings.you));
  return lines;
}

/**
 * Every setting of one project in one answer — including the states
 * that are empty, said as such: an agent that heard nothing about the domain would
 * report "I don't know" for a project that simply has none.
 */
export function renderProjectSettings(settings: ProjectSettings, productName: string): string {
  const head = `Settings of "${settings.name}" — address ${settings.slug}, site at ${settings.address}:`;
  const lines = [
    head,
    brandingLine(settings.branding, productName, settings.role),
    ...accessLines(settings.access, settings.role),
    ...domainLines(settings),
    ...peopleLines(settings),
  ];
  if (settings.role !== "owner") {
    lines.push(
      `Your role here: ${roleWord(settings.role)}. These settings are the owner's to change — reading them is yours.`,
    );
  }
  return lines.join("\n");
}
