// Where a message sends the reader. Absolute addresses, because a link in
// an inbox has no page to be relative to.
//
// Built from the same values the panel builds its own links from, so a notification
// can only ever point at an address this installation actually answers on.

import { getPublicBaseUrl } from "@/lib/config";
import { panelPath } from "@/lib/panel/path";
import { findActiveProjectBySlug, findDraft, type Project } from "@/lib/projects/repo";
import { projectRoot, versionRoot } from "@/lib/site/addresses";
import { THREAD_HASH } from "@/lib/review/asset";

/** The project in the panel — where the access mail lands the new member. */
export function projectUrl(slug: string): string {
  return `${getPublicBaseUrl()}${panelPath(`/projects/${encodeURIComponent(slug)}`)}`;
}

/** One lead's card in the panel — where the leads digest sends the reader. */
export function leadUrl(slug: string, leadId: string): string {
  return `${projectUrl(slug)}/leads/${encodeURIComponent(leadId)}`;
}

/** The project's address on the base domain: where invitations lead. */
export function projectAddressUrl(slug: string): string {
  return `${projectRoot(slug)}/`;
}

/**
 * One request in the access block on the project's Settings tab, where it is decided: the
 * row is picked out, and with `decline` it opens on the question.
 */
export function accessRequestUrl(slug: string, requestId: string, decline: boolean): string {
  const query = new URLSearchParams({ request: requestId });
  if (decline) query.set("decline", "1");
  return `${projectUrl(slug)}/settings?${query.toString()}#access`;
}

/**
 * Where the product sends someone to look at the site and leave remarks: the project
 * address once something is published, the draft's address while nothing is, and nothing
 * at all when there is neither.
 */
export async function projectReviewTarget(target: Project): Promise<string | null> {
  if (target.activePublicationId !== null) return projectAddressUrl(target.slug);
  const draft = await findDraft(target.id);
  if (draft === null || draft.token === null) return null;
  return `${versionRoot(draft.token)}/`;
}

/**
 * The same, read afresh by address, so a page published a moment ago already counts.
 * Nothing to review yet falls back to the project's address.
 */
export async function projectReviewTargetBySlug(slug: string): Promise<string> {
  const row = await findActiveProjectBySlug(slug);
  return (row === null ? null : await projectReviewTarget(row)) ?? projectAddressUrl(slug);
}

/**
 * One thread on the page it was left on, opened: the review target, the
 * thread's page and the hash the widget opens a thread by. Null when the project has
 * nothing to look at.
 */
export async function threadUrl(target: Project, page: string, number: number): Promise<string | null> {
  const base = await projectReviewTarget(target);
  if (base === null) return null;
  try {
    const url = new URL(page === "" ? "/" : page, base);
    // The page is stored as the browser saw it; it must not carry the link elsewhere.
    if (url.origin !== new URL(base).origin) return null;
    url.hash = `${THREAD_HASH}${number}`;
    return url.toString();
  } catch (_error: unknown) {
    return null;
  }
}
