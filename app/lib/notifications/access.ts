// The emails about who reaches a project: an invitation, a
// request to the owner, and the owner's answer. None of them is held back by a window,
// and none of them can fail the action it is about — that action is done either way.
//
// Invitations are fired from the single place a grant happens (lib/projects/invites.ts),
// not from the surfaces that call it, so no surface can end up silently telling nobody.
//
// Nothing is sent when access is TAKEN AWAY: an owner revoking it and a member
// leaving are both silent, and from that moment the person is simply not in the
// recipients of anything about this project.

import type { MemberRole } from "@/lib/publish/projects-access";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { getCompanyConfig } from "@/lib/config";
import {
  renderAccessRequest,
  renderInvite,
  renderRequestDeclined,
  renderRequestGranted,
} from "@/lib/email/project-access";
import type { EmailContent } from "@/lib/email/types";
import { DEADLINE, within } from "@/lib/deadline";
import { errorMessage, logQuietly } from "@/lib/logger";
import { accountSignature } from "@/lib/projects/authors";
import type { Project } from "@/lib/projects/repo";

import { makeDeliverer } from "./deliver";
import { accessRequestUrl, projectAddressUrl } from "./links";
import { accountRecipient, type Recipient } from "./recipients";

/** Hand one email to one person; the outcome is already in the log. */
async function deliver(
  to: Recipient,
  content: EmailContent,
  context: Record<string, string>,
): Promise<void> {
  await makeDeliverer()(to, content, context);
}

/**
 * Who invited a person, as the email signs it: the name with the real address beside
 * it. A display name is whatever the account typed, so on its own it can pose as anyone
 * ("Support team", a colleague's name); the address is the one thing the recipient can
 * check.
 */
export function inviterSignature(name: string | null, email: string): string {
  const signature = accountSignature(name, email);
  return signature === email ? email : `${signature} (${email})`;
}

/** The owner of the project and their invitation signature, or null when they are gone. */
async function ownerSignature(target: Project): Promise<{ owner: Recipient; signature: string } | null> {
  const owner = await accountRecipient(target.userId);
  if (owner === null) return null;
  return { owner, signature: inviterSignature(owner.name, owner.email) };
}

/**
 * The invitation email, to an account or to an email with none. An
 * email with no account has no language of its own, so it reads in the owner's.
 */
export async function sendInvite(
  target: Project,
  invitee: { email: string; role: MemberRole; userId: string | null },
): Promise<void> {
  const signed = await ownerSignature(target);
  // A project whose owner has gone sends nothing rather than an unsigned message.
  if (signed === null) return;
  const account = invitee.userId === null ? null : await accountRecipient(invitee.userId);
  const to: Recipient = account ?? {
    userId: "",
    email: invitee.email,
    name: "",
    locale: signed.owner.locale,
  };
  await deliver(
    to,
    renderInvite({
      productName: getCompanyConfig().COMPANY_PRODUCT_NAME,
      projectName: target.name,
      invitedBy: signed.signature,
      role: invitee.role,
      url: projectAddressUrl(target.slug),
      hasAccount: account !== null,
      i18n: getI18nInstance(to.locale),
    }),
    { kind: "invite", project: target.slug },
  );
}

/** The request email to the owner. */
export async function sendAccessRequest(
  target: Project,
  requestId: string,
  requesterId: string,
  currentRole: MemberRole | null,
  requestedRole: MemberRole,
): Promise<void> {
  const [owner, requester] = await Promise.all([
    accountRecipient(target.userId),
    accountRecipient(requesterId),
  ]);
  if (owner === null || requester === null) return;
  await deliver(
    owner,
    renderAccessRequest({
      productName: getCompanyConfig().COMPANY_PRODUCT_NAME,
      projectName: target.name,
      requester: requester.email,
      currentRole,
      requestedRole,
      grantUrl: accessRequestUrl(target.slug, requestId, false),
      declineUrl: accessRequestUrl(target.slug, requestId, true),
      i18n: getI18nInstance(owner.locale),
    }),
    { kind: "access_request", project: target.slug },
  );
}

/** The owner's answer to a request: granted with a role, or declined. */
export async function sendRequestAnswer(
  target: Project,
  requesterId: string,
  role: MemberRole | null,
): Promise<void> {
  const requester = await accountRecipient(requesterId);
  if (requester === null) return;
  const common = {
    productName: getCompanyConfig().COMPANY_PRODUCT_NAME,
    projectName: target.name,
    i18n: getI18nInstance(requester.locale),
  };
  await deliver(
    requester,
    role === null
      ? renderRequestDeclined(common)
      : renderRequestGranted({ ...common, role, url: projectAddressUrl(target.slug) }),
    { kind: "access_answer", project: target.slug },
  );
}

// The messages still owed, as one chain. Creating a project may name a hundred
// colleagues (ACCESS_CREATE_MAX), and each grant fires its own message: without this
// they would all be in flight at once, against the provider's rate budget and the
// database pool, for the one notification with no queue row to recover it from. The
// sweep serialises its sends for the same reason; this is that rule for the path that
// has no sweep.
let owed: Promise<void> = Promise.resolve();

// How long one message may hold the chain. A queue that serialises is a queue that can
// be blocked: `sendAccessGranted` reads the database and then hands the message to a
// provider, and either can stop answering — which would stop every later message on
// the whole server, every owner still seeing "granted" while no colleague is ever told.
// A link that runs out of time is dropped with a line in the log, and the chain moves on.
//
// Comfortably above what a real send costs — EMAIL_SEND_MAX_ATTEMPTS attempts of
// EMAIL_SEND_TIMEOUT_MS each, plus the pauses between them — because a deadline that
// cut a slow-but-working provider would drop messages that were about to arrive.
const LINK_DEADLINE_MS = 120_000;

// And how many may be owed at once. A link is bounded, the queue was not: a creation
// naming a hundred colleagues could put every other project's grant mail on this
// machine behind two hours of its own. Past this the message is dropped with a line in
// the log rather than promised and delivered an hour late — the grant itself is done
// either way, and the person can be told again by granting it again.
// Counted per owner of the project: one person's long list must not drop everyone else's mail.
const MAX_OWED = 20;
const owedBy = new Map<string, number>();

/**
 * Send an email without making the action wait. Handing access over is the owner's action
 * and answers them; a provider taking three seconds to accept the message must not
 * become three seconds of a spinner — the same trade the product events make
 * (lib/product-events/capture.ts).
 *
 * One at a time, in the order the grants happened. A link that fails or runs out of
 * time is logged and the chain carries on: one unreachable colleague must not cost the
 * other ninety-nine.
 */
function enqueue(target: Project, send: () => Promise<void>): void {
  const owner = target.userId;
  const owedCount = owedBy.get(owner) ?? 0;
  if (owedCount >= MAX_OWED) {
    logQuietly("warn", "notifications.access_dropped", { project: target.slug, owed: owedCount });
    return;
  }
  owedBy.set(owner, owedCount + 1);
  owed = owed
    .then(async () => {
      const outcome = await within(send(), LINK_DEADLINE_MS);
      if (outcome === DEADLINE) {
        logQuietly("warn", "notifications.access_timed_out", { project: target.slug });
      }
    })
    // Rejection is handled here rather than in a `finally` that has to remember to
    // release: the chain cannot fail to advance if advancing is what a catch does.
    .catch((error: unknown) => {
      logQuietly("warn", "notifications.access_failed", {
        project: target.slug,
        error: errorMessage(error),
      });
    })
    .finally(() => {
      const left = (owedBy.get(owner) ?? 1) - 1;
      if (left > 0) owedBy.set(owner, left);
      else owedBy.delete(owner);
    });
}

/** Invite one person, without making the grant wait. */
export function notifyInvited(
  target: Project,
  invitee: { email: string; role: MemberRole; userId: string | null },
): void {
  enqueue(target, () => sendInvite(target, invitee));
}

/** Tell the owner someone asks for access, without making the request wait. */
export function notifyAccessRequest(
  target: Project,
  requestId: string,
  requesterId: string,
  currentRole: MemberRole | null,
  requestedRole: MemberRole,
): void {
  enqueue(target, () => sendAccessRequest(target, requestId, requesterId, currentRole, requestedRole));
}

/** Tell the requester the owner's answer; null role is a decline. */
export function notifyRequestAnswer(target: Project, requesterId: string, role: MemberRole | null): void {
  enqueue(target, () => sendRequestAnswer(target, requesterId, role));
}

// What a test will wait for the chain, which is nothing like what production allows a
// link. A test hook has seconds, not minutes: waiting out LINK_DEADLINE_MS would blow
// the hook's own timeout, and a hook that times out leaves the test database unclosed —
// which is how one stuck link turns into a whole suite failing to start a database at
// all, several files later.
const SETTLE_DEADLINE_MS = 2_000;

/**
 * Wait for everything owed so far — for a test, which is the only caller that has any
 * business knowing this chain exists. Without it a test closes its database while a
 * detached send is still reading from it, and the reads land in whichever database the
 * NEXT suite installs.
 *
 * The chain is reset before the wait, not after: a link that outlasts the wait is
 * abandoned rather than left in front of the next caller, so one test file can never
 * be held up by another's leftovers.
 */
export async function accessMailSettled(): Promise<void> {
  const pending = owed;
  owed = Promise.resolve();
  owedBy.clear();
  await within(pending, SETTLE_DEADLINE_MS);
}
