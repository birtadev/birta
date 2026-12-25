// One-shot storage move, run from the migration entrypoint.
//
// Once a published version's served files lived only in the sites
// bucket (under the old "the build is dist/" convention) and only a package with
// separate sources put anything in the sources bucket. Reads now always go to the
// sources bucket, so each version published as one set has to be copied there
// once — and a version that already has sources there was published with a
// separate build, which is exactly what site_root records now.
//
// Guarded by a marker row: a normal boot does nothing. Nothing is deleted, and
// the sites bucket (what the address and previews read) is not touched at all.

import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { getS3Config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { project, publication, storageBackfill } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import {
  contentTypeFor,
  getS3Client,
  listKeys,
  runBounded,
  S3_CONCURRENCY,
  versionPrefix,
} from "@/lib/s3";

// Written once the move has finished; its presence is what makes this a one-shot.
const TASK_NAME = "sources_bucket_038";

// The site root every earlier package with separate sources used: the convention
// was hard-coded, so this describes the stored layout exactly.
const LEGACY_SITE_ROOT = "dist";

export interface BackfillReport {
  // Versions whose files were copied into the sources bucket.
  moved: number;
  // Published versions that already had sources stored, so they are labelled as built.
  markedBuilt: number;
  // Versions with no stored files at all (an untouched draft) — nothing to do.
  skipped: number;
}

/**
 * Bring earlier versions in line with the storage layout, once. Returns null when
 * the task has already run. Copying is idempotent (same keys, same bytes), so an
 * interrupted run is simply repeated on the next start.
 */
export async function backfillSourcesBucket(db: Db): Promise<BackfillReport | null> {
  const done = await db
    .select()
    .from(storageBackfill)
    .where(eq(storageBackfill.name, TASK_NAME))
    .limit(1);
  if (done.length > 0) return null;

  // Only rows that own stored files: a rejected attempt has none, and a version
  // already carrying a site root was published after this change.
  const rows = await db
    .select({
      id: publication.id,
      status: publication.status,
      projectSlug: project.slug,
      token: publication.token,
    })
    .from(publication)
    .innerJoin(project, eq(publication.projectId, project.id))
    .where(
      and(
        eq(publication.siteRoot, ""),
        inArray(publication.status, ["success", "draft"]),
        isNotNull(publication.token),
      ),
    );

  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const sources = getS3Client(s3, s3.S3_SOURCES_BUCKET);
  const report: BackfillReport = { moved: 0, markedBuilt: 0, skipped: 0 };

  // Every row's classification is independent of every other row's — run the
  // LIST calls at the same bound the byte copy below uses, instead of one row's
  // listing waiting on the previous row's turn.
  const classified: Array<
    { kind: "built"; id: string } | { kind: "skip" } | { kind: "move"; keys: string[] }
  > = new Array(rows.length);
  await runBounded(
    rows.map((row, i) => async () => {
      if (row.token === null) {
        classified[i] = { kind: "skip" }; // narrowed by the query, kept for the type
        return;
      }
      const prefix = versionPrefix(row.projectSlug, row.token);
      const stored = await listKeys(sources, prefix);
      // Only a published version can be read as "built elsewhere": drafts exist
      // only on the online surface, and one could legitimately hold both served
      // files and stray non-dist files under the earlier split — labelling it
      // built would lock its author out of the draft they wrote in chat.
      if (stored.length > 0 && row.status === "success") {
        classified[i] = { kind: "built", id: row.id };
        return;
      }
      const served = await listKeys(sites, prefix);
      classified[i] = served.length === 0 ? { kind: "skip" } : { kind: "move", keys: served };
    }),
    S3_CONCURRENCY,
  );

  for (const c of classified) {
    if (c.kind === "built") {
      // Sources already stored → this version was published with a separate
      // build, so record that instead of letting the online surfaces edit a site
      // its sources no longer describe.
      await db.update(publication).set({ siteRoot: LEGACY_SITE_ROOT }).where(eq(publication.id, c.id));
      report.markedBuilt++;
    } else if (c.kind === "skip") {
      report.skipped++;
    }
  }

  // Bytes are read and written explicitly (not a storage-side copy): the two
  // buckets can be different endpoints, and the same key holds the same file.
  // Every file of every version-to-move is flattened into one bounded batch —
  // the same shape every other bulk storage operation in this codebase uses.
  const moving = classified.filter((c): c is { kind: "move"; keys: string[] } => c.kind === "move");
  await runBounded(
    moving.flatMap((c) =>
      c.keys.map((key) => async () => {
        const bytes = new Uint8Array(await sites.file(key).arrayBuffer());
        await sources.write(key, bytes, { type: contentTypeFor(key) });
      }),
    ),
    S3_CONCURRENCY,
  );
  report.moved = moving.length;

  await db.insert(storageBackfill).values({ name: TASK_NAME });
  logger.info("db.sources_backfill_complete", { ...report });
  return report;
}
