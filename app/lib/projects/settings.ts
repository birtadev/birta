// Every setting of one project, read in one go — the state both agent
// connections report and the panel shows.
//
// Its own module rather than a query in each caller, because the answer is assembled
// from three places (the project row, its domain and its people) and
// a surface that read three of them would quietly report a setting it never looked at.

import type { ProjectSettings, RegistrarTarget } from "@/lib/publish";

import { getDomainsConfig } from "@/lib/config";
import { isOneAddressInstance, projectAddress } from "@/lib/site/addresses";
import { asDomainStatus, getDomainForProject } from "@/lib/domains/repo";

import { loadAccessBlock } from "./access-block";
import type { ProjectRole } from "./access";
import type { Project } from "./repo";

/** One person as the settings name them; an account with no name of its own says so. */
function person(row: { email: string; name: string }): { email: string; name?: string } {
  return { email: row.email, ...(row.name === "" ? {} : { name: row.name }) };
}

/**
 * The project's standard address — the one that works in every state its own domain can
 * be in. Here rather than at each caller because every answer about the domain has to
 * fall back to it, and those answers must agree; the older paths that build it from the
 * base domain by hand are not wrong, they simply predate this.
 */
export function siteAddress(target: Project): string {
  return projectAddress(target.slug);
}

/**
 * What the owner points their registrar at, for this project. The address is
 * a parameter so a caller that has already derived it does not read the configuration
 * twice for the same answer.
 */
export function registrarTarget(
  target: Project,
  address: string = siteAddress(target),
): RegistrarTarget {
  return { ip: getDomainsConfig().DOMAIN_TARGET_IP, cname: address };
}

/**
 * The project's settings as one value.
 *
 * The registrar values are the owner's alone — a member has no way to connect a domain,
 * exactly as the panel shows them no domain form.
 *
 * The reader is named by id so the answer can say which of the people is them: whoever
 * reaches the project is either its owner or one of its members, both of which are already
 * read here, so no further query is needed. A reader who is neither
 * — access revoked between the two reads — gets an empty mark rather than a guess.
 */
export async function readProjectSettings(
  target: Project,
  role: ProjectRole,
  readerId: string,
): Promise<ProjectSettings> {
  const [block, domainRow] = await Promise.all([
    loadAccessBlock(target, role, readerId),
    getDomainForProject(target.id),
  ]);
  const people = { owner: block.owner, members: block.members };
  const address = siteAddress(target);
  return {
    name: target.name,
    slug: target.slug,
    address,
    role,
    branding: { shown: !target.hideBadge },
    // Whether a password is on, never its value: the block's password
    // field is the owner's to read in the panel, not an agent's to repeat.
    access: {
      general: block.access,
      linkRole: block.linkRole,
      passwordOn: block.passwordOn,
      indexing: block.indexing,
    },
    domain:
      domainRow === null
        ? null
        : {
            domain: domainRow.domain,
            // A status the column holds but this code does not know reads as "waiting":
            // the row exists, and reporting no domain at all would contradict every
            // other answer about this project — connecting one would be refused as
            // "it already has a domain".
            state: asDomainStatus(domainRow.status) ?? "pending",
          },
    // The registrar values are the owner's alone, built from the address just derived.
    // An instance of one address connects no domains, so it has none to give.
    registrar: role === "owner" && !isOneAddressInstance() ? registrarTarget(target, address) : null,
    domainsAvailable: !isOneAddressInstance(),
    owner: person(people.owner),
    members: people.members.map((member) => ({ ...person(member), role: member.role })),
    invites: block.invites.map((invite) => ({ email: invite.email, role: invite.role })),
    requests: block.requests.map((request) => ({ ...person(request), requestedRole: request.requestedRole })),
    // The owner always has an email: the project keeps its owner by foreign key and
    // projectPeople's empty-owner fallback only satisfies the type, so the owner as
    // reader can never come out as "unknown" here.
    you: [people.owner, ...people.members].find((p) => p.userId === readerId)?.email ?? "",
  };
}
