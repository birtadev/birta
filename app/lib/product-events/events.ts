/**
 * One function per product event. Each owns its name and its set of
 * labels, so the two surfaces that can perform the same action — the panel and an
 * agent — cannot drift apart in what they report: they call the same function and
 * differ only in the surface they pass.
 *
 * Nothing here is awaited by its caller and nothing here throws: the sink swallows
 * every failure, so an owner's action never depends on analytics.
 */

import type { SocialProvider } from "@/lib/auth-providers";

import { captureProductEvent, type EventActor } from "./capture";
import type { EventSurface } from "./names";

/**
 * Which way into the account was taken. A label rather than a name of
 * its own, so counting registrations or sign-ins never has to know how many ways there
 * are: `account_signed_up` stays the single source of registrations, and the method is
 * a column on it.
 */
export type SignInMethod = "email_otp" | SocialProvider | "password";

/** Sign-in happens in the browser, so these two are panel actions by definition. */
const PANEL: EventSurface = "panel";

/**
 * The actor for a call only an agent connection can make: every MCP tool. Declared
 * once so no surface can label its own actions differently.
 */
export function agentActor(userId: string): EventActor {
  return { userId, surface: "agent" };
}

/**
 * The first confirmed code of a new account — the registration, counted once.
 *
 * These two are the only events that carry the owner's address, and they carry it
 * onto the person rather than onto themselves. They are also the only two that have
 * it in hand without a query: the code that was just confirmed was sent to it. Every
 * other event names the account by its identity alone.
 */
export function captureAccountSignedUp(
  userId: string,
  email: string,
  method: SignInMethod,
): void {
  captureProductEvent({
    name: "account_signed_up",
    userId,
    surface: PANEL,
    properties: { method },
    person: { email },
  });
}

/**
 * Every confirmed code after the first one for that account. It writes the address
 * again, which is how an account that registered before this existed — or whose
 * address changed — gets one without a backfill.
 *
 * The address is nullable here alone: a registration reads it off the account row
 * that was just inserted, while a sign-in reads it off the request body — and a
 * sign-in through Google has no body to read it from at all. Losing the event over a
 * missing label is the wrong trade, so the event goes either way.
 */
export function captureAccountSignedIn(
  userId: string,
  email: string | null,
  method: SignInMethod,
): void {
  captureProductEvent({
    name: "account_signed_in",
    userId,
    surface: PANEL,
    properties: { method },
    person: email ? { email } : undefined,
  });
}

/** The owner confirmed an agent's request for access to their account. */
export function captureAgentConnected(
  userId: string,
  opts: { firstConnection: boolean },
): void {
  captureProductEvent({
    name: "agent_connected",
    userId,
    surface: PANEL,
    properties: { connect_kind: "online", first_connection: opts.firstConnection },
  });
}

/**
 * A project was created; the count says how many the owner holds after it. `kept` marks
 * the one that started from content which existed before the project.
 */
export function captureProjectCreated(
  actor: EventActor,
  opts: { projectCount: number; kept?: boolean },
): void {
  captureProductEvent({
    name: "project_created",
    userId: actor.userId,
    surface: actor.surface,
    properties: { project_count: opts.projectCount, kept: opts.kept === true },
  });
}

/** The project's label changed; its address and published site did not. */
export function captureProjectRenamed(actor: EventActor): void {
  captureProductEvent({ name: "project_renamed", userId: actor.userId, surface: actor.surface });
}

/** The owner confirmed deleting a project. Deleting is a panel-only capability. */
export function captureProjectDeleted(userId: string, opts: { wasPublished: boolean }): void {
  captureProductEvent({
    name: "project_deleted",
    userId,
    surface: PANEL,
    properties: { was_published: opts.wasPublished },
  });
}

/** A draft version was created — the start of an editing session. */
export function captureDraftCreated(actor: EventActor): void {
  captureProductEvent({ name: "draft_created", userId: actor.userId, surface: actor.surface });
}

/** A draft was deleted without ever reaching publication. */
export function captureDraftDiscarded(actor: EventActor): void {
  captureProductEvent({ name: "draft_discarded", userId: actor.userId, surface: actor.surface });
}

/** Where the published version came from: an edited draft, or a built package. */
export type PublishSource = "draft" | "package";

/** A version became the live site at the project's address. */
export function captureVersionPublished(
  actor: EventActor,
  opts: { source: PublishSource; firstPublish: boolean },
): void {
  captureProductEvent({
    name: "version_published",
    userId: actor.userId,
    surface: actor.surface,
    properties: { source: opts.source, first_publish: opts.firstPublish },
  });
}

/**
 * Why a publish attempt did not go live. A closed set: a new failure mode has to
 * be named here, so it cannot arrive as an unlabelled one.
 */
export type PublishFailureReason =
  | "rejected"
  | "empty_upload"
  | "invalid_archive"
  | "invalid_site_root"
  | "record_failed"
  | "storage_failed"
  | "activate_failed"
  // The package did not fit the space one project version may take.
  | "over_version_space";

/** A publish was refused by validation or could not be completed. */
export function capturePublishFailed(
  actor: EventActor,
  opts: { reason: PublishFailureReason },
): void {
  captureProductEvent({
    name: "publish_failed",
    userId: actor.userId,
    surface: actor.surface,
    properties: { reason: opts.reason },
  });
}

/** The address was pointed back at another version from the history. */
export function captureVersionRolledBack(actor: EventActor): void {
  captureProductEvent({
    name: "version_rolled_back",
    userId: actor.userId,
    surface: actor.surface,
  });
}

/** A version's sources were downloaded as one archive. */
export function captureVersionSourceDownloaded(actor: EventActor): void {
  captureProductEvent({
    name: "version_source_downloaded",
    userId: actor.userId,
    surface: actor.surface,
  });
}

/**
 * A domain was connected and is waiting for its check. Carries the surface it was
 * asked from, like every other action reachable from both (the domain is on
 * the agent connections): a funnel that labelled all of them "panel" would say nobody
 * ever connects a domain from an agent.
 */
export function captureDomainAdded(actor: EventActor): void {
  captureProductEvent({ name: "domain_added", userId: actor.userId, surface: actor.surface });
}

/** Why a domain check did not activate the domain. */
export type DomainCheckFailure = "not_pointing" | "taken";

/** The check found no route here, or the domain is already active elsewhere. */
export function captureDomainCheckFailed(
  actor: EventActor,
  reason: DomainCheckFailure,
): void {
  captureProductEvent({
    name: "domain_check_failed",
    userId: actor.userId,
    surface: actor.surface,
    properties: { reason },
  });
}

/**
 * The domain passed its check; the site now opens on it. Carries no "how many checks
 * it took": that number is the count of `domain_check_failed` between this event and
 * `domain_added`, so a column in the database to hold it would only be a second copy
 * of what the funnel already knows.
 */
export function captureDomainActivated(actor: EventActor): void {
  captureProductEvent({ name: "domain_activated", userId: actor.userId, surface: actor.surface });
}

/** The owner disconnected the domain, freeing it for reuse. */
export function captureDomainRemoved(actor: EventActor, opts: { wasActive: boolean }): void {
  captureProductEvent({
    name: "domain_removed",
    userId: actor.userId,
    surface: actor.surface,
    properties: { was_active: opts.wasActive },
  });
}

/** A lead form was declared for the project. */
export function captureFormCreated(actor: EventActor): void {
  captureProductEvent({ name: "form_created", userId: actor.userId, surface: actor.surface });
}

/** A lead form was deleted; leads already received through it stay in the panel. */
export function captureFormDeleted(actor: EventActor, opts: { hadLeads: boolean }): void {
  captureProductEvent({
    name: "form_deleted",
    userId: actor.userId,
    surface: actor.surface,
    properties: { had_leads: opts.hadLeads },
  });
}

/**
 * A submission from a published site was accepted. Attributed to the project's
 * owner — the visitor has no account and none is invented for them — and the
 * surface is the site, the one place with no session behind the action.
 */
export function captureLeadReceived(
  ownerId: string,
  opts: { firstLead: boolean },
): void {
  captureProductEvent({
    name: "lead_received",
    userId: ownerId,
    surface: "site",
    properties: { first_lead: opts.firstLead },
  });
}

/**
 * Which common limit was reached, as a label: projects, or a project's space.
 * Reported where an action was REFUSED; the panel showing a limit is not reported, it
 * would count views rather than intent.
 */
export type LimitKind = "projects" | "project_storage";

export function captureLimitHit(actor: EventActor, opts: { limit: LimitKind }): void {
  captureProductEvent({
    name: "limit_hit",
    userId: actor.userId,
    surface: actor.surface,
    properties: { limit: opts.limit },
  });
}

/** Who left a remark: the project's owner, a participant, or a guest. */
export type RemarkAuthorKind = "owner" | "participant" | "guest";

/**
 * A remark was left on a version. Attributed to the project's owner and
 * naming the project, so the review cycle — a publication in a project where a remark
 * came earlier — can be assembled from this and `version_published`. Always from the
 * version page: nothing else writes remarks.
 */
export function captureRemarkCreated(
  ownerId: string,
  opts: { projectId: string; author: RemarkAuthorKind },
): void {
  captureProductEvent({
    name: "remark_created",
    userId: ownerId,
    surface: "version_page",
    properties: { project_id: opts.projectId, author: opts.author },
  });
}
