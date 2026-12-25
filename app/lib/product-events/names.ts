/**
 * The event-name contract. A list rather than a bare union so a test can
 * check it against what the event functions actually
 * report — a name nothing produces, or one produced outside this list, is a bug.
 *
 * Names are stable: renaming one zeroes the accumulated history of that metric, so
 * new behaviour gets a new name instead of a rewritten old one. They are
 * lowercase latin, words joined by underscores, and every capture is typed by this list, so a typo cannot reach the
 * sink.
 *
 * `limit_hit` is one name for every common limit an owner or their agent runs into, with
 * the limit as a label — a new limit is a new label, not a new metric.
 */
export const PRODUCT_EVENT_NAMES = [
  "account_signed_up",
  "account_signed_in",
  "agent_connected",
  "project_created",
  "project_renamed",
  "project_deleted",
  "draft_created",
  "draft_discarded",
  "version_published",
  "publish_failed",
  "version_rolled_back",
  "version_source_downloaded",
  "domain_added",
  "domain_check_failed",
  "domain_activated",
  "domain_removed",
  "form_created",
  "form_deleted",
  "lead_received",
  "limit_hit",
  "remark_created",
  "agent_call",
] as const;

export type ProductEventName = (typeof PRODUCT_EVENT_NAMES)[number];

/**
 * Where the action came from. Every event carries it, which is what makes the
 * agent path and the panel path directly comparable: the same action reports one
 * name from both and differs only here.
 *
 * `version_page` is where remarks are written: a version address opened
 * for review, by the owner, a participant or a guest with no account at all — none
 * of the panel, the agent or a published site.
 */
export type EventSurface = "agent" | "panel" | "site" | "version_page";

/**
 * The surfaces an identified owner acts from. A visitor's submission from a site
 * carries no session, so nothing can resolve an acting owner from it (the lead is
 * attributed to the project's owner instead); a version page may be a guest's.
 */
export type OwnerSurface = Exclude<EventSurface, "site" | "version_page">;
