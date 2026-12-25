// Every word the review widget shows. The widget is plain script served
// onto a published page, so it cannot use the panel's translation components — the
// strings are resolved here, on the server, and handed over with the rest of its
// state, in the language the viewer gets: their account's, or their browser's when
// they are reading the version without one.
//
// They still live in the panel's catalogs: one place to translate, one extraction.

import { defineMessage, msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";

import { PASSWORD_MIN_LENGTH } from "@/lib/publish/projects-access";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { mailEnabled } from "@/lib/config";
import type { Locale } from "@/lib/locale/locales";

import { STYLE_LABELS, STYLE_NAMES, STYLE_PRESETS } from "./change";

const UI: Record<string, MessageDescriptor> = {
  pick: msg`Click anything on the page to leave a remark`,
  placeholder: msg`What should change?`,
  replyPlaceholder: msg`Reply…`,
  send: msg`Send`,
  cancel: msg`Cancel`,
  // The button that folds the menu. Folding takes nothing back — the
  // remarks stay on their elements — so the word is a finish, not an undo.
  done: msg`Done`,
  save: msg`Save`,
  edit: msg`Edit`,
  remove: msg`Delete`,
  edited: msg`edited`,
  resolve: msg`Resolve`,
  reopen: msg`Reopen`,
  confirmMessage: msg`Delete this message?`,
  confirmThread: msg`Delete this remark? The whole thread and its pin go with it.`,
  close: msg`Close`,
  // Asked in the window itself before a close would take unsent text with it. Two
  // questions, because a reviewer who started an edit inside a thread has to know WHICH of
  // the two texts is about to go.
  discardRemark: msg`Discard this remark?`,
  discardEdit: msg`Discard this edit?`,
  keep: msg`Keep`,
  discard: msg`Discard`,
  missing: msg`This element is no longer on the page.`,
  // Beside a remark left by someone who opened the version by link: the
  // reader has to be able to tell them from a colleague at a glance.
  guest: msg`guest`,
  you: msg`you`,
  // Beside a message an agent wrote for the person its connection acts for, and the
  // tool name it stands in for when the connection gave none.
  agent: msg`agent`,
  agentFallback: msg`Agent`,
  // The empty box of a role that may call agents says how.
  placeholderMention: msg`What should change? @ to call an agent`,
  replyPlaceholderMention: msg`Reply… @ to call an agent`,
  // The "@" list: its heading, the mark of the built-in agent, and the keys.
  agents: msg`Agents`,
  builtInAgent: msg`built-in`,
  mentionMove: defineMessage({ message: "select", context: "mention list key hint" }),
  mentionPick: defineMessage({ message: "insert", context: "mention list key hint" }),
  mentionClose: defineMessage({ message: "close", context: "mention list key hint" }),
  // The action under an agent's answer, before the version number.
  openAction: defineMessage({ message: "Open", context: "review agent answer action" }),
  // How a thread with no place on this version is marked in the thread list.
  unplacedMark: msg`unplaced`,
  notOnVersion: msg`Element not on this version`,
  // Before the count of replies in the thread hint beside a pin: a label
  // and a number, so no language needs a plural form of it.
  replies: msg`Replies`,
  // What a past version shows in the menu, and its one action.
  pastNotice: msg`This is a past version. Remarks go on the newer one.`,
  pastAction: msg`Go to the newer version`,
  // The tabs of the new-remark window and what sits on them.
  tabRemark: msg`Remark`,
  tabText: msg`Text`,
  tabStyle: msg`Style`,
  // Its own context: the app's other "Restore" brings a deleted thing back.
  restoreText: defineMessage({ message: "Restore", context: "review text tab" }),
  resetValue: msg`Reset`,
  ownValue: msg`Own value`,
  // The tooltip of the swatch beside a colour code on the Style tab.
  pickColor: msg`Pick a color`,
  // How a sent change reads in the thread, and the start of the line that stands in for
  // a remark with no words of its own.
  newText: msg`New text`,
  newStyle: msg`New style`,
  // The Birta menu: its name for screen readers, its parts, the
  // access label on its access button, and the thread list's tabs.
  menuName: msg`Review menu`,
  menuTools: msg`Tools`,
  menuComment: msg`Comment`,
  menuThreads: msg`Threads`,
  // Offered to a reader with no project of their own, a guest included: the page they came to
  // see is someone else's, and this is where theirs would start.
  menuMakeOwn: msg`Make your own page`,
  accessPrivate: msg`Private`,
  // Their own context: the same English words mean other things elsewhere in the app.
  accessLink: defineMessage({ message: "Link", context: "review menu access label" }),
  accessPassword: defineMessage({ message: "Password", context: "review menu access label" }),
  tabOpen: defineMessage({ message: "Open", context: "review thread tab" }),
  tabResolved: defineMessage({ message: "Resolved", context: "review thread tab" }),
  noThreads: msg`No threads here yet.`,
  // The access window and the request window. The words the panel's access
  // block also shows are the same source text, so they translate once.
  accessTitle: msg`Project access`,
  cantComment: msg`You can't comment`,
  yourRole: msg`Your role`,
  yourLinkRole: msg`Your role by link`,
  requestHintGuest: msg`First the button offers to sign in, then brings you back to this window. The owner will choose the role.`,
  requestHintLink: msg`The request is personal: the owner adds you to the people and chooses the role. The role by link stays the same for everyone else.`,
  roleEdit: msg`Can edit`,
  roleComment: msg`Can comment`,
  roleView: msg`Can view`,
  roleOwner: msg`owner`,
  whoOpens: msg`Who opens the site`,
  role: msg`Role`,
  roleEditHint: msg`Edits, publishes, reads leads`,
  roleCommentHint: msg`Leaves and answers remarks`,
  roleViewHint: msg`Only opens the site and versions`,
  noteInvited: msg`Only people on the list open the site, after signing in.`,
  notePassword: msg`Opened by link and password. People on the list need no password.`,
  noteLink: msg`Anyone with the link opens the site without signing in.`,
  managedByOwner: msg`Access is managed by the project's owner.`,
  invitedOnly: msg`Invited only`,
  anyoneWithLink: msg`Anyone with the link`,
  linkRole: msg`Role by link`,
  passwordToggle: defineMessage({ message: "Password", context: "review menu access label" }),
  passwordPlaceholder: msg`New password`,
  changePassword: msg`Change the password`,
  indexing: msg`Search engine indexing`,
  indexingInvited: msg`Not available while only invited people can open the site.`,
  indexingPassword: msg`Not available with a password.`,
  indexingOn: msg`The site can show up in search.`,
  emailPlaceholder: msg`name@example.com`,
  invite: msg`Invite`,
  inviteRole: msg`Role for the invitation`,
  inviteSent: msg`invite sent`,
  inviteSentNoMail: msg`invited`,
  removePerson: msg`Remove access`,
  confirmRemove: msg`Remove this person's access?`,
  asksForAccess: msg`asks for access`,
  roleToGrant: msg`Role to grant`,
  grant: msg`Grant`,
  decline: msg`Decline`,
  copyLink: msg`Copy link`,
  copied: msg`Link copied`,
  copyPassword: msg`Copy the password`,
  passwordCopied: msg`Password copied`,
  requestAccessProject: msg`Request access to the project`,
  ownerChooses: msg`The owner will choose your role.`,
  requestSent: msg`Request sent. The owner got an email, and you'll get the answer by email.`,
  // A stack without mail promises no emails.
  requestSentNoMail: msg`Request sent.`,
  signInToRequest: msg`Sign in to request access.`,
  signIn: msg`Sign in`,
};

// The property names and list values of the Style tab, under keys the widget can build
// from the fixed names it sends: style:<name> and preset:<name>:<value>.
const STYLE_UI: Record<string, MessageDescriptor> = Object.fromEntries([
  ...STYLE_NAMES.map((name) => ["style:" + name, STYLE_LABELS[name]] as const),
  ...Object.entries(STYLE_PRESETS).flatMap(([name, presets]) =>
    (presets ?? []).map((preset) => ["preset:" + name + ":" + preset.value, preset.label] as const),
  ),
]);

// Said to a guest about themselves, so it takes their nickname and lives apart from
// the fixed half above.
function guestMessages(name: string): Record<string, MessageDescriptor> {
  return { asGuest: msg`You are here as ${name}` };
}

// Refusals arrive from the server as a code; the wording is chosen here so the
// owner reads their own language rather than the API's.
function errorMessages(maxLength: number): Record<string, MessageDescriptor> {
  return {
    generic: msg`Something went wrong. Please try again.`,
    empty: msg`Write the remark first.`,
    too_long: msg`A remark is at most ${maxLength} characters. Shorten it and send again.`,
    version_full: msg`This project has no room for more messages. Delete the ones you no longer need.`,
    // The version stopped being actual while its page was open.
    version_closed: msg`This version no longer takes remarks. Reload the page.`,
    forbidden: msg`Only the author can change this message.`,
    bad_origin: msg`That did not come from this page. Reload it and try again.`,
    unknown_thread: msg`That thread is gone. Reload the page.`,
    unknown_message: msg`That message is gone. Reload the page.`,
    bad_request: msg`Something went wrong. Please try again.`,
    unauthorized: msg`Your access to this version has expired. Reload the page.`,
    role_changed: msg`Your role in this project changed. Reload the page.`,
    too_many: msg`That is a lot of remarks at once. Wait a moment and send it again.`,
    guests_full: msg`This version has taken on as many reviewers as it can hold. Ask whoever sent you the link.`,
    // The two refusals an element change has of its own; the second
    // never leaves the page — the widget says it before anything is sent.
    text_too_long: msg`The new text is too long. Shorten it and send again.`,
    bad_style: msg`Fix the marked values on the Style tab.`,
    // Refusals of the access window; the panel's access block says the
    // same ones in the same words.
    no_email: msg`Enter an email.`,
    too_many_attempts: msg`Too many attempts. Please try again in a moment.`,
    invalid_role: msg`Choose a role.`,
    own_project: msg`This is your project.`,
    already_granted: msg`That person already has access. Change their role in the list.`,
    already_invited: msg`That email is already invited. Change its role in the list.`,
    no_access: msg`That person no longer has access. Reload the page.`,
    invalid: msg`Something went wrong. Please try again.`,
    too_short: msg`The password needs at least ${PASSWORD_MIN_LENGTH} characters.`,
    no_request: msg`That request is already decided. Reload the page.`,
    sign_in: msg`Sign in to request access.`,
    owner: msg`This is your project.`,
    access_lost: msg`You no longer have access to this project. Reload the page.`,
  };
}

export interface ReviewStrings {
  locale: string;
  ui: Record<string, string>;
  errors: Record<string, string>;
}

/** Resolve one descriptor map against the active catalog. */
function translate(
  i18n: ReturnType<typeof getI18nInstance>,
  source: Record<string, MessageDescriptor>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(source).map(([key, descriptor]) => [key, i18n._(descriptor)]),
  );
}

// The fixed half, resolved once per language. These words never take an argument, so
// rebuilding them on every widget load is work with no input — and two viewers of the
// same version may now want different languages, so one slot would thrash between
// them. The instance is held alongside: getI18nInstance is memoized per REQUEST, so
// asking it again on the next widget load would set up the catalog afresh.
const fixedByLocale = new Map<
  Locale,
  { i18n: ReturnType<typeof getI18nInstance>; ui: Record<string, string>; noMailUi: Record<string, string> }
>();

/**
 * The widget's whole vocabulary in the viewer's language, plus the language itself
 * for dates. The length limit is woven into its refusal here rather than shipped as a
 * number the widget would have to assemble a sentence from.
 */
export function reviewStrings(
  maxLength: number,
  locale: Locale,
  // The nickname a guest signs with, when the viewer is one: the one line
  // that tells them what their remarks will be signed as.
  guestName?: string,
): ReviewStrings {
  let fixed = fixedByLocale.get(locale);
  if (!fixed) {
    const i18n = getI18nInstance(locale);
    const ui = { ...translate(i18n, UI), ...translate(i18n, STYLE_UI) };
    // A stack without mail promises no emails; cached like the rest.
    fixed = { i18n, ui, noMailUi: { ...ui, requestSent: ui.requestSentNoMail ?? "", inviteSent: ui.inviteSentNoMail ?? "" } };
    fixedByLocale.set(locale, fixed);
  }
  const base = mailEnabled() ? fixed.ui : fixed.noMailUi;
  const ui =
    guestName === undefined ? base : { ...base, ...translate(fixed.i18n, guestMessages(guestName)) };
  return {
    locale,
    ui,
    errors: translate(fixed.i18n, errorMessages(maxLength)),
  };
}
