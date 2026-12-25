// What the dashboard's site list knows about one project, how the server builds that
// from the owner's projects, and the address rule both shapes of the list follow. Plain
// data and plain functions, kept out of the rendering module: the page builds this shape
// on the server, and a server module must not have to import a client one to name it. The
// repo import is type-only and the address builder is pure, so nothing here pulls the
// database module into a client bundle.


import type { ProjectSummary } from "./repo";
import { canEditContent, type ProjectRole } from "./roles";

/**
 * One project as the server hands it to the list. Dates cross the boundary as ISO
 * strings: a Date would have to survive serialization on every render, and both
 * shapes only ever format it.
 */
export interface OverviewProject {
  // The owner-facing label the row and the card lead with.
  name: string;
  // The emoji shown before the name.
  icon: string;
  // The address: the link target and the key its series is matched by.
  slug: string;
  address: string;
  // The connected domain, when it is active. A domain still waiting for DNS never
  // reaches here, so what the list offers as a link always resolves.
  domain: string | null;
  isLive: boolean;
  // What the address serves right now: the version and the day it went out. Never a
  // refused attempt — a rejection carries a day just like a publish, so a shape given
  // the attempt would have to know to distrust it, and three places already got that
  // wrong. What never arrives cannot be misread. And never merely the newest publish
  // either: a rollback moves the address to an earlier version, and the
  // list says what a visitor gets, not what was uploaded last.
  liveVersionAt: string | null;
  // Its version number. Null for a publish from before version numbers existed —
  // which is a real publish, so the day still shows.
  liveVersion: number | null;
  // The newest version the project holds — the open draft when there is one, the
  // newest publish otherwise. What the list's one action opens: its number
  // is the button's label, and number plus token build the address. Equal
  // to the live version on a project with no draft, ahead of it while one is open,
  // and present before the first publish — an agent opens a draft before anything
  // goes live, and this is the only way to look at it from the list.
  latestVersion: { number: number; url: string } | null;
  // When the newest version appeared, draft or published; the project's creation
  // while it has none.
  updatedAt: string;
  // The owner's nick: the full email stays on the server.
  author: string;
  // Someone else's project, shared with the person reading the list.
  shared: boolean;
  // The reader's role in it.
  role: ProjectRole;
  // Blocked by an admin or its owner banned: marked, and stays in place.
  blocked: boolean;
  // Its tags in the order they were added, shared by everyone who reaches it.
  tags: string[];
  // Whether the reader may change the project, tags included: an editing role
  // on a project that is not blocked (read-only in the panel).
  canEdit: boolean;
  // Leads nobody has opened yet. Shown as a badge on the row or the card:
  // the one thing in this list somebody outside is waiting on, said where the site is
  // named rather than in a block of its own above the list.
  newLeads: number;
}

/**
 * The address the site answers on: the connected domain when it has one, the standard
 * address otherwise. Takes the two fields rather than a whole project, so
 * the project page's band — which reads a different shape of the same facts — applies
 * this rule instead of restating it.
 */
export function answeringAddress(site: { domain: string | null; address: string }): string {
  return site.domain ?? site.address;
}

/**
 * The one link the site list gives a project: its project address, on
 * the domain once something is live there, the standard address before. None for a
 * project with no version yet — the address would open nothing.
 */
export function projectLinkUrl(project: OverviewProject): string | null {
  if (project.latestVersion === null) return null;
  const address = project.isLive ? answeringAddress(project) : project.address;
  // A bare host gets its scheme; on an instance of one address it is a link already.
  const href = /^https?:\/\//i.test(address) ? address : `https://${address}`;
  return href.endsWith("/") ? href : `${href}/`;
}

/**
 * The person's projects as the list takes them, each carrying the address it answers
 * on. The list puts them in order itself (sortProjects), by the column the person chose.
 */
export function forOverview(
  projects: ProjectSummary[],
  domains: Map<string, string>,
  newLeads: Map<string, number>,
  // Passed in rather than read here: the page holds the config, and this module is
  // named by the client halves of the list, which must not pull it in.
  versionUrl: (token: string) => string,
): OverviewProject[] {
  return projects.map((p) => ({
    name: p.name,
    icon: p.icon,
    slug: p.slug,
    address: p.address,
    // The address the site actually answers on, when there is one.
    domain: domains.get(p.id) ?? null,
    isLive: p.isLive,
    liveVersionAt: p.liveVersionAt?.toISOString() ?? null,
    liveVersion: p.liveVersion,
    // Built here, not in the row: both shapes of the list would otherwise spell
    // the same address, and a version address has a grammar of its own.
    latestVersion:
      p.latestVersion === null
        ? null
        : {
            number: p.latestVersion.number,
            url: versionUrl(p.latestVersion.token),
          },
    updatedAt: p.updatedAt.toISOString(),
    author: p.author,
    shared: p.shared,
    role: p.role,
    blocked: p.blocked,
    tags: p.tags,
    canEdit: canEditContent(p.role) && !p.blocked,
    newLeads: newLeads.get(p.id) ?? 0,
  }));
}
