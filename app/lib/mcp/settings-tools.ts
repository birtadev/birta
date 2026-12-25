// The online connection's project-settings tools: reading every
// setting of a project, who opens it, and who works on it with which role.
//
// Owner-only, all but the read: a member of a shared project sees the
// settings — the same ones their panel shows them — and is refused every change in the
// words that name what is the owner's. The domain's three tools live next door in
// domain-tools.ts; the two files split by subject, not by surface.
//
// The branding switch is here as well, next to the other settings it is read with — its
// registration stays in tools.ts, where the edition's brand its title carries is read.
//
// Nothing here decides policy: the outcomes come from lib/projects/sharing-actions.ts,
// which the panel's route calls too, and the wording from @/lib/publish. This file is
// the mapping between them.

import {
  cannotRevokeOwnerMessage,
  markSetMessage,
  noSuchMemberMessage,
  passwordInvalidMessage,
  passwordRefusedMessage,
  passwordWaitsMessage,
  projectAccessInvalidMessage,
  projectAccessSetMessage,
  renderProjectSettings,
  roleChangedMessage,
  roleInvalidMessage,
  revokeNeedsEmailMessage,
  revokeWarningMessage,
  revokedMessage,
  shareEmailsInvalidMessage,
  shareNeedsEmailsMessage,
  shareResultLines,
  shareTooManyAttemptsMessage,
  shareTooManyEmailsMessage,
} from "@/lib/publish";
import {
  parseGeneralAccess,
  parseLinkRole,
  parseMemberRole,
  PASSWORD_MIN_LENGTH,
} from "@/lib/publish/projects-access";

import { getCompanyConfig, mailEnabled } from "@/lib/config";
import { projectForUser } from "@/lib/projects/access";
import { setProjectMark } from "@/lib/projects/repo";
import { readProjectSettings } from "@/lib/projects/settings";
import { changeRoleByEmail, revokeMemberByEmail, shareProjectWith } from "@/lib/projects/sharing-actions";
import { readGeneralAccessChange, setGeneralAccess } from "@/lib/visibility/general-access";
import { setProjectPassword, type PasswordChange } from "@/lib/visibility/password";

import { noSuchProject, ownedProject, type ToolText } from "./shared";

/** Every setting of one project in one answer — a member reads it too. */
export async function projectSettingsTool(ownerId: string, slug: string): Promise<ToolText> {
  const hit = await projectForUser(ownerId, slug);
  if (!hit) return await noSuchProject(ownerId, slug);

  const settings = await readProjectSettings(hit.project, hit.role, ownerId);
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  return { text: renderProjectSettings(settings, COMPANY_PRODUCT_NAME), isError: false };
}

/**
 * Change the general access, the role by link or indexing. Only what
 * the call names changes. For an outside agent the password is never touched: it is the
 * owner's, in an access window. The panel's own agent sets it or switches it off, since the
 * person asking sits in that panel. No confirmation — the opposite call undoes it.
 */
export async function setProjectAccessTool(
  ownerId: string,
  slug: string,
  fields: { access?: string; linkRole?: string; indexing?: boolean; password?: unknown },
  embedded = false,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;
  // The password is the owner's alone; the rest of the call is not applied
  // either, so the agent does not report a half-done request as done.
  // null is how some models spell "not given".
  if (fields.password !== undefined && fields.password !== null && !embedded) return { text: passwordRefusedMessage(), isError: true };
  // Read before anything is saved, so a bad password does not leave the access half-changed.
  const password = readPasswordChange(fields.password);
  if (password === "invalid") return { text: passwordInvalidMessage(PASSWORD_MIN_LENGTH), isError: true };

  // A value outside its set is the caller's mistake, and quietly closing a project
  // whose owner asked to open it is the wrong forgiveness.
  const change = readGeneralAccessChange({
    access: fields.access,
    linkRole: fields.linkRole,
    indexing: fields.indexing,
  });
  if (change === "invalid") return { text: projectAccessInvalidMessage(), isError: true };

  const accessSaved = await setGeneralAccess(reach.project, change);
  // Resolved a moment ago, so this only happens if the project was deleted in between.
  if (accessSaved === null) return await noSuchProject(ownerId, slug);
  const saved = password === null ? accessSaved : await setProjectPassword(accessSaved, password);
  if (saved === null) return await noSuchProject(ownerId, slug);
  // Length was checked above; the store's own check is the same one.
  if (saved === "too_short") return { text: passwordInvalidMessage(PASSWORD_MIN_LENGTH), isError: true };
  const access = parseGeneralAccess(saved.generalAccess) ?? "invited";
  // The password itself is never said back: the agent passed it and already holds it.
  const text = projectAccessSetMessage(
    saved.name,
    access,
    parseLinkRole(saved.linkRole) ?? "view",
    saved.indexing,
    saved.passwordOn,
    embedded,
  );
  const waits = password?.on === true && access !== "link";
  return { text: waits ? `${text} ${passwordWaitsMessage()}` : text, isError: false };
}

/** The password part of a call: null when it names none, "invalid" when it is neither text long enough nor false. */
function readPasswordChange(given: unknown): PasswordChange | null | "invalid" {
  if (given === undefined || given === null) return null;
  if (given === false) return { on: false };
  if (typeof given !== "string" || given.length < PASSWORD_MIN_LENGTH) return "invalid";
  return { on: true, password: given };
}

/**
 * Give a list of emails access to the project. Every address is reported,
 * including the ones nothing happened for: an email with no account behind it is passed
 * over rather than refusing the whole call, so a conversation about building a site does
 * not stop on somebody else's sign-up.
 */
export async function shareProjectTool(
  ownerId: string,
  slug: string,
  emails: string[],
  role?: string,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;

  const asked = role === undefined ? undefined : parseMemberRole(role);
  if (asked === null) return { text: roleInvalidMessage(), isError: true };
  const outcome = await shareProjectWith(ownerId, reach.project, emails, asked);
  switch (outcome.kind) {
    case "no-emails":
      return { text: shareNeedsEmailsMessage(), isError: true };
    case "invalid-emails":
      return { text: shareEmailsInvalidMessage(), isError: true };
    case "too-many-emails":
      return { text: shareTooManyEmailsMessage(outcome.max), isError: true };
    case "too-many-attempts":
      return { text: shareTooManyAttemptsMessage(), isError: true };
    case "shared":
      return {
        text: shareResultLines(reach.project.name, outcome.results, mailEnabled(), outcome.repeated),
        isError: false,
      };
  }
}

/**
 * Change a member's or an invitation's role by email. Takes effect on
 * the person's next request; no confirmation, the opposite call undoes it.
 */
export async function changeRoleTool(
  ownerId: string,
  slug: string,
  email: string,
  role: string,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;

  const project = reach.project;
  const outcome = await changeRoleByEmail(project, email, role);
  switch (outcome.kind) {
    case "no-email":
      return { text: revokeNeedsEmailMessage(), isError: true };
    case "invalid-role":
      return { text: roleInvalidMessage(), isError: true };
    case "owner":
      return { text: cannotRevokeOwnerMessage(project.name), isError: true };
    case "no-such-member":
      return { text: noSuchMemberMessage(outcome.email, project.name), isError: true };
    case "changed":
      return {
        text: roleChangedMessage(outcome.email, outcome.role, project.name, outcome.invited),
        isError: false,
      };
  }
}

/**
 * Take one person's access away. The first call changes nothing and says
 * what would happen; only a repeat call carrying the confirmation does it. The flag is
 * read off THIS call and nothing is remembered between them, so confirming in advance
 * is impossible.
 */
export async function revokeAccessTool(
  ownerId: string,
  slug: string,
  email: string,
  confirm?: boolean,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;

  const project = reach.project;
  const outcome = await revokeMemberByEmail(project, email, confirm === true);
  switch (outcome.kind) {
    case "no-email":
      return { text: revokeNeedsEmailMessage(), isError: true };
    case "owner":
      return { text: cannotRevokeOwnerMessage(project.name), isError: true };
    case "no-such-member":
      return { text: noSuchMemberMessage(outcome.email, project.name), isError: true };
    case "needs-confirmation":
      return { text: revokeWarningMessage(outcome.email, project.name), isError: true };
    case "revoked":
      return { text: revokedMessage(outcome.email, project.name), isError: false };
  }
}

/**
 * Show or hide the mark that says the site was made here — an
 * ordinary project setting, so the agent has it too, and the project's OWNER only.
 */
export async function setSiteMarkTool(
  ownerId: string,
  projectSlug: string,
  show: boolean,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, projectSlug);
  if ("refusal" in reach) return reach.refusal;
  const project = reach.project;

  const updated = await setProjectMark(project.id, !show);
  if (!updated) return await noSuchProject(ownerId, projectSlug);
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  return {
    text: markSetMessage(!updated.hideBadge, COMPANY_PRODUCT_NAME),
    isError: false,
  };
}
