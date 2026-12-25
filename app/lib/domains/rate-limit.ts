// Throttles for on-demand domain verification. Two of them, because
// they bound two different things:
//
// - per ACCOUNT: how many outbound DNS lookups one owner can trigger across all of
//   their projects. The resolution is the cost, and this is what caps it.
// - per PROJECT: how often one project's domain may be checked at all,
//   counted from its previous check on ANY surface — the panel and both agent
//   connections spend the same window, so "again in a moment" means the same thing
//   whichever of them asked.
//
// Each window is its own bucket: a budget shared with another action would let one
// spend the other's allowance.
//
// One function spends them, and only after asking both: a check refused by either
// budget must leave the other's allowance untouched, or an agent retrying on the
// sentence it was just handed would spend the account's whole minute and lock the
// owner's other projects — and the panel's button — out of a check they never made.

import { createSlidingWindow } from "@/lib/rate-limit";

const verifications = createSlidingWindow("domain-verify-owner");
const projectVerifications = createSlidingWindow("domain-verify-project");

export interface DomainCheckBudget {
  ownerId: string;
  projectId: string;
  ownerWindowSeconds: number;
  ownerMax: number;
  projectWindowSeconds: number;
  projectMax: number;
}

// Which budget stopped the check, or that neither did. "too-soon" is the project's own
// window: not a check that failed, and nothing about the domain changed.
export type DomainCheckAllowance = "allowed" | "too-many" | "too-soon";

/**
 * Spend both budgets for one check, or neither. Asked before the DNS lookup, which is
 * the cost worth capping.
 */
export async function allowDomainCheck(budget: DomainCheckBudget): Promise<DomainCheckAllowance> {
  if (!(await verifications.peek(budget.ownerId, budget.ownerWindowSeconds, budget.ownerMax))) {
    return "too-many";
  }
  if (
    !(await projectVerifications.peek(
      budget.projectId,
      budget.projectWindowSeconds,
      budget.projectMax,
    ))
  ) {
    return "too-soon";
  }
  // Both are committed and both answers are read: peek and allow share one arithmetic
  // today, and a change to either that broke that would otherwise let a refused check
  // through to the resolver and to markDomainActive.
  if (!(await verifications.allow(budget.ownerId, budget.ownerWindowSeconds, budget.ownerMax))) {
    return "too-many";
  }
  if (
    !(await projectVerifications.allow(budget.projectId, budget.projectWindowSeconds, budget.projectMax))
  ) {
    return "too-soon";
  }
  return "allowed";
}

/** Clear all counters — for tests, which share this module-level state. */
export async function resetVerifyRateLimit(): Promise<void> {
  await verifications.reset();
  await projectVerifications.reset();
}
