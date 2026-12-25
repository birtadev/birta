import { getS3Config } from "@/lib/config";
import { logger } from "@/lib/logger";
import { projectRoot } from "@/lib/site/addresses";
import {
  findVersionInHistory,
  setActivePublication,
  type Project,
} from "@/lib/projects/repo";
import { adoptPlaces } from "@/lib/review/relocate";
import { currentPrefix, getS3Client, syncPrefix, versionPrefix } from "@/lib/s3";

// Every surface maps these to its own response shape; the set is closed so a
// new failure mode forces every caller to decide its wording.
export type RollbackOutcome =
  | { kind: "rolled-back"; version: number; url: string }
  | { kind: "already-live" }
  | { kind: "no-such-version" }
  | { kind: "storage-failed" }
  | { kind: "activate-failed" };

/**
 * The one rollback pipeline every surface shares: resolve the
 * target within the visible history, sync its files over the live copy, flip
 * the active pointer. The target is named by its version number or by its token —
 * whichever the caller was handed.
 */
export async function performRollback(
  project: Project,
  versionRef: string,
): Promise<RollbackOutcome> {
  const target = await findVersionInHistory(
    project.id,
    project.activePublicationId,
    versionRef,
  );
  if (!target) return { kind: "no-such-version" };
  if (target.id === project.activePublicationId) return { kind: "already-live" };

  // Files first, pointer after: a storage failure leaves the previous version
  // both served and recorded as active.
  try {
    const s3 = getS3Config();
    const sites = getS3Client(s3, s3.S3_BUCKET);
    await syncPrefix(
      sites,
      versionPrefix(project.slug, target.token),
      currentPrefix(project.slug),
    );
  } catch (e: unknown) {
    logger.error("rollback.storage_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "storage-failed" };
  }

  try {
    await setActivePublication(project.id, target.id);
  } catch (e: unknown) {
    logger.error("rollback.activate_failed", {
      projectId: project.id,
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return { kind: "activate-failed" };
  }

  // The version back on the address is actual again: its pins lead.
  // Best effort — the rollback stands, and the threads keep looking for what they did.
  try {
    await adoptPlaces(target.id);
  } catch (e: unknown) {
    logger.warn("rollback.adopt_places_failed", {
      publicationId: target.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }

  return {
    kind: "rolled-back",
    version: target.version,
    url: projectRoot(project.slug),
  };
}
