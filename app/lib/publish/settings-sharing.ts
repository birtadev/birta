// What an agent is told about who reaches a project: the
// general access after it was set, what a sharing call did address by address, a role
// change, and what taking someone's access away would do — said before it is done.
//
// Apart from settings.ts, which holds the state and the paragraph that reads it, and
// from settings-domain.ts, which is the domain's own vocabulary. One subject per file:
// the wording is most of what this package is, and one file holding all of it grows past
// what anyone reads at once.

import {
  generalAccessLine,
  newcomerNews,
  roleWord,
  type GeneralAccess,
  type LinkRole,
  type MemberRole,
} from "./projects-access";

/** The general access after it was set, and what it did to the addresses. */
export function projectAccessSetMessage(
  projectName: string,
  access: GeneralAccess,
  linkRole: LinkRole,
  indexing: boolean,
  passwordOn: boolean,
  // The panel's own agent sets the password itself, so "only the owner changes it" would be untrue there.
  agentSetsPassword = false,
): string {
  const lines = [`Access to "${projectName}" is set. ${generalAccessLine(access, linkRole)}`];
  if (access === "link") {
    // For an outside agent the password is the owner's alone, and its change leaves it as it was.
    if (passwordOn) {
      lines.push(
        agentSetsPassword
          ? "A password guards the link: opening it asks for the password."
          : "A password still guards the link; only the owner changes it, in the access window.",
      );
    }
    lines.push(
      indexing && !passwordOn
        ? "Search engines may index the project address."
        : "Search engines do not index the project address.",
    );
  }
  return lines.join(" ");
}

/**
 * The values that are none of the allowed ones: named rather than forgiven, because
 * quietly closing a project whose owner asked to open it is the wrong forgiveness.
 */
export function projectAccessInvalidMessage(): string {
  return (
    'Pass access as "invited" (only the owner and the people invited) or "link" (anyone ' +
    'holding the project address), link_role as "view" or "comment", and indexing as true or ' +
    "false. Nothing was changed."
  );
}

/** An agent asked about the password: it is the owner's, set in the panel. */
export function passwordRefusedMessage(): string {
  return (
    "The password on the link is set only by the project's owner, in the access window of the " +
    "panel or of the site's menu — an agent cannot switch it on, off or change it. Nothing was changed."
  );
}

/** A password the panel's agent passed that is no password: too short, or not text. */
export function passwordInvalidMessage(minLength: number): string {
  return (
    `Pass password as text of at least ${minLength} characters, or false to switch it off. ` +
    "Nothing was changed."
  );
}

/** A password saved on a project nobody opens by link yet: say it waits, or it reads as protection in force. */
export function passwordWaitsMessage(): string {
  return 'The password is saved and starts to guard the site once access is "link"; now only invited people open it.';
}

/** A role that is none of the three. */
export function roleInvalidMessage(): string {
  return 'Pass role as "edit", "comment" or "view". Nothing was changed.';
}

// What one email a sharing call named came to. Every one of them is a state the owner
// can see and act on, so none of them is a failure of the call.
export type ShareOutcome = "granted" | "invited" | "own-project" | "already-granted" | "already-invited";

export interface ShareResultLine {
  email: string;
  role: MemberRole;
  outcome: ShareOutcome;
}

/** One line per email, in the order they were named. */
function shareLine(result: ShareResultLine, mail: boolean): string {
  const role = roleWord(result.role);
  switch (result.outcome) {
    case "granted":
      return `  - ${result.email} — now ${role}: the project is in their panel and in their agent's project list${mail ? ", and an invitation email went out" : ""}.`;
    case "invited":
      return (
        `  - ${result.email} — no account uses this email yet: ${newcomerNews(mail)}, and ` +
        `the role (${role}) starts when they first sign in with it.`
      );
    case "own-project":
      return `  - ${result.email} — this is the owner's own email; the project is already theirs.`;
    case "already-granted":
      return `  - ${result.email} — already has access, so nothing changed for them; change_role changes their role.`;
    case "already-invited":
      return `  - ${result.email} — already invited, so nothing was sent again; change_role changes the invited role.`;
  }
}

/**
 * What a sharing call did, address by address. Every email is named,
 * including the ones nothing happened for: the owner asked for that person, and an
 * answer that only counted the successes would leave the agent unable to say why a
 * colleague never turned up.
 *
 * `repeated` are the spellings folded into a line above — one address written twice is
 * one person, and saying so is how the answer stays a line per address the owner named.
 */
export function shareResultLines(
  projectName: string,
  results: ShareResultLine[],
  mail: boolean,
  repeated: string[] = [],
): string {
  const lines = [`Access to "${projectName}" — address by address:`, ...results.map((result) => shareLine(result, mail))];
  if (repeated.length > 0) {
    lines.push(
      `  - ${repeated.join(", ")} — the same address as one above, however it was spelled, so it appears once.`,
    );
  }
  return lines.join("\n");
}

/** A role change, done. */
export function roleChangedMessage(email: string, role: MemberRole, projectName: string, invited: boolean): string {
  return invited
    ? `The invitation of ${email} to "${projectName}" now carries the role: ${roleWord(role)}.`
    : `${email} now ${roleWord(role)} in "${projectName}".`;
}

/**
 * What taking someone's access away does, said BEFORE anything is done.
 * The confirmation is a flag on the next call and nothing is remembered in between, so
 * this sentence has to carry everything the owner needs to decide.
 */
export function revokeWarningMessage(email: string, projectName: string): string {
  return [
    `Nothing has changed. Taking ${email} off "${projectName}" means the project disappears from their panel and from their agent's project list, and an invitation to that email stops working.`,
    "Everything they published or wrote stays part of the project.",
    "Tell the owner that, and call revoke_access again with confirm: true to go ahead.",
  ].join(" ");
}

/** The revocation, once it was confirmed. */
export function revokedMessage(email: string, projectName: string): string {
  return [
    `${email} no longer reaches "${projectName}": it is gone from their panel and from their agent's project list.`,
    "What they did stays part of the project. The owner can share it with them again at any time.",
  ].join(" ");
}

/** A sharing call that named nobody: there is nothing to do and nothing was done. */
export function shareNeedsEmailsMessage(): string {
  return "Name at least one email to give access to. Nothing was given.";
}

/** A sharing call whose list is not a list of addresses. */
export function shareEmailsInvalidMessage(): string {
  return "Pass emails as a list of addresses. Nothing was given.";
}

/** A sharing call over the cap — refused whole rather than truncated. */
export function shareTooManyEmailsMessage(max: number): string {
  return `Name at most ${max} emails at once. Nothing was given.`;
}

/**
 * The budget on addresses asked about at once, spent for now. Its own
 * sentence, because the panel and the agent answer it and a near-copy on one is how they
 * start telling an owner two different things about the same refusal.
 */
export function shareTooManyAttemptsMessage(): string {
  return (
    "Too many addresses asked about just now. Nothing was given — try again in a moment."
  );
}

/** A revocation that named nobody. */
export function revokeNeedsEmailMessage(): string {
  return "Name the email of the person to take off the project. Nothing was changed.";
}

/** The owner cannot be taken off their own project: their access IS the project. */
export function cannotRevokeOwnerMessage(projectName: string): string {
  return (
    `That email is the owner of "${projectName}", and an owner cannot be taken off their own ` +
    "project — their access is the project itself. Deleting the project is a separate thing, and " +
    "it is done in the panel."
  );
}

/** Nobody by that email works on this project — what the owner has to hear instead. */
export function noSuchMemberMessage(email: string, projectName: string): string {
  return (
    `Nobody with the email ${email} has access to or an invitation in "${projectName}", so there was nothing to change. ` +
    "Read the project settings to see who does."
  );
}
