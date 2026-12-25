import { msg } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import { actionLink, emailShell, footnote, paragraph, plainText } from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";
import type { MemberRole } from "@/lib/publish/projects-access";

// The four emails about who reaches a project: an invitation,
// a request to the owner, and the owner's answer either way. Each is sent once, at the
// moment it happens, and none of them is held back by a digest window.

/** A role as an email names it, in the reader's language. */
function roleLabel(i18n: I18n, role: MemberRole): string {
  switch (role) {
    case "edit":
      return i18n._(msg`Can edit`);
    case "comment":
      return i18n._(msg`Can comment`);
    case "view":
      return i18n._(msg`Can view`);
  }
}

interface Common {
  productName: string;
  projectName: string;
  i18n: I18n;
}

interface Action {
  url: string;
  text: string;
}

/** Shell one email: heading, lines, its actions and an optional footnote. */
function renderEmail(
  { productName, i18n }: Common,
  subject: string,
  heading: string,
  lines: string[],
  actions: Action[],
  note: string | null,
): EmailContent {
  const body = [
    ...lines.map((line) => paragraph(line)),
    ...actions.map((action) => actionLink(action.url, action.text)),
    ...(note === null ? [] : [footnote(note)]),
  ].join("");
  return {
    subject,
    html: emailShell({ locale: i18n.locale, productName, heading, bodyHtml: body }),
    text: plainText([
      heading,
      "",
      ...lines.flatMap((line) => [line, ""]),
      // Each address under its words, so a plain-text reader knows which one does what.
      ...actions.flatMap((action) => (actions.length === 1 ? [action.url] : [`${action.text}: ${action.url}`])),
      ...(note === null ? [] : ["", note]),
    ]),
  };
}

interface InviteInput extends Common {
  // The owner, by name or, failing that, by email.
  invitedBy: string;
  role: MemberRole;
  // The project address — what an invitation leads to.
  url: string;
  // Whether an account already uses the email: the email then says the role is in
  // force, rather than asking the person to sign in first.
  hasAccount: boolean;
}

/** An invitation to a project, to an account or to an email with none. */
export function renderInvite(input: InviteInput): EmailContent {
  const { i18n, invitedBy, projectName, productName, url } = input;
  const role = roleLabel(i18n, input.role);
  const subject = i18n._(msg`${invitedBy} invited you to ${projectName}`);
  const heading = i18n._(msg`You are invited to ${projectName}`);
  const lines = [
    i18n._(msg`${invitedBy} invited you to ${projectName} on ${productName}. Your role: ${role}.`),
    input.hasAccount
      ? i18n._(msg`The project is already in your ${productName} panel.`)
      : i18n._(msg`Sign in to ${productName} with this email to open it — the role starts the first time you do.`),
  ];
  return renderEmail(input, subject, heading, lines, [{ url, text: i18n._(msg`Open the project`) }], null);
}

interface RequestInput extends Common {
  // Who asks, by email: the owner decides on a person they recognise.
  requester: string;
  // What the requester holds now, when they are a member or opened the project by
  // link; null for a stranger.
  currentRole: MemberRole | null;
  requestedRole: MemberRole;
  // The request in the panel's access block: picked out to grant, or on the decline
  // question — the decision is taken there, not in one click from the email.
  grantUrl: string;
  declineUrl: string;
}

/** A signed-in person asks the owner for access or for a higher role. */
export function renderAccessRequest(input: RequestInput): EmailContent {
  const { i18n, requester, projectName } = input;
  const requested = roleLabel(i18n, input.requestedRole);
  const subject = i18n._(msg`${requester} asks for access to ${projectName}`);
  const heading = i18n._(msg`Access request`);
  const lines = [
    input.currentRole === null
      ? i18n._(msg`${requester} asks for access to ${projectName}: ${requested}.`)
      : i18n._(
          msg`${requester} asks for a different role in ${projectName}: now ${roleLabel(i18n, input.currentRole)}, asks for ${requested}.`,
        ),
    i18n._(msg`Grant access with a role of your choice, or decline, in the project's access settings.`),
  ];
  return renderEmail(
    input,
    subject,
    heading,
    lines,
    [
      { url: input.grantUrl, text: i18n._(msg`Grant access`) },
      { url: input.declineUrl, text: i18n._(msg`Decline`) },
    ],
    null,
  );
}

interface AnswerInput extends Common {
  role: MemberRole;
  url: string;
}

/** The owner granted a request. */
export function renderRequestGranted(input: AnswerInput): EmailContent {
  const { i18n, projectName } = input;
  const role = roleLabel(i18n, input.role);
  return renderEmail(
    input,
    i18n._(msg`You have access to ${projectName}`),
    i18n._(msg`Access granted`),
    [i18n._(msg`The owner of ${projectName} granted your request. Your role: ${role}.`)],
    [{ url: input.url, text: i18n._(msg`Open the project`) }],
    null,
  );
}

/** The owner declined a request; the next request is possible again. */
export function renderRequestDeclined(input: Common): EmailContent {
  const { i18n, projectName } = input;
  return renderEmail(
    input,
    i18n._(msg`Your request for ${projectName} was declined`),
    i18n._(msg`Request declined`),
    [i18n._(msg`The owner of ${projectName} declined your access request.`)],
    [],
    i18n._(msg`You can ask again from the project's address.`),
  );
}
