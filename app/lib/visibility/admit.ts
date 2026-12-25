// Gathers what a site host knows about a request — its cookies, the account's role,
// whether it is a page navigation — and turns lib/visibility/decide.ts's answer into
// the reader the review surface and the file server work with.

import { isLikelyBot } from "@/lib/analytics/visitor";
import { roleInProject } from "@/lib/projects/access";
import type { Project } from "@/lib/projects/repo";
import {
  issueGuestCookie,
  readGuest,
  reviewViewerClaim,
  reviewViewerId,
  spendGuestHandoff,
  type AccessScope,
} from "@/lib/review/access";
import { GUEST_HANDOFF_PARAM } from "@/lib/review/gate";
import { withinGuestMintBudget } from "@/lib/review/reader";
import type { ReviewViewer } from "@/lib/review/viewer";

import { decideAccess, type Decision } from "./decide";
import { passwordGuards, passwordRemembered } from "./password";

/** The address a request arrived on, as far as access is concerned. */
export interface SiteTarget {
  project: Project;
  kind: "project" | "version";
  scope: AccessScope;
}

export type Admission =
  | {
      kind: "in";
      // Null for a visitor with no identity: enough to read the site, never enough
      // to reach the review surface.
      viewer: ReviewViewer | null;
      // Whether the panel session behind an account cookie was already checked, so a
      // page does not ask the database the same question twice. True wherever there is
      // no panel session behind the reader at all.
      confirmed: boolean;
      // A guest identity minted or re-stamped for this request.
      setCookie: string | null;
      // This navigation spent a guest handoff: its mark is still in the address bar.
      handoffSpent: boolean;
    }
  | { kind: "identify" }
  // The password screen, with the guest identity minted for the reader past it.
  | { kind: "password"; setCookie: string | null }
  // Not for this reader. `held` says the browser carried an identity for this address,
  // so a review call learns its access went away rather than that it never had any.
  | { kind: "refuse"; held: boolean };

/**
 * Whether the browser is opening this as a page rather than pulling a sub-resource.
 * Only a page navigation may be bounced through the panel to be identified: doing it
 * for an image would replace the picture with a redirect nobody follows.
 */
export function isNavigation(req: Request): boolean {
  if (req.method !== "GET") return false;
  const mode = req.headers.get("sec-fetch-mode");
  if (mode !== null) return mode === "navigate";
  return (req.headers.get("accept") ?? "").includes("text/html");
}

/** The guest identity a decision asks for, as a viewer and the cookie to set. */
async function guestOf(
  req: Request,
  target: SiteTarget,
  decision: Extract<Decision, { kind: "guest" }>,
  carried: string | null,
): Promise<{ guestId: string | null; setCookie: string | null }> {
  if (decision.cookie === "keep") return { guestId: carried, setCookie: null };
  if (decision.cookie === "refresh" && carried !== null) {
    const kept = issueGuestCookie(target.scope, carried);
    return { guestId: kept.guestId, setCookie: kept.cookie };
  }
  // Budgeted, because the row behind a nickname is written by an unauthenticated
  // request — and refusing costs the reader only the name, not the page.
  if (!(await withinGuestMintBudget(req, target.project.id))) return { guestId: null, setCookie: null };
  const minted = issueGuestCookie(target.scope);
  return { guestId: minted.guestId, setCookie: minted.cookie };
}

/**
 * Decide this request at this address. `review` marks a call of the review
 * surface: it is confirmed against the panel session like a page, because it writes.
 */
export async function admit(req: Request, target: SiteTarget, review: boolean): Promise<Admission> {
  const navigation = !review && isNavigation(req);
  // Confirmed against the panel session for the review surface and for page
  // navigations; an asset is only ever fetched for a page that was, so it rides on the
  // cookie's signature alone (lib/review/access.ts reviewViewerClaim).
  const confirm = review || navigation;
  const accountId = confirm
    ? await reviewViewerId(req, target.scope)
    : reviewViewerClaim(req, target.scope);
  const role = accountId === null ? null : await roleInProject(accountId, target.project);
  const guest = target.kind === "project" ? readGuest(req, target.scope) : null;
  // Spent only on a page navigation: a handoff exists to end one trip through the
  // panel, and burning it anywhere else would send the reader round again.
  const handoff =
    navigation &&
    target.kind === "project" &&
    spendGuestHandoff(new URL(req.url).searchParams.get(GUEST_HANDOFF_PARAM), target.scope);

  const decision = decideAccess({
    target: target.kind,
    generalAccess: target.project.generalAccess === "link" ? "link" : "invited",
    linkRole: target.project.linkRole === "comment" ? "comment" : "view",
    passwordOn: passwordGuards(target.project),
    account: accountId === null ? null : { role },
    guest: guest === null ? null : { fresh: guest.fresh },
    passwordOk: passwordRemembered(req, target.project),
    navigation,
    handoff,
    bot: isLikelyBot(req.headers.get("user-agent") ?? ""),
  });

  const carried = guest?.guestId ?? null;
  switch (decision.kind) {
    case "identify":
      return { kind: "identify" };
    case "refuse":
      return { kind: "refuse", held: accountId !== null || carried !== null };
    case "password": {
      const after = decision.then.kind === "guest" ? await guestOf(req, target, decision.then, carried) : null;
      return { kind: "password", setCookie: after?.setCookie ?? null };
    }
    case "member":
    case "account": {
      // Both arms come only from an account the host holds; the guard says so to the types.
      if (accountId === null) return { kind: "refuse", held: false };
      const viewer: ReviewViewer =
        decision.kind === "member"
          ? { kind: "member", userId: accountId, role: decision.role }
          : { kind: "account", userId: accountId, role: decision.role };
      return { kind: "in", viewer, confirmed: confirm, setCookie: null, handoffSpent: false };
    }
    case "guest": {
      const got = await guestOf(req, target, decision, carried);
      const viewer: ReviewViewer | null =
        got.guestId === null ? null : { kind: "guest", guestId: got.guestId, role: decision.role };
      // Dropping the handoff's mark sends the browser back without it, so only one that now
      // holds a guest cookie may go: otherwise the bare address asks the panel again, forever.
      const holds = got.setCookie !== null || carried !== null;
      return { kind: "in", viewer, confirmed: true, setCookie: got.setCookie, handoffSpent: handoff && holds };
    }
    case "visitor":
      return { kind: "in", viewer: null, confirmed: true, setCookie: null, handoffSpent: false };
  }
}
