// Connect, check and disconnect a project's own domain as one core, shared
// by the panel's routes and by the agent's tools.
//
// The rules that hang off these three operations are not the storage's: two frequency
// budgets and the product events that describe the transitions. A second
// copy of them behind the agent's tools is how the two surfaces drift, so there is one
// copy and both surfaces call it.

import type { RegistrarTarget } from "@/lib/publish";

import { getDomainsConfig } from "@/lib/config";
import type { EventActor } from "@/lib/product-events/capture";
import {
  captureDomainActivated,
  captureDomainAdded,
  captureDomainCheckFailed,
  captureDomainRemoved,
} from "@/lib/product-events/events";
import { registrarTarget, siteAddress } from "@/lib/projects/settings";
import { isOneAddressInstance } from "@/lib/site/addresses";
import type { Project } from "@/lib/projects/repo";

import { allowDomainCheck } from "./rate-limit";
import {
  connectDomain,
  disconnectDomain,
  getDomainForProject,
  markDomainActive,
  validateConnectableDomain,
  type DomainStatus,
} from "./repo";
import { checkDomainRecords } from "./verify";

export type ConnectOutcome =
  | { kind: "connected"; domain: string; registrar: RegistrarTarget }
  // An instance of one address has no sites domain to point a domain at.
  | { kind: "unavailable" }
  // The address resolved a moment ago, so this only happens in a race; it reads the
  // same way as an unknown project everywhere, which is the non-probing answer.
  | { kind: "not-owner" }
  | { kind: "invalid" }
  // Null when a concurrent connect won the row: the storage says "there is one" and
  // not which, and inventing a name would be worse than leaving it out.
  | { kind: "project-has-domain"; domain: string | null }
  // The storage's own word for it, kept end to end: the panel switches on this code.
  | { kind: "taken"; domain: string };

/**
 * Connect a domain to the project in the waiting state. Nothing is
 * served on it until it is checked, and the standard address keeps working throughout.
 */
export async function connectOwnDomain(
  actor: EventActor,
  target: Project,
  rawDomain: string,
): Promise<ConnectOutcome> {
  if (isOneAddressInstance()) return { kind: "unavailable" };
  const existing = await getDomainForProject(target.id);
  if (existing !== null) return { kind: "project-has-domain", domain: existing.domain };

  // The rules themselves stay the storage's, asked here rather than restated.
  const connectable = validateConnectableDomain(rawDomain);
  if (!connectable.ok) return { kind: "invalid" };
  const domain = connectable.domain;

  // The storage checks the same rules again, and keeps the ownership check it does on
  // its own: this is the boundary that keeps one account's projects out of another's,
  // and it is not made weaker by a caller that already looked.
  const result = await connectDomain(target.userId, target.slug, rawDomain);
  if (!result.ok) {
    // The answer names the domain the owner would have to disconnect elsewhere, in the
    // spelling the storage holds it under, not the one they typed.
    if (result.reason === "taken") return { kind: "taken", domain };
    if (result.reason === "project-has-domain") return { kind: "project-has-domain", domain: null };
    return result.reason === "invalid" ? { kind: "invalid" } : { kind: "not-owner" };
  }
  captureDomainAdded(actor);
  return {
    kind: "connected",
    domain: result.domain.domain,
    registrar: registrarTarget(target, siteAddress(target)),
  };
}

export type VerifyOutcome =
  // What the check found, plus the status the domain is left in: a failed check never
  // demotes a domain that is already active (we do not auto-monitor).
  // `seen` is what the domain answered with, so the answer can name the wrong address.
  | { kind: "checked"; domain: string; verified: boolean; status: DomainStatus; seen: string[] }
  // The same domain went active elsewhere first; waiting reserves nothing.
  | { kind: "taken"; domain: string }
  // This project has had its checks for now — not a check that failed,
  // and the domain is not touched. The budget rides along because the answer quotes it:
  // both numbers are this deployment's configuration, not the message's assumption.
  | { kind: "too-soon"; domain: string; windowSeconds: number; max: number }
  // The account's budget for outbound resolutions across all its projects.
  | { kind: "too-many" }
  | { kind: "no-domain" }
  | { kind: "unavailable" };

/**
 * Check on demand whether the project's domain points at us, and activate it if it
 * does. TLS is then issued on first visit, so a successful check is
 * all the owner has to do.
 *
 * The two budgets it runs on are asked together, before the resolution — the cost worth
 * capping — and spent only if both have room, so a refusal by one leaves the other
 * untouched (see lib/domains/rate-limit.ts for why that matters).
 */
export async function checkOwnDomain(actor: EventActor, target: Project): Promise<VerifyOutcome> {
  if (isOneAddressInstance()) return { kind: "unavailable" };
  const row = await getDomainForProject(target.id);
  if (row === null) return { kind: "no-domain" };

  const cfg = getDomainsConfig();
  // The account budget is keyed by the account the project belongs to: only its owner
  // reaches this operation, and what it bounds is the resolutions their
  // projects cause.
  const allowance = await allowDomainCheck({
    ownerId: target.userId,
    projectId: target.id,
    ownerWindowSeconds: cfg.DOMAIN_VERIFY_WINDOW_SECONDS,
    ownerMax: cfg.DOMAIN_VERIFY_MAX,
    projectWindowSeconds: cfg.DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS,
    projectMax: cfg.DOMAIN_VERIFY_PROJECT_MAX,
  });
  if (allowance === "too-many") return { kind: "too-many" };
  if (allowance === "too-soon") {
    return {
      kind: "too-soon",
      domain: row.domain,
      windowSeconds: cfg.DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS,
      max: cfg.DOMAIN_VERIFY_PROJECT_MAX,
    };
  }

  const { verified, seen } = await checkDomainRecords(row.domain, cfg.DOMAIN_TARGET_IP);
  const wasActive = row.status === "active";
  if (verified && !wasActive) {
    // It resolves here, but another project may have activated it first (both can
    // point real DNS at us) — the partial unique index rejects the second one.
    if ((await markDomainActive(row.projectId)) === "taken") {
      captureDomainCheckFailed(actor, "taken");
      return { kind: "taken", domain: row.domain };
    }
  }

  // Both events describe the transition, not the state: a check that confirms an
  // already-live domain is not it going live, and a resolver that misses one is not
  // the check that kept it from going live either.
  if (!wasActive) {
    if (verified) captureDomainActivated(actor);
    else captureDomainCheckFailed(actor, "not_pointing");
  }
  // Active if the check found it or it already was — a failed check never demotes a
  // domain, and anything not active is waiting.
  return {
    kind: "checked",
    domain: row.domain,
    verified,
    status: verified || wasActive ? "active" : "pending",
    seen,
  };
}

export type DisconnectOutcome =
  | { kind: "disconnected"; domain: string }
  // Nothing was touched: the caller has to say what would happen and be asked again. The
  // domain rides along because the warning has to name it.
  | { kind: "needs-confirmation"; domain: string }
  | { kind: "no-domain" };

// How the owner said yes, named rather than reduced to a boolean: each surface has its
// own way of asking, and the core is what decides that the way counts.
// A surface that has not asked passes "not-given" and gets the warning.
export type Confirmation = "asked-in-browser" | "flag-on-this-call" | "not-given";

/**
 * Let the project's domain go — a hard delete, so the domain is free to
 * be connected again straight away, here or elsewhere.
 *
 * `confirmation` is how the owner said yes: the panel asked the person in the browser
 * before it sent this, an agent carries the flag on a repeat call. Both are named, so
 * a surface that has asked nobody cannot pass for one that has. The gate lives here,
 * once, so neither surface can lose it — and a project with no domain is told that
 * rather than asked to confirm.
 */
export async function releaseOwnDomain(
  actor: EventActor,
  target: Project,
  confirmation: Confirmation,
): Promise<DisconnectOutcome> {
  const connected = await getDomainForProject(target.id);
  if (connected === null) return { kind: "no-domain" };
  if (confirmation === "not-given") {
    return { kind: "needs-confirmation", domain: connected.domain };
  }

  const removed = await disconnectDomain(target.userId, target.slug);
  if (removed === null) return { kind: "no-domain" };
  // Whether the site was actually opening on it separates "gave up on a domain that
  // never worked" from "took a working one down".
  captureDomainRemoved(actor, { wasActive: removed.status === "active" });
  return { kind: "disconnected", domain: removed.domain };
}
