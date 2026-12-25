// Data access for a project's own domain. Route handlers talk to the
// DB only through here, mirroring lib/projects/repo.ts, so tests can inject a
// pglite instance via setTestDb and exercise the real unique constraints.

import { randomUUID } from "node:crypto";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getPublicConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { customDomain, project } from "@/lib/db/schema";

import { checkDomain, isPlatformDomain, normalizeDomain } from "./name";

export type DomainStatus = "pending" | "active";

export type CustomDomain = typeof customDomain.$inferSelect;

/** Narrow the free-form status text to a known status. */
export function asDomainStatus(value: string): DomainStatus | null {
  return value === "pending" || value === "active" ? value : null;
}

// Why a connect attempt was refused; the route maps each to an HTTP status and
// the UI to its own wording.
export type ConnectRejection = "not-owner" | "invalid" | "project-has-domain" | "taken";

/**
 * A domain the service could serve, normalized — or the refusal. Every caller asks this
 * rather than restating the rules: our own base domain (and its subdomains) are served
 * by the wildcard path and are not connectable as somebody's own, and that rule needs
 * the configured base domain, so it cannot live in the pure name module.
 */
export function validateConnectableDomain(
  rawDomain: string,
): { ok: true; domain: string } | { ok: false } {
  const domain = normalizeDomain(rawDomain);
  if (!checkDomain(domain).ok) return { ok: false };
  const base = getPublicConfig().SITE_BASE_DOMAIN;
  // No sites domain, no domain of one's own to connect.
  if (base === undefined || isPlatformDomain(domain, base)) return { ok: false };
  return { ok: true, domain };
}

export type ConnectResult =
  | { ok: true; domain: CustomDomain }
  | { ok: false; reason: ConnectRejection };

/**
 * Connect a domain to the owner's project in the "pending" state. Enforces the
 * invariants: the caller owns the project, the domain is a valid non-platform
 * hostname, the project has no domain yet, and the domain is not already active on
 * another project. A domain only pending elsewhere does NOT block — pending
 * reserves nothing; the first to verify wins (see the schema's partial index).
 */
export async function connectDomain(
  userId: string,
  projectSlug: string,
  rawDomain: string,
): Promise<ConnectResult> {
  const owned = await findOwnedProject(userId, projectSlug);
  // Non-probing: an unknown or foreign project reads the same as "not yours".
  if (!owned) return { ok: false, reason: "not-owner" };

  const connectable = validateConnectableDomain(rawDomain);
  if (!connectable.ok) return { ok: false, reason: "invalid" };
  const domain = connectable.domain;

  // One domain per project.
  if (await getDomainForProject(owned.id)) return { ok: false, reason: "project-has-domain" };
  // Taken only once a domain is active somewhere; a pending duplicate is allowed.
  const [active] = await getDb()
    .select({ id: customDomain.id })
    .from(customDomain)
    .where(and(eq(customDomain.domain, domain), eq(customDomain.status, "active")))
    .limit(1);
  if (active) return { ok: false, reason: "taken" };

  try {
    const [row] = await getDb()
      .insert(customDomain)
      .values({ id: randomUUID(), projectId: owned.id, domain, status: "pending" })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    return { ok: true, domain: row };
  } catch (e: unknown) {
    // The only unique constraint an inserted pending row can violate is the
    // per-project one (a concurrent connect on the same project) — the domain
    // index is active-only. Surface it as "project already has a domain".
    if (isUniqueViolation(e)) return { ok: false, reason: "project-has-domain" };
    throw e;
  }
}

/** The owner's live project by address, or null (ignores soft-deleted rows). */
async function findOwnedProject(
  userId: string,
  slug: string,
): Promise<{ id: string } | null> {
  const [row] = await getDb()
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.slug, slug), eq(project.userId, userId), isNull(project.deletedAt)))
    .limit(1);
  return row ?? null;
}

/** The domain connected to a project, or null. */
export async function getDomainForProject(projectId: string): Promise<CustomDomain | null> {
  const [row] = await getDb()
    .select()
    .from(customDomain)
    .where(eq(customDomain.projectId, projectId))
    .limit(1);
  return row ?? null;
}

/**
 * The active domains of several projects, by project id: the dashboard card
 * shows the address the site actually answers on, so it needs the domain of every
 * listed project in one query rather than one call per card. Pending domains are
 * excluded — they do not resolve here yet, so printing one as the site's address would
 * be a lie.
 */
export async function servingDomains(projectIds: string[]): Promise<Map<string, string>> {
  if (projectIds.length === 0) return new Map();
  const rows = await getDb()
    .select({ projectId: customDomain.projectId, domain: customDomain.domain })
    .from(customDomain)
    .where(and(inArray(customDomain.projectId, projectIds), eq(customDomain.status, "active")));
  return new Map(rows.map((row) => [row.projectId, row.domain]));
}

// Whether a verification promoted the domain, or lost the race for it.
export type ActivationResult = "active" | "taken";

/**
 * Flip a project's domain to active after a successful verification. Returns
 * "taken" if another project already holds the domain active — the partial
 * unique index rejects the update, which is the "first to verify wins" backstop
 * (both owners can point real DNS here, but only one can go active).
 */
export async function markDomainActive(projectId: string): Promise<ActivationResult> {
  try {
    await getDb()
      .update(customDomain)
      .set({ status: "active", verifiedAt: new Date() })
      .where(eq(customDomain.projectId, projectId));
    return "active";
  } catch (e: unknown) {
    if (isUniqueViolation(e)) return "taken";
    throw e;
  }
}

/**
 * Disconnect the owner's domain (hard delete — the domain is freed for reuse).
 * Returns the removed row, or null when the project is not the owner's or has no
 * domain. The row rather than a boolean because the row is the only record of what
 * was disconnected — whether the site was actually opening on it is not
 * recoverable once it is gone.
 */
export async function disconnectDomain(
  userId: string,
  projectSlug: string,
): Promise<CustomDomain | null> {
  const owned = await findOwnedProject(userId, projectSlug);
  if (!owned) return null;
  const [deleted] = await getDb()
    .delete(customDomain)
    .where(eq(customDomain.projectId, owned.id))
    .returning();
  return deleted ?? null;
}

/** Remove a project's domain regardless of owner — used when the project is deleted. */
export async function deleteDomainForProject(projectId: string): Promise<void> {
  await getDb().delete(customDomain).where(eq(customDomain.projectId, projectId));
}

/**
 * Resolve a domain to its live, active project — used by TLS check and by the
 * custom-domain serving route. Excludes pending domains (site must not open yet)
 * and soft-deleted projects (their site stopped serving).
 */
export async function findActiveDomainProject(
  rawDomain: string,
): Promise<{ project: typeof project.$inferSelect } | null> {
  const domain = normalizeDomain(rawDomain);
  const [row] = await getDb()
    .select({ project })
    .from(customDomain)
    .innerJoin(project, eq(customDomain.projectId, project.id))
    .where(
      and(
        eq(customDomain.domain, domain),
        eq(customDomain.status, "active"),
        isNull(project.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}
