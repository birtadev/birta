// Filling the project's draft from folders uploaded off the machine that holds them — the
// one way in for a connection with access to the owner's files.
// Nothing here makes a site live: the draft lifecycle it feeds lives in
// lib/publish/draft.ts, and publishing is a separate act on the draft it leaves.

import type { DroppedFile, Violation } from "@/lib/validation";

import { getS3Config } from "@/lib/config";
import { isUniqueViolation } from "@/lib/db/errors";
import { logger } from "@/lib/logger";
import {
  activeVersion,
  createDraft,
  findDraft,
  refillDraft,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import {
  loadPages,
  pagesFromFiles,
  placedVersion,
  placeOnDraftChange,
  settlePlaces,
  type PageChange,
} from "@/lib/review/relocate";
import { getS3Client, planUploads, replacePrefix, versionPrefix } from "@/lib/s3";

import { underDraftLease } from "@/lib/uploads/repo";

import { otherAuthorOf, previewUrlFor, undoDraftRow } from "./draft";
import { checkPackage, recordOutcome, rejectionReason } from "./validate";

/** Every page the upload leaves or takes away, against what it replaces. */
function uploadedChanges(
  before: Map<string, string | null> | null,
  servable: Record<string, Uint8Array>,
): Map<string, PageChange> {
  const changes = new Map<string, PageChange>();
  for (const [file, text] of pagesFromFiles(servable)) changes.set(file, { text });
  for (const file of before?.keys() ?? []) if (!changes.has(file)) changes.set(file, { text: null });
  return changes;
}

/**
 * Run a write once more before giving up. Used for the row update that has to land
 * after the bytes did: a blip there leaves the row describing the layout from before
 * this upload, which blocks the draft's publish until the next upload sets both
 * halves together — one retry is what keeps a momentary blip from costing that.
 */
async function withOneRetry(write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (first: unknown) {
    logger.warn("upload_draft.record_retry", {
      error: first instanceof Error ? first.message : String(first),
    });
    await write();
  }
}

// Every surface maps these; the upload either leaves the draft holding exactly
// what was sent, or leaves it exactly as it was.
export type UploadDraftOutcome =
  | {
      kind: "stored";
      version: number;
      previewUrl: string;
      // Whether this call started the draft or replaced the content of one that
      // was already open — what decides how the answer describes it.
      created: boolean;
      // Who left the open draft, when that is someone other than the caller; the upload
      // goes through either way.
      author: string | null;
      warnings: DroppedFile[];
    }
  | { kind: "rejected"; violations: Violation[] }
  | { kind: "over-space"; message: string }
  | { kind: "record-failed" }
  | { kind: "storage-failed" };

/**
 * Fill the project's draft from folders uploaded off the machine that holds them. Creates
 * the draft when there is none, and otherwise REPLACES the open one's content whole — its
 * number, its address and the remarks left on it stay, which is what lets the owner keep
 * the one page open through round after round of edits. Edits made from a chat are
 * replaced along with everything else: the upload states the draft's content, it does not
 * merge with it.
 *
 * The live site is never touched here; that only happens when the draft is
 * published.
 */
export async function uploadDraftPackage(
  project: Project,
  entries: Record<string, Uint8Array>,
  siteRoot: string,
  description: string | null,
  authorId: string,
): Promise<UploadDraftOutcome> {
  const verdict = checkPackage(entries, siteRoot);
  if (verdict.kind === "over-space") {
    await recordOutcome(project.id, "rejected", verdict.message);
    return verdict;
  }
  if (verdict.kind === "rejected") {
    await recordOutcome(project.id, "rejected", rejectionReason(verdict.violations));
    return verdict;
  }

  const existing = await findDraft(project.id);
  // Read before the row is touched: after refillDraft the author is still the
  // original one, but the caller's own answer is easier to read next to the fact
  // that this call created nothing.
  let author = existing === null ? null : await otherAuthorOf(existing, authorId);

  let draft: VersionRow | null = existing;
  // Whether this call is what opened the draft: it decides both how the answer is
  // worded and whether a storage failure may undo the row.
  let created = false;
  if (draft === null) {
    try {
      draft = await createDraft(project.id, null, siteRoot, authorId);
      created = true;
    } catch (e: unknown) {
      // A lost race on the one-draft index: another client opened the draft between
      // the lookup and the insert. Its content is about to be replaced anyway, so
      // continue into it rather than refusing an upload nothing is wrong with.
      const winner = isUniqueViolation(e) ? await findDraft(project.id) : null;
      if (!winner) {
        logger.error("upload_draft.record_failed", {
          projectId: project.id,
          error: e instanceof Error ? e.message : String(e),
        });
        return { kind: "record-failed" };
      }
      draft = winner;
      // The race is exactly the case where "whose draft is this" is worth saying.
      author = await otherAuthorOf(winner, authorId);
    }
  }

  // What the uploaded pages replace, read before any of them is stored: the draft's
  // own pages, or — for a draft this upload opens — those of the version on the
  // project address, whose pins it starts from. Unreadable only means
  // the pins are searched for afresh.
  const live = created ? await activeVersion(project) : null;
  const base = created ? live : draft;
  let before: Map<string, string | null> | null = null;
  if (base !== null) {
    try {
      before = await loadPages(project.slug, base.token);
    } catch (e: unknown) {
      logger.warn("upload_draft.read_before_failed", {
        publicationId: base.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  try {
    const s3 = getS3Config();
    const sites = getS3Client(s3, s3.S3_BUCKET);
    const archive = getS3Client(s3, s3.S3_SOURCES_BUCKET);
    const prefix = versionPrefix(project.slug, draft.token);
    const target = draft;
    // Under the draft's lease: a send into this draft by upload address lands wholly
    // before or wholly after this replacement, never half-swept.
    await underDraftLease(target.id, async () => {
      // Both buckets are set to exactly what was uploaded: with no declared site root
      // the two sets are the same files, and reads always go to the sources
      // one. Stale keys go only after every write landed, so the draft's address never
      // serves a page whose asset has already been removed.
      await replacePrefix(sites, prefix, planUploads(verdict.servable, prefix));
      await replacePrefix(archive, prefix, planUploads(verdict.sources, prefix));
      // Inside the same guard as the writes, and after them: the row is what says
      // where the site sits inside this content, so writing it first would let a
      // half-written prefix be published as if it were whole. A failure here leaves an
      // already-open draft describing the layout BEFORE this upload, which blocks its
      // publish rather than corrupting it — and the answer this returns tells the
      // caller to upload again, which sets both halves together.
      await withOneRetry(() =>
        refillDraft(target.id, {
          siteRoot,
          description,
          bytes: verdict.storedBytes,
          // Who uploaded this content is who published it — the draft may
          // have been opened by somebody else, but none of what it holds is theirs now.
          authorId,
        }),
      );
    });
  } catch (e: unknown) {
    logger.error("upload_draft.storage_failed", {
      projectId: project.id,
      publicationId: draft.id,
      error: e instanceof Error ? e.message : String(e),
    });
    // A draft this call created has no content worth keeping, so it is undone and
    // the project is left with no draft at all. One that was already open keeps its
    // row: its number, address and remarks are the point of it, and the next upload
    // sets the content again.
    if (created) await undoDraftRow(project, draft.id, draft.token, "upload_rollback");
    return { kind: "storage-failed" };
  }

  // After the content stands, and apart from it: neither step throws, and a pin that
  // could not be worked out leaves its thread unplaced rather than the upload refused.
  const target = placedVersion(project, draft);
  if (base === null) await settlePlaces(target, true);
  else await placeOnDraftChange(target, base.id, before, uploadedChanges(before, verdict.servable));

  return {
    kind: "stored",
    version: draft.version,
    previewUrl: previewUrlFor(draft.token),
    created,
    author,
    warnings: verdict.dropped,
  };
}

