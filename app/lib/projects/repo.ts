// Data access for projects and their publications. The route handlers talk to
// the DB only through here, so unit tests can mock this module the way they mock
// `@/lib/s3`, while a pglite-backed test exercises the real queries.

import { accountNick } from "@/lib/account/nick";
import { blockedProjectIds } from "@/lib/admin/state";
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";

import {
  DEFAULT_GENERAL_ACCESS,
  DEFAULT_INDEXING,
  DEFAULT_LINK_ROLE,
  parseMemberRole,
  type GeneralAccess,
  type LinkRole,
} from "@/lib/publish/projects-access";

import { getDb } from "@/lib/db";
import {
  deletedVersion,
  project,
  projectAccess,
  projectBlock,
  publication,
  user,
} from "@/lib/db/schema";

import { accessOf } from "./access";
import type { ProjectRole } from "./roles";
import { projectAddress } from "@/lib/site/addresses";

import { DEFAULT_PROJECT_ICON } from "./name";
import { isVersionToken } from "./version-address";

export type PublicationStatus = "success" | "rejected";

/** Narrow a raw status text (the column is free-form text) to a known status. */
function asStatus(value: string): PublicationStatus | null {
  return value === "success" || value === "rejected" ? value : null;
}

export type Project = typeof project.$inferSelect;
export type Publication = typeof publication.$inferSelect;

export interface ProjectSummary {
  id: string;
  // The owner-facing label.
  name: string;
  // One emoji shown before the name.
  icon: string;
  // The address label — the project's identifier in every agent operation.
  slug: string;
  // The served hostname built from the slug: `<slug>.<base domain>`.
  address: string;
  // The newest non-draft attempt, whatever it was: a rejection carries a timestamp
  // exactly like a publish does, so `lastStatus` is what tells them apart. The agent
  // surface reports this pair — an owner asking about a project wants to hear that
  // the last attempt was refused.
  lastPublishedAt: Date | null;
  lastStatus: PublicationStatus | null;
  // The last outcome's version number. Null when nothing has been published yet, or
  // when the last attempt was a rejection (those rows carry no version).
  lastVersion: number | null;
  // The newest attempt that actually went live, and its version. What the panel
  // reports as "last publish": a refused attempt must not be dated as a publish, and
  // a site that published in June and had July's attempt refused still published in
  // June. Null only when the project has never published.
  lastSuccessAt: Date | null;
  lastSuccessVersion: number | null;
  // Whether the project address serves an active publication right now — the
  // dashboard row's live/not-published dot.
  isLive: boolean;
  // The version the address serves right now, and the day it went out. Deliberately
  // not `lastSuccess*`: a rollback moves the pointer to an earlier version
  // without publishing anything, so after one the newest publish is no longer what a
  // visitor gets. The number is null for a publish from before version numbers
  // existed — the pointer still resolves, it just has no number to give.
  liveVersion: number | null;
  liveVersionAt: Date | null;
  // The newest version the project holds, whatever it is: the open draft
  // when there is one, the newest published version otherwise. Rejected attempts
  // carry no number and are never it. Both halves are needed together, because the
  // address is built from them — which is why this is one field and not
  // two that could be read apart.
  latestVersion: { number: number; token: string } | null;
  // When that newest version appeared; the project's own creation while it has none.
  updatedAt: Date;
  // The owner's nick, on the caller's own projects too.
  author: string;
  // How the caller stands in the project: its owner, or a member's role.
  role: ProjectRole;
  // Whether this project belongs to someone else and was shared with the caller — the mark
  // on the dashboard row and in the agent's list.
  shared: boolean;
  // The project owner's email, and only on a shared project: it is what tells the
  // member's agent whose site this is. Null on the caller's own projects.
  ownerEmail: string | null;
  // Behaves as blocked: its own block or its owner's ban.
  blocked: boolean;
  // The project's tags in the order they were added.
  tags: string[];
}

// The per-owner name index, so a caller can tell "you already have a project with
// that name" from every other unique violation on the table — which means the
// address is taken or frozen. Matches the DB object in projects-schema.ts.
export const NAME_CONSTRAINT = "project_user_name_idx";

/**
 * Create a project for an owner. Rejects via the unique-slug constraint when the
 * address is taken or frozen, and via the per-owner name index when the owner
 * already has a project with that name; the caller maps the constraint to wording.
 * An address frozen by the owner's own deletion comes back to them once its files are
 * gone, unless that project was blocked: the freeze keeps the address from strangers.
 */
export async function createProject(
  userId: string,
  fields: {
    name: string;
    slug: string;
    icon?: string;
    generalAccess?: GeneralAccess;
    linkRole?: LinkRole;
    indexing?: boolean;
    // Already checked and normalised by the caller.
    tags?: string[];
  },
): Promise<Project> {
  // One transaction: a creation refused for its name leaves the old row its address.
  return getDb().transaction(async (tx) => {
    // The deleted row keeps its history under a tombstone address nothing is served on.
    // Only once its files are wiped: a cleanup still running would delete the new site's.
    await tx
      .update(project)
      .set({ slug: sql`${project.slug} || '--deleted-' || ${project.id}` })
      .where(
        and(
          eq(project.slug, fields.slug),
          eq(project.userId, userId),
          isNotNull(project.deletedAt),
          isNotNull(project.storageClearedAt),
          sql`not exists (select 1 from ${projectBlock} where ${projectBlock.projectId} = ${project.id})`,
        ),
      );
    const [row] = await tx
      .insert(project)
      .values({
        id: randomUUID(),
        userId,
        name: fields.name,
        slug: fields.slug,
        icon: fields.icon ?? DEFAULT_PROJECT_ICON,
        // Written explicitly, so what a project created today gets is the product's
        // default whatever the column says.
        generalAccess: fields.generalAccess ?? DEFAULT_GENERAL_ACCESS,
        linkRole: fields.linkRole ?? DEFAULT_LINK_ROLE,
        indexing: fields.indexing ?? DEFAULT_INDEXING,
        tags: fields.tags ?? [],
      })
      .returning();
    // INSERT ... RETURNING always yields the inserted row; guard the typing anyway.
    if (!row) throw new Error("Insert returned no row");
    return row;
  });
}

/**
 * How many live projects the owner holds. Product analytics labels a creation with
 * the count that follows it, which is what tells a first project apart
 * from a tenth one; soft-deleted rows are excluded, matching what the owner sees.
 */
export async function countLiveProjects(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(project)
    .where(and(eq(project.userId, userId), isNull(project.deletedAt)));
  return row?.count ?? 0;
}

/**
 * The live project for an address (ignores soft-deleted rows), or null if none.
 * Trims the address here, at the single resolution point every surface funnels
 * into: an address can never legally contain whitespace, so a pasted " cake-shop"
 * means that project rather than a 404.
 */
export async function findActiveProjectBySlug(slug: string): Promise<Project | null> {
  const [row] = await getDb()
    .select()
    .from(project)
    .where(and(eq(project.slug, slug.trim()), isNull(project.deletedAt)))
    .limit(1);
  return row ?? null;
}

/**
 * Set whether this site carries the "made with Birta" mark. Null when the row is gone.
 */
export async function setProjectMark(
  projectId: string,
  hideBadge: boolean,
): Promise<Project | null> {
  const [row] = await getDb()
    .update(project)
    .set({ hideBadge })
    .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
    .returning();
  return row ?? null;
}

/**
 * Rename a project: only the label changes — the address, the served
 * site and every link stay as they are. Takes the row id rather than an owner and
 * an address, because who may rename is no longer "the owner" (sharing lets a
 * member rename too) and the caller has already resolved that. Null when the row is
 * gone; a name its owner already uses trips the per-owner name index for the caller
 * to map — the index is keyed by the project's owner, so a member renaming a shared
 * project collides with the owner's other names, exactly as the owner would.
 */
export async function renameProject(
  projectId: string,
  fields: { name?: string; icon?: string },
): Promise<Project | null> {
  const set: { name?: string; icon?: string } = {};
  if (fields.name !== undefined) set.name = fields.name;
  if (fields.icon !== undefined) set.icon = fields.icon;
  if (Object.keys(set).length === 0) return null;
  const [row] = await getDb()
    .update(project)
    .set(set)
    .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
    .returning();
  return row ?? null;
}

/**
 * The active projects this account can work with — its own and the ones shared with
 * it — each with its last publication outcome. Always scoped to a caller:
 * both the admin panel and the agent list identify one first, so there is no
 * unscoped path. Resolves the per-project latest publication in memory — fine at
 * current scale, no N+1 round-trips.
 */
export async function listProjects(userId: string): Promise<ProjectSummary[]> {
  const db = getDb();
  const joined = await db
    // The owner's email rides along for the shared ones: it is what names whose site
    // this is, and it costs nothing here.
    .select({ project, ownerEmail: user.email, memberRole: projectAccess.role })
    .from(project)
    .innerJoin(user, eq(project.userId, user.id))
    .leftJoin(projectAccess, accessOf(userId))
    .where(
      and(
        or(eq(project.userId, userId), isNotNull(projectAccess.id)),
        isNull(project.deletedAt),
      ),
    )
    .orderBy(desc(project.createdAt));
  const rows = joined.map((r) => r.project);
  if (rows.length === 0) return [];
  const ownerEmails = new Map(joined.map((r) => [r.project.id, r.ownerEmail]));
  const memberRoles = new Map(joined.map((r) => [r.project.id, parseMemberRole(r.memberRole)]));

  // Newest-first by WHEN THE OUTCOME HAPPENED, not by insertion order: a
  // publish flips a row that was inserted when the draft was opened, so its
  // seq is older than every attempt refused while the draft sat there — ordering by
  // seq would leave the card reporting a rejection after the publish that followed
  // it. Seq stays as the tiebreaker for two outcomes at the same instant. Drafts are
  // excluded: a draft is not a publish outcome.
  const outcomeAt = sql`coalesce(${publication.publishedAt}, ${publication.createdAt})`;
  // Drafts ride along in this query rather than in one of their own: the list needs
  // the newest version a project holds (a draft opens above the published
  // ones), and every row is already being read here. They are kept out of the
  // outcome maps below — a draft is not a publish outcome.
  const pubs = await db
    .select()
    .from(publication)
    .where(inArray(publication.projectId, rows.map((r) => r.id)))
    .orderBy(desc(outcomeAt), desc(publication.seq));
  const latest = new Map<string, Publication>();
  // The newest publish that succeeded, tracked alongside the newest outcome: the
  // rows are already here, so the panel's "last publish" costs no second query.
  const succeeded = new Map<string, Publication>();
  const drafts = new Map<string, Publication>();
  // The version the address points at, which a rollback moves off the newest publish.
  const active = new Map<string, Publication>();
  const activeIds = new Map(
    rows.filter((r) => r.activePublicationId !== null).map((r) => [r.activePublicationId, r.id]),
  );
  for (const p of pubs) {
    if (activeIds.get(p.id) !== undefined) active.set(p.projectId, p);
    if (p.status === "draft") {
      // At most one open draft per project (findDraft relies on the same), so the
      // first one seen is the one.
      if (!drafts.has(p.projectId)) drafts.set(p.projectId, p);
      continue;
    }
    if (!latest.has(p.projectId)) latest.set(p.projectId, p);
    if (p.status === "success" && !succeeded.has(p.projectId)) succeeded.set(p.projectId, p);
  }

  const blocked = await blockedProjectIds(rows);
  return rows.map((r) => {
    const last = latest.get(r.id);
    const live = succeeded.get(r.id);
    const serving = active.get(r.id);
    const shared = r.userId !== userId;
    // The draft when one is open, the newest publish otherwise — and only when the
    // row is addressable at all: a legacy publish with no number and no token has no
    // address to offer (isVersionRow).
    const newest = drafts.get(r.id) ?? live;
    return {
      id: r.id,
      name: r.name,
      icon: r.icon,
      slug: r.slug,
      address: projectAddress(r.slug),
      // publishedAt is the go-live time; fall back to createdAt for a rejected
      // last outcome (no publish time) or a legacy row.
      lastPublishedAt: last ? (last.publishedAt ?? last.createdAt) : null,
      lastStatus: last ? asStatus(last.status) : null,
      lastVersion: last?.version ?? null,
      // publishedAt again, with createdAt covering the rows that predate it.
      lastSuccessAt: live ? (live.publishedAt ?? live.createdAt) : null,
      lastSuccessVersion: live?.version ?? null,
      isLive: r.activePublicationId !== null,
      liveVersion: serving?.version ?? null,
      liveVersionAt: serving ? (serving.publishedAt ?? serving.createdAt) : null,
      latestVersion:
        newest && isVersionRow(newest) ? { number: newest.version, token: newest.token } : null,
      updatedAt: newest ? (newest.publishedAt ?? newest.createdAt) : r.createdAt,
      author: accountNick(ownerEmails.get(r.id) ?? ""),
      shared,
      // Only on a shared project: on the caller's own the owner is the caller, and
      // saying so would be noise in every row of every list.
      ownerEmail: shared ? (ownerEmails.get(r.id) ?? null) : null,
      // A member whose row somehow carries no known role reads as the least one: the
      // list must never show more than the person may do.
      role: shared ? (memberRoles.get(r.id) ?? "view") : "owner",
      blocked: blocked.has(r.id),
      tags: r.tags,
    };
  });
}

/**
 * Put exactly this set of tags on a project — the agent's whole-set
 * replacement, where the last write wins by design. The set is checked and
 * normalised by the caller. Null when the row is gone.
 */
export async function replaceProjectTags(projectId: string, tags: string[]): Promise<string[] | null> {
  const [row] = await getDb()
    .update(project)
    .set({ tags })
    .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
    .returning({ tags: project.tags });
  return row?.tags ?? null;
}

export type TagChange = { add: string } | { remove: string };

export type TagChangeOutcome =
  | { kind: "changed"; tags: string[] }
  | { kind: "full"; tags: string[] }
  | { kind: "gone" };

/**
 * One add or one removal from the panel, applied to the tags the
 * project holds at the moment of saving — not to what the person saw — so two people
 * editing at once both land. The row is locked for the read-modify-write; an add that
 * would pass the limit by then is refused with the current set, and adding a tag that
 * is already there or removing one that is not changes nothing.
 */
export async function changeProjectTags(
  projectId: string,
  change: TagChange,
  limit: number,
): Promise<TagChangeOutcome> {
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ tags: project.tags })
      .from(project)
      .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
      .for("update");
    if (!row) return { kind: "gone" };
    const current = row.tags;
    let next: string[];
    if ("add" in change) {
      if (current.includes(change.add)) return { kind: "changed", tags: current };
      if (current.length >= limit) return { kind: "full", tags: current };
      next = [...current, change.add];
    } else {
      if (!current.includes(change.remove)) return { kind: "changed", tags: current };
      next = current.filter((tag) => tag !== change.remove);
    }
    await tx.update(project).set({ tags: next }).where(eq(project.id, projectId));
    return { kind: "changed", tags: next };
  });
}

/**
 * Soft-delete a project (freezes the address); returns the row, or null when it was
 * already gone. Takes the row id: who may delete is decided before this is called
 * (its owner, from the panel), exactly as with renameProject.
 */
export async function softDeleteProject(projectId: string): Promise<Project | null> {
  const [row] = await getDb()
    .update(project)
    .set({ deletedAt: new Date() })
    .where(and(eq(project.id, projectId), isNull(project.deletedAt)))
    .returning();
  return row ?? null;
}

/** Note that a deleted project's files are gone, which lets its owner take the address back. */
export async function markStorageCleared(projectId: string): Promise<void> {
  await getDb()
    .update(project)
    .set({ storageClearedAt: new Date() })
    .where(and(eq(project.id, projectId), isNotNull(project.deletedAt)));
}

/** Record the outcome of a publish attempt that reached an existing project. */
export async function recordPublication(
  projectId: string,
  status: PublicationStatus,
  detail?: string,
): Promise<void> {
  await getDb()
    .insert(publication)
    .values({ id: randomUUID(), projectId, status, detail: detail ?? null });
}

/** The most recent publication for a project, or null if it never published. */
export async function lastPublication(projectId: string): Promise<Publication | null> {
  const [row] = await getDb()
    .select()
    .from(publication)
    .where(eq(publication.projectId, projectId))
    // Newest by when the outcome happened, like listProjects: a
    // publish flips a row inserted when the draft was opened, so its seq is older
    // than every attempt refused while that draft sat there.
    .orderBy(desc(sql`coalesce(${publication.publishedAt}, ${publication.createdAt})`), desc(publication.seq))
    .limit(1);
  return row ?? null;
}

// How many versions the history shows. Older versions leave the
// list (and stop being rollback targets) but their files are never deleted.
export const HISTORY_WINDOW = 10;

// A successful publication recorded as a version: the display number and the
// preview token are guaranteed present.
export type VersionRow = Publication & { version: number; token: string };

/** Rows recorded as versions carry both the number and the token; legacy success rows carry neither. */
export function isVersionRow(row: Publication): row is VersionRow {
  // The token has to be the shape the address is built from, not merely
  // present: the column is free-form text, and a row carrying something else has no
  // address at all. Judged here rather than where an address is built, so one such row
  // simply is not a version anywhere — it does not take a whole history down with it.
  return row.version !== null && row.token !== null && isVersionToken(row.token);
}

/**
 * Take the next version number for a project. A counter on the
 * project, bumped under its own row lock, rather than "one past the highest row":
 * rows are deleted — a discarded draft, a version dropped out of the history — and
 * counting from what is left would hand the same number out twice. A number spent
 * on an insert that then fails is simply skipped; a gap costs nothing, a repeat
 * costs the owner the meaning of "do number 3".
 */
export async function nextVersionNumber(projectId: string): Promise<number> {
  const [row] = await getDb()
    .update(project)
    .set({ versionSeq: sql`${project.versionSeq} + 1` })
    .where(eq(project.id, projectId))
    .returning({ next: project.versionSeq });
  if (!row) throw new Error("No such project to allocate a version number for");
  return row.next;
}

/**
 * Create a draft version: allocated a number and token up front, so
 * it exists in history before it is published, from a parent version (recorded
 * for the "created from" mark) or empty. The number is allocated the same way as
 * nextVersionNumber; the caller pre-checks for an existing draft, and a lost race
 * on the one-draft index surfaces as a unique violation for the caller to map.
 */
export async function createDraft(
  projectId: string,
  parentId: string | null,
  siteRoot: string,
  authorId: string,
): Promise<VersionRow> {
  const [row] = await getDb()
    .insert(publication)
    .values({
      id: randomUUID(),
      projectId,
      status: "draft",
      description: null,
      parentId,
      siteRoot,
      authorId,
      // A draft that was just created has been "edited" now: the panel's draft row
      // reads one field, whether the content arrived at creation or later.
      editedAt: sql`now()`,
      token: randomUUID(),
      version: await nextVersionNumber(projectId),
    })
    .returning();
  if (!row || !isVersionRow(row)) throw new Error("Draft insert returned no usable row");
  return row;
}

/** The project's single draft version, or null when there is none. */
export async function findDraft(projectId: string): Promise<VersionRow | null> {
  const [row] = await getDb()
    .select()
    .from(publication)
    .where(and(eq(publication.projectId, projectId), eq(publication.status, "draft")))
    .limit(1);
  return row && isVersionRow(row) ? row : null;
}

/**
 * A version by its display number, any status — the addressing every
 * file and version operation uses. Rejected attempts (no number) never match.
 */
export async function findVersionByNumber(
  projectId: string,
  version: number,
): Promise<VersionRow | null> {
  const [row] = await getDb()
    .select()
    .from(publication)
    .where(and(eq(publication.projectId, projectId), eq(publication.version, version)))
    .limit(1);
  return row && isVersionRow(row) ? row : null;
}

/** A version by its row id — resolves a draft's parent to show "created from version N". */
export async function versionById(id: string): Promise<VersionRow | null> {
  const [row] = await getDb().select().from(publication).where(eq(publication.id, id)).limit(1);
  return row && isVersionRow(row) ? row : null;
}

/**
 * The version the project address serves right now, or null when nothing is live.
 * It is what decides whether the online surfaces may edit the project,
 * so rollback moves that answer along with the pointer.
 */
export async function activeVersion(project: Project): Promise<VersionRow | null> {
  if (project.activePublicationId === null) return null;
  return versionById(project.activePublicationId);
}

/**
 * Flip a draft to published: the same row keeps its number and token,
 * only the status changes, plus the optional one-line note given at publish and
 * what the published package weighs — a draft's weight is only settled
 * when it is published, so it is recorded on the flip rather than at creation.
 */
export async function markVersionPublished(
  id: string,
  description: string | null,
  bytes: number,
): Promise<void> {
  await getDb()
    .update(publication)
    // Stamp the go-live time here: the row's createdAt is the draft-creation time,
    // which may be long before this flip, so publishedAt is what surfaces as the
    // version's date.
    .set({
      status: "success",
      publishedAt: sql`now()`,
      bytes,
      // A published version never changes again, so "last edited" stops applying
      // to it.
      editedAt: null,
      ...(description !== null ? { description } : {}),
    })
    .where(eq(publication.id, id));
}

/**
 * Record that a draft's content was just changed file by file. Every
 * per-file edit goes through here, so the panel's draft row has one field to read
 * whichever surface made the change.
 *
 * It also clears `fromPackage`: the draft is no longer exactly what was uploaded,
 * so the published event must not say it was.
 */
export async function markDraftEdited(id: string): Promise<void> {
  await getDb()
    .update(publication)
    .set({ editedAt: sql`now()`, fromPackage: false })
    .where(eq(publication.id, id));
}

/**
 * Record that a draft's whole content was just replaced by an uploaded package. The row
 * keeps its number, token and remarks — only what the upload declares about the content
 * changes. A note that was not given leaves the previous one alone, the same rule
 * publishing follows.
 */
export async function refillDraft(
  id: string,
  fields: { siteRoot: string; description: string | null; bytes: number; authorId: string },
): Promise<void> {
  await getDb()
    .update(publication)
    .set({
      siteRoot: fields.siteRoot,
      bytes: fields.bytes,
      fromPackage: true,
      // Whoever uploaded this content authored the version that will be published
      // from it, whoever it was that opened the draft.
      authorId: fields.authorId,
      editedAt: sql`now()`,
      ...(fields.description !== null ? { description: fields.description } : {}),
    })
    .where(eq(publication.id, id));
}

/**
 * A version by what a caller named it: its display number or its token.
 * The panel addresses versions by token (it has them in hand), an agent by the
 * number it was told — one resolver so both reach the same row. A number is all
 * digits and a token is a UUID, so the two can never be confused.
 */
export async function findVersionByRef(
  projectId: string,
  ref: string,
): Promise<VersionRow | null> {
  const trimmed = ref.trim();
  if (/^\d+$/.test(trimmed)) {
    const number = Number(trimmed);
    return Number.isSafeInteger(number) ? await findVersionByNumber(projectId, number) : null;
  }
  const [row] = await getDb()
    .select()
    .from(publication)
    .where(and(eq(publication.projectId, projectId), eq(publication.token, trimmed)))
    .limit(1);
  return row && isVersionRow(row) ? row : null;
}

/** Remember a deleted version's address, so it reads "deleted" rather than unknown. */
export async function recordDeletedVersion(projectId: string, token: string): Promise<void> {
  await getDb().insert(deletedVersion).values({ token, projectId }).onConflictDoNothing();
}

/** Drop a publication row — cleanup for a failed publish, or a deleted version. */
export async function deletePublication(id: string): Promise<void> {
  await getDb().delete(publication).where(eq(publication.id, id));
}

/**
 * The visible history: the newest HISTORY_WINDOW versions, newest first, plus
 * the active one even when it is older — the active version never leaves the
 * list. Legacy success rows (no version/token) predate version
 * storage and have no files, so they never qualify.
 */
export async function listVersions(
  projectId: string,
  activePublicationId: string | null,
): Promise<VersionRow[]> {
  const rows = await getDb()
    .select()
    .from(publication)
    // Published versions only — a draft is editable and not part of the public
    // history, rollback targets, or the admin panel list.
    .where(
      and(
        eq(publication.projectId, projectId),
        eq(publication.status, "success"),
        isNotNull(publication.version),
      ),
    )
    .orderBy(desc(publication.version))
    .limit(HISTORY_WINDOW);
  const versions = rows.filter(isVersionRow);
  if (activePublicationId === null || versions.some((v) => v.id === activePublicationId)) {
    return versions;
  }
  const [active] = await getDb()
    .select()
    .from(publication)
    .where(eq(publication.id, activePublicationId))
    .limit(1);
  // An active version outside the window is older than every listed one — append.
  // Guard the status: during the brief publish window where the active pointer is
  // set but the draft→success flip has not landed yet, the active row
  // is still a draft and must not leak into the published history.
  if (active && isVersionRow(active) && active.status === "success") versions.push(active);
  return versions;
}

/** A rollback target by token — valid only while the version is in the visible history. */
export async function findVersionInHistory(
  projectId: string,
  activePublicationId: string | null,
  ref: string,
): Promise<VersionRow | null> {
  const versions = await listVersions(projectId, activePublicationId);
  const trimmed = ref.trim();
  // A number or a token, the same two ways every version is addressed:
  // the panel holds tokens, an agent holds the number it was shown.
  return (
    versions.find((v) => v.token === trimmed || String(v.version) === trimmed) ?? null
  );
}

/** Point the project address at a version — the publish/rollback final step. */
export async function setActivePublication(
  projectId: string,
  publicationId: string,
): Promise<void> {
  await getDb()
    .update(project)
    .set({ activePublicationId: publicationId })
    .where(eq(project.id, projectId));
}
