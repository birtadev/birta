// Putting a send's files into the draft so they appear together:
// the bytes each replaced path held are kept first, every file is written, and on any
// failure every path is put back — so a failed send leaves none of its files behind.
// Runs under the draft's lease, which is what keeps publish and discard from landing
// between the first write and the last.

import { logger } from "@/lib/logger";
import { storeDraftChange, type FileChange } from "@/lib/mcp/draft-placement";
import type { Resolved } from "@/lib/mcp/draft-target";
import {
  deleteVersionFile,
  readVersionBytes,
  servedCopyMatches,
  writeVersionFile,
  type VersionTarget,
} from "@/lib/projects/files";
import { markDraftEdited } from "@/lib/projects/repo";
import { persistently, runBounded, STORAGE_ATTEMPTS } from "@/lib/s3";

export interface GoodFile {
  path: string;
  bytes: Uint8Array;
}

// Storage throttles bursts (a send may hold up to the file-count limit), so each
// file operation is retried with a growing pause instead of failing the whole send.
const WRITE_ATTEMPTS = STORAGE_ATTEMPTS;
// Putting old bytes back is what keeps a failed send from leaving part of itself, so it
// keeps trying for minutes (pauses capped at 5 s), outlasting a throttling window; the
// lease and the busy mark are renewed meanwhile.
const RESTORE_ATTEMPTS = 40;
// A send's own share of storage traffic: below the shared bound, so a send of many
// files does not by itself trip the storage's request-rate limit.
const SEND_CONCURRENCY = 8;

/**
 * Run every task to the end, bounded and retried, and report whether all succeeded.
 * Unlike a bare runBounded, a failure does not return early while other writes are
 * still in flight — a rollback started then would race them.
 */
async function settleAll(tasks: Array<() => Promise<void>>, attempts: number): Promise<boolean> {
  let ok = true;
  const guarded = tasks.map((task) => async () => {
    try {
      await persistently(task, attempts);
    } catch (e: unknown) {
      ok = false;
      logger.error("upload.write_task_failed", { error: e instanceof Error ? e.message : String(e) });
    }
  });
  await runBounded(guarded, SEND_CONCURRENCY);
  return ok;
}

/** Put every path back as it was before the send: old bytes rewritten, new files removed. */
async function restore(storage: VersionTarget, before: Map<string, Uint8Array | null>): Promise<void> {
  const ok = await settleAll(
    [...before].map(([path, old]) => async () => {
      if (old === null) await deleteVersionFile(storage, path);
      else await writeVersionFile(storage, path, old);
    }),
    RESTORE_ATTEMPTS,
  );
  if (!ok) logger.error("upload.restore_incomplete", { project: storage.projectSlug });
}

/**
 * Write a send's good files into the draft as one change; false when nothing was kept.
 * Files the draft already holds byte for byte are left alone: agents send a whole folder
 * for a one-file change. Both copies must match, so a resend still repairs a served copy
 * that an interrupted write left behind.
 */
export async function writeSend(draft: Resolved, files: GoodFile[]): Promise<boolean> {
  const storage = draft.storage;
  const before = new Map<string, Uint8Array | null>();
  const unchanged = new Set<string>();
  const snapped = await settleAll(
    files.map((file) => async () => {
      const old = await readVersionBytes(storage, file.path);
      before.set(file.path, old);
      if (old === null || Buffer.compare(old, file.bytes) !== 0) return;
      if (await servedCopyMatches(storage, file.path, file.bytes)) unchanged.add(file.path);
    }),
    WRITE_ATTEMPTS,
  );
  // Without the old bytes a failure could not be undone, so nothing is written.
  if (!snapped) return false;

  const changed = files.filter((file) => !unchanged.has(file.path));
  if (changed.length === 0) return true;

  const changes = new Map<string, FileChange>(changed.map((file) => [file.path, { bytes: file.bytes }]));
  // Once the files are in and the draft marked, the send stands: a failure in the
  // bookkeeping after it (re-placing remarks) is logged, never undone by a restore.
  let stored = false;
  try {
    await storeDraftChange(draft, changes, async () => {
      const written = await settleAll(
        changed.map((file) => () => writeVersionFile(storage, file.path, file.bytes)),
        WRITE_ATTEMPTS,
      );
      if (!written) throw new Error("a file of the send could not be stored");
      await markDraftEdited(draft.target.id);
      stored = true;
    });
    return true;
  } catch (e: unknown) {
    if (stored) {
      logger.error("upload.after_store_failed", {
        publicationId: draft.target.id,
        error: e instanceof Error ? e.message : String(e),
      });
      return true;
    }
    logger.error("upload.write_failed", {
      publicationId: draft.target.id,
      error: e instanceof Error ? e.message : String(e),
    });
    await restore(storage, new Map(changed.map((file) => [file.path, before.get(file.path) ?? null])));
    return false;
  }
}
