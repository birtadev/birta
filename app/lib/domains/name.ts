// Rules for a project's own domain. Kept pure (no env, no I/O) so it
// is trivially testable; the "not our own base domain" check lives in the repo,
// where the base domain is available from config.

// A DNS label: 1..63 chars, lowercase letters/digits/hyphens, no leading or
// trailing hyphen. Same shape as a project address label (lib/projects/name.ts).
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// A hostname is capped at 253 characters total (the wire format's 255-octet
// limit minus the length/terminator bytes).
const MAX_DOMAIN_LENGTH = 253;

export type DomainRejection = "invalid";

export type DomainCheck = { ok: true } | { ok: false; reason: DomainRejection };

/** Trim and lowercase so uniqueness and matching are case-insensitive. */
export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * Validate a normalized domain the owner wants to connect: at least two labels
 * (a bare TLD is not a site host), each a valid DNS label, within the length
 * cap, and a non-numeric TLD (so an IP address is not mistaken for a domain).
 */
export function checkDomain(domain: string): DomainCheck {
  if (domain.length === 0 || domain.length > MAX_DOMAIN_LENGTH) {
    return { ok: false, reason: "invalid" };
  }
  const labels = domain.split(".");
  // Needs a name and a TLD; a single label ("localhost") is not a public domain.
  if (labels.length < 2) return { ok: false, reason: "invalid" };
  if (!labels.every((label) => LABEL_RE.test(label))) return { ok: false, reason: "invalid" };
  // A fully numeric last label means this is really an IPv4 address, not a domain.
  const tld = labels[labels.length - 1];
  if (/^[0-9]+$/.test(tld)) return { ok: false, reason: "invalid" };
  return { ok: true };
}

/** True if `domain` is the platform base domain or any subdomain of it. */
export function isPlatformDomain(domain: string, baseDomain: string): boolean {
  const base = baseDomain.toLowerCase();
  return domain === base || domain.endsWith(`.${base}`);
}
