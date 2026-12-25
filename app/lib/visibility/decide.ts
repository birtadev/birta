// Who gets in at a site host, and as whom. Pure: the facts are gathered by lib/visibility/admit.ts, and the same table
// answers on a project's address, its custom domain and a version's own address, so
// the three never drift apart.
//
// The site host cannot tell a stranger from someone signed in: the panel's session
// lives on another registrable domain. So "not known here" on a page navigation is
// answered with a trip through the panel gate, which can tell, and which sends the
// browser back with a grant or a guest handoff — or on to sign-in or the access
// request. Everything that is not a page navigation is answered from what the host
// already holds.

import type { GeneralAccess, LinkRole } from "@/lib/publish/projects-access";

import type { ProjectRole } from "@/lib/projects/roles";

export interface AccessFacts {
  // A project's address (custom domain included) or a version's or the draft's own.
  target: "project" | "version";
  generalAccess: GeneralAccess;
  linkRole: LinkRole;
  passwordOn: boolean;
  // The account this host's cookie names, with its role in the project — null when it
  // is not a member. Null altogether when the host holds no account for this browser.
  account: { role: ProjectRole | null } | null;
  // The guest this browser carries here, and whether the panel's check still holds.
  guest: { fresh: boolean } | null;
  // This browser remembers the project's current password.
  passwordOk: boolean;
  // A GET the browser opens as a page — the only request a redirect makes sense for.
  navigation: boolean;
  // A live, unspent guest handoff came with this request: the panel just looked and
  // found nobody signed in.
  handoff: boolean;
  bot: boolean;
}

export type Decision =
  // A member or the owner: their own role, no password asked.
  | { kind: "member"; role: ProjectRole }
  // Signed in without being a member, on a project open by link.
  | { kind: "account"; role: LinkRole }
  // Not signed in, on a project open by link. "new" mints an id, "refresh" re-stamps
  // the one carried after the panel confirmed nobody is signed in, "keep" leaves it.
  | { kind: "guest"; role: LinkRole; cookie: "keep" | "refresh" | "new" }
  // No identity at all, on a project open by link: a crawler, an asset fetched without
  // cookies, a browser that keeps nothing. Reads the site as a visitor does.
  | { kind: "visitor"; role: LinkRole }
  // Send the navigation through the panel gate to be identified.
  | { kind: "identify" }
  // Ask for the project's password first. `then` is who they will be after.
  | { kind: "password"; then: Exclude<Decision, { kind: "password" | "identify" | "refuse" }> }
  | { kind: "refuse" };

/** Navigations go through the panel; anything else not let in is refused. */
function notKnownHere(facts: AccessFacts): Decision {
  return facts.navigation ? { kind: "identify" } : { kind: "refuse" };
}

/** Who a reader on a project open by link is, before the password is asked about. */
function onLink(facts: AccessFacts): Decision {
  const role = facts.linkRole;
  if (facts.account !== null) return { kind: "account", role };
  if (facts.handoff) return { kind: "guest", role, cookie: facts.guest === null ? "new" : "refresh" };
  // A stale check is re-asked only on a page navigation by a person: an asset or a
  // widget call keeps the guest it carries, and a crawler never sees the panel.
  if (facts.guest !== null && (facts.guest.fresh || !facts.navigation || facts.bot)) {
    return { kind: "guest", role, cookie: "keep" };
  }
  if (facts.navigation && !facts.bot) return { kind: "identify" };
  return { kind: "visitor", role };
}

/** The table of who gets in as one function. */
export function decideAccess(facts: AccessFacts): Decision {
  const memberRole = facts.account?.role ?? null;
  if (memberRole !== null) return { kind: "member", role: memberRole };
  // Version and draft addresses open for members only: the role by link and the
  // password do not reach them.
  if (facts.target === "version" || facts.generalAccess === "invited") return notKnownHere(facts);

  const who = onLink(facts);
  if (who.kind === "identify" || who.kind === "refuse" || who.kind === "password") return who;
  if (!facts.passwordOn || facts.passwordOk) return who;
  // Only a page can show the password screen; a file behind it is simply not there.
  return facts.navigation ? { kind: "password", then: who } : { kind: "refuse" };
}
