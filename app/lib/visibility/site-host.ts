// Which project — and which version, if any — a site host names: a
// project's address, a version's or the draft's own address, or a custom domain. The
// panel side asks this: the gate and the access request page receive a bare host and
// have to know what is behind it.

import { getPublicConfig } from "@/lib/config";
import { findActiveDomainProject } from "@/lib/domains/repo";
import { findActiveProjectBySlug, type Project } from "@/lib/projects/repo";
import { parseVersionAddress } from "@/lib/projects/version-address";
import { findDeletedVersionProject, findPublicationByToken } from "@/lib/projects/version-lookup";
import { projectScope, versionScope, type AccessScope } from "@/lib/review/access";

export type SiteHostTarget =
  | { kind: "project"; project: Project; scope: AccessScope }
  | { kind: "version"; project: Project; scope: AccessScope }
  // A version deleted out of a live project's history.
  | { kind: "deleted"; project: Project };

/** What a folded host names, or null when it names nothing that is live. */
export async function resolveSiteHost(host: string): Promise<SiteHostTarget | null> {
  const base = getPublicConfig().SITE_BASE_DOMAIN?.toLowerCase();
  // An instance of one address names its sites by the label alone, and has no
  // domains of anyone's own.
  if (base === undefined || host.endsWith(`.${base}`)) {
    const label = base === undefined ? host : host.slice(0, -(base.length + 1));
    if (label === "" || label.includes(".")) return null;
    const parsed = parseVersionAddress(label);
    if (parsed !== null) {
      const hit = await findPublicationByToken(parsed.token);
      if (hit !== null) return { kind: "version", project: hit.project, scope: versionScope(parsed.token) };
      const deleted = await findDeletedVersionProject(label);
      return deleted === null ? null : { kind: "deleted", project: deleted };
    }
    // An address of the old version shape names nothing any more, and
    // no project address can spell one.
    if (label.includes("--")) return null;
    const found = await findActiveProjectBySlug(label);
    return found === null ? null : { kind: "project", project: found, scope: projectScope(found.id) };
  }
  const domain = await findActiveDomainProject(host);
  if (domain === null) return null;
  return { kind: "project", project: domain.project, scope: projectScope(domain.project.id) };
}
