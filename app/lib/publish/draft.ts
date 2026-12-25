// The draft-version core every surface goes through. A project has
// at most one draft: it is created empty or as a copy of a version here, publishing
// is a separate act on it and the only moment the project address changes what it
// serves, and deleting one discards the work. Filling a draft from uploaded folders
// is the other way in and lives in lib/publish/upload.ts; per-file editing lives in
// lib/projects/files.ts; the package rules and the space limit live in
// lib/publish/validate.ts, so no surface can hold a draft to a different standard
// than another.

import { needsExternalBuild, type DroppedFile, type Violation } from "@/lib/validation";

import { getS3Config } from "@/lib/config";
import { isUniqueViolation } from "@/lib/db/errors";
import { logger } from "@/lib/logger";
import { signatureFor } from "@/lib/projects/authors";
import { collectVersionPackage, versionTarget } from "@/lib/projects/files";
import { isOneAddressInstance, projectRoot, versionRoot } from "@/lib/site/addresses";

import { findRootLinks, type RootLink } from "./root-links";
import {
  createDraft,
  deletePublication,
  recordDeletedVersion,
  findDraft,
  findVersionByNumber,
  markVersionPublished,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import { copyPlaces, placedVersion, settlePlaces } from "@/lib/review/relocate";
import {
  copyPrefix,
  currentPrefix,
  deleteByPrefix,
  getS3Client,
  syncPrefix,
  versionPrefix,
} from "@/lib/s3";
import { underDraftLease } from "@/lib/uploads/repo";

import { checkPackage, recordOutcome, rejectionReason } from "./validate";

/** The address of one version, shared by every outcome here. */
export function previewUrlFor(token: string): string {
  return versionRoot(token);
}

/**
 * The signature of whoever left the draft, or null when it was this very caller —
 * who needs no introduction to their own draft. A project has one draft however
 * many people work on it, so "whose is it" is the half of an answer
 * about an existing draft that helps.
 */
export async function otherAuthorOf(draft: VersionRow, callerId: string): Promise<string | null> {
  if (draft.authorId === null || draft.authorId === callerId) return null;
  return await signatureFor(draft.authorId);
}

// Every surface maps these to its own wording; the set is closed so a new
// failure mode forces the caller to decide its message.
export type CreateDraftOutcome =
  | { kind: "created"; version: number; previewUrl: string; fromVersion: number | null }
  // A draft is one per project however many people work on it, so the
  // refusal carries who left it — null when it was this very caller.
  | { kind: "draft-exists"; version: number; author: string | null }
  | { kind: "no-such-version" }
  // The parent asked for is such a version: copying it here would fork a site
  // away from the sources it is built from.
  | { kind: "parent-needs-external-build"; version: number }
  | { kind: "storage-failed" };

/**
 * Create a draft version to edit file by file: from an existing version
 * (its files become the starting snapshot, and it is recorded as the parent) or
 * empty from scratch. Refuses while a draft already exists — one draft per project.
 */
export async function createDraftVersion(
  project: Project,
  fromVersionNumber: number | null,
  // Who is creating it: stamped on the draft, and compared against an
  // existing draft's author to decide whether the refusal has to name someone.
  authorId: string,
): Promise<CreateDraftOutcome> {
  const existing = await findDraft(project.id);
  if (existing) {
    return {
      kind: "draft-exists",
      version: existing.version,
      author: await otherAuthorOf(existing, authorId),
    };
  }

  // A parent must be an existing version; empty creation (null) is the only
  // option for a project with no versions and starts the first site.
  let parentToken: string | null = null;
  let parentVersion: number | null = null;
  let parentId: string | null = null;
  // The draft is the same kind of version as its parent, so a future server-side
  // build inherits its site root for free; today only editable parents get here.
  let parentSiteRoot = "";
  if (fromVersionNumber !== null) {
    const parent = await findVersionByNumber(project.id, fromVersionNumber);
    if (!parent) return { kind: "no-such-version" };
    if (needsExternalBuild(parent.siteRoot)) {
      return { kind: "parent-needs-external-build", version: parent.version };
    }
    parentToken = parent.token;
    parentVersion = parent.version;
    parentId = parent.id;
    parentSiteRoot = parent.siteRoot;
  }

  let draftId: string;
  let draftToken: string;
  let draftVersion: number;
  try {
    const draft = await createDraft(project.id, parentId, parentSiteRoot, authorId);
    draftId = draft.id;
    draftToken = draft.token;
    draftVersion = draft.version;
  } catch (e: unknown) {
    // A lost race on the one-draft index: another client created the draft
    // between our check and insert — report the draft that won.
    if (isUniqueViolation(e)) {
      const winner = await findDraft(project.id);
      if (winner) {
        return {
          kind: "draft-exists",
          version: winner.version,
          author: await otherAuthorOf(winner, authorId),
        };
      }
    }
    throw e;
  }

  // Copy the parent's files into the draft's own prefix so it starts as an exact
  // copy (binaries included); an empty draft skips this. On failure, undo the
  // row so history never lists a draft without its starting files.
  if (parentToken !== null) {
    try {
      const s3 = getS3Config();
      const sites = getS3Client(s3, s3.S3_BUCKET);
      const sources = getS3Client(s3, s3.S3_SOURCES_BUCKET);
      const from = versionPrefix(project.slug, parentToken);
      const to = versionPrefix(project.slug, draftToken);
      await copyPrefix(sites, from, to);
      await copyPrefix(sources, from, to);
    } catch (e: unknown) {
      logger.error("draft.copy_failed", {
        projectId: project.id,
        error: e instanceof Error ? e.message : String(e),
      });
      await undoDraftRow(project, draftId, draftToken, "create_rollback");
      return { kind: "storage-failed" };
    }
  }

  // The project's threads come to the draft by themselves; only their pins are its
  // own. A copy starts with the pins of the version it copies — same
  // files, same elements — and whatever that version had no place for yet, like an
  // empty draft's every thread, is searched for here. Neither step refuses the
  // draft: a failure leaves those threads unplaced until the draft is next read.
  if (parentId !== null) {
    try {
      await copyPlaces(parentId, draftId);
    } catch (e: unknown) {
      logger.warn("draft.copy_places_failed", {
        projectId: project.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  await settlePlaces(placedVersion(project, { projectId: project.id, id: draftId, token: draftToken }), true);

  return {
    kind: "created",
    version: draftVersion,
    previewUrl: previewUrlFor(draftToken),
    fromVersion: parentVersion,
  };
}

// Everything publishing one resolved draft can end in; the set is closed so a new
// failure mode forces the caller to word it. Resolving the version is the caller's
// own step, so "no such version" is not in here.
export type PublishTargetOutcome =
  | {
      kind: "published";
      url: string;
      previewUrl: string;
      version: number;
      // How the published draft had been filled — uploaded folders or file-by-file
      // edits. Only the product event reads it.
      fromPackage: boolean;
      warnings: DroppedFile[];
      // Links from the address root, on an instance of one address only.
      rootLinks: RootLink[];
    }
  | { kind: "rejected"; violations: Violation[] }
  | { kind: "not-a-draft" }
  | { kind: "already-published" }
  | { kind: "storage-failed" }
  | { kind: "activate-failed" }
  // The assembled draft does not fit the space one version may take; the
  // draft itself is left as it is, so it can be trimmed and retried.
  | { kind: "over-space"; message: string };

/** The same, for a caller that names the version and may name a missing one. */
export type PublishDraftOutcome = PublishTargetOutcome | { kind: "no-such-version" };

/**
 * Publish one draft: validate the assembled package the same way every
 * surface does, copy it over the live site, point the address at it and flip the
 * status. This is the only moment the project address changes what it serves, and
 * it is asked for on its own — never as the tail of an edit. A blocking violation
 * leaves the draft untouched, address and remarks included, so it can be fixed and
 * published again. The status flip is last, so any earlier failure leaves a
 * still-draft version that a retry re-runs idempotently.
 */
export async function publishDraftTarget(
  project: Project,
  target: VersionRow,
  description: string | null,
): Promise<PublishTargetOutcome> {
  // A draft is published holding its lease: a send to its upload address
  // is then either wholly in the published version or wholly not.
  if (target.status !== "draft") return publishTarget(project, target, description);
  return underDraftLease(target.id, () => publishTarget(project, target, description));
}

/** The publish itself, once no send is putting files into the draft. */
async function publishTarget(
  project: Project,
  target: VersionRow,
  description: string | null,
): Promise<PublishTargetOutcome> {
  // What the version IS comes first: a number that is not a draft is answered for
  // that, not for a build question it never raised.
  if (target.status !== "draft") {
    // A published number is not a draft; the active one is "already published".
    return target.id === project.activePublicationId
      ? { kind: "already-published" }
      : { kind: "not-a-draft" };
  }
  // The package as it was handed over, not just its sources: a version built
  // elsewhere keeps its site in the served bucket, and validation judges
  // the whole thing.
  let entries: Record<string, Uint8Array>;
  try {
    entries = await collectVersionPackage(versionTarget(project, target));
  } catch (e: unknown) {
    // A read that still fails after its retries is a storage failure like the sync
    // below, not a raw storage message handed to the caller.
    logger.error("publish_draft.read_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "storage-failed" };
  }
  const verdict = checkPackage(entries, target.siteRoot);
  if (verdict.kind !== "ok") {
    // A refused publish is an outcome the project card has to show:
    // it is its own attempt, separate from the upload that filled the draft, and an
    // owner who was told "not published" must not read "last publish: success".
    await recordOutcome(
      project.id,
      "rejected",
      verdict.kind === "rejected" ? rejectionReason(verdict.violations) : verdict.message,
    );
    return verdict;
  }

  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  try {
    // Lay the draft's served build over the live copy — same live-copy contract
    // as rollback, so the surfaces don't diverge.
    await syncPrefix(sites, versionPrefix(project.slug, target.token), currentPrefix(project.slug));
  } catch (e: unknown) {
    logger.error("publish_draft.storage_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "storage-failed" };
  }

  try {
    await setActivePublication(project.id, target.id);
    await markVersionPublished(target.id, description, verdict.storedBytes);
  } catch (e: unknown) {
    logger.error("publish_draft.activate_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "activate-failed" };
  }

  return {
    kind: "published",
    url: projectRoot(project.slug),
    previewUrl: previewUrlFor(target.token),
    version: target.version,
    fromPackage: target.fromPackage,
    warnings: verdict.dropped,
    rootLinks: isOneAddressInstance() ? findRootLinks(entries) : [],
  };
}

/** Publish a draft addressed by its display number — the agent's way in. */
export async function publishDraftVersion(
  project: Project,
  versionNumber: number,
  description: string | null,
): Promise<PublishDraftOutcome> {
  const target = await findVersionByNumber(project.id, versionNumber);
  if (!target) return { kind: "no-such-version" };
  return await publishDraftTarget(project, target, description);
}

// Everything deleting one resolved version can end in; resolving it is the caller's
// own step, so "no such version" is not in here.
export type DeleteTargetOutcome =
  | { kind: "deleted"; version: number; wasDraft: boolean }
  | { kind: "active" }
  | { kind: "failed" };

/** The same, for a caller that names the version and may name a missing one. */
export type DeleteVersionOutcome = DeleteTargetOutcome | { kind: "no-such-version" };

/**
 * Delete one version: a draft discards uncommitted work and the remarks
 * left on it, a published non-active version leaves history. The active version is
 * refused while active — roll back to another first. Numbers are never reused, so a
 * gap stays; children created from this one lose their "created from" mark (the
 * parent reference is cleared at the database level).
 */
export async function deleteVersionRow(
  project: Project,
  target: VersionRow,
): Promise<DeleteTargetOutcome> {
  if (target.id === project.activePublicationId) return { kind: "active" };
  // A draft is discarded holding its lease, so a send never writes into
  // a prefix that is being dropped.
  if (target.status !== "draft") return deleteTarget(project, target);
  return underDraftLease(target.id, () => deleteTarget(project, target));
}

/** The removal itself, once no send is putting files into the draft. */
async function deleteTarget(project: Project, target: VersionRow): Promise<DeleteTargetOutcome> {
  try {
    // The row is the authoritative record: once gone, the version leaves history
    // and its address no longer resolves. Storage cleanup is best-effort.
    await deletePublication(target.id);
    // A published version leaves its address behind as "this version was deleted"; a
    // discarded draft answers as it always has.
    if (target.status !== "draft") await recordDeletedVersion(project.id, target.token);
  } catch (e: unknown) {
    logger.error("delete_version.row_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "failed" };
  }
  await bestEffortDropVersion(project, target.token, "delete_version");
  return { kind: "deleted", version: target.version, wasDraft: target.status === "draft" };
}

/** Delete a version addressed by its display number — the agent's way in. */
export async function deleteVersionByNumber(
  project: Project,
  versionNumber: number,
): Promise<DeleteVersionOutcome> {
  const target = await findVersionByNumber(project.id, versionNumber);
  if (!target) return { kind: "no-such-version" };
  return await deleteVersionRow(project, target);
}

/**
 * Undo a draft row whose starting content never landed, then drop whatever bytes
 * did: history must never list a draft without files, and an address that opens
 * onto half a site is worse than one that does not open at all.
 */
export async function undoDraftRow(
  project: Project,
  draftId: string,
  token: string,
  context: string,
): Promise<void> {
  try {
    await deletePublication(draftId);
  } catch (cleanup: unknown) {
    logger.error(`${context}.rollback_row_failed`, {
      projectId: project.id,
      publicationId: draftId,
      error: cleanup instanceof Error ? cleanup.message : String(cleanup),
    });
  }
  await bestEffortDropVersion(project, token, context);
}

/**
 * Best-effort removal of a version's stored files from both buckets. A failure
 * only leaves orphaned bytes (no row references them, the address can't resolve
 * them), so it is logged, not surfaced — used by delete and create-rollback.
 */
async function bestEffortDropVersion(
  project: Project,
  token: string,
  context: string,
): Promise<void> {
  try {
    const s3 = getS3Config();
    const prefix = versionPrefix(project.slug, token);
    await deleteByPrefix(getS3Client(s3, s3.S3_BUCKET), prefix);
    await deleteByPrefix(getS3Client(s3, s3.S3_SOURCES_BUCKET), prefix);
  } catch (e: unknown) {
    logger.warn(`${context}.storage_cleanup_failed`, {
      projectId: project.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
