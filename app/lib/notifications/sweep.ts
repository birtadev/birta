// Closing the windows whose time is up.
//
// One pass: ask which (project, kind) has been waiting long enough, take each batch
// out of the queue, and send it. The taking is a DELETE ... RETURNING, so several
// machines sweeping at once share the work rather than duplicating it — whichever
// gets the rows sends them, and the others get nothing back and move on.
//
// Everything a message needs that is NOT the batch — the timings, the edition's brand
// — is read before the first claim. A batch is gone the moment it is claimed, so a
// stack that could never have rendered the message must fail while the queue is still
// intact rather than after it has eaten it.

import { getCompanyConfig, getNotificationConfig } from "@/lib/config";
import { errorMessage, logQuietly } from "@/lib/logger";

import { makeDeliverer } from "./deliver";
import { sendLeadsDigest, sendRemarksDigest, type DigestPass } from "./digest";
import { claimWindow, dueWindows, subjectIds, type DigestKind } from "./queue";
import { liveProject } from "./recipients";

/**
 * Send one claimed batch; false when nothing went out. The rows are already gone from
 * the queue by the time this runs, which is what "no retries, no delivery marks"
 * means in practice: a failure here costs one digest, and what is not lost is the
 * lead, the remark and the feed.
 */
async function sendBatch(
  projectId: string,
  kind: DigestKind,
  pass: DigestPass,
): Promise<boolean> {
  const batch = await claimWindow(projectId, kind);
  // Nothing came back: another machine's pass got this window first.
  if (batch.length === 0) return false;

  // Only now is the project worth a read. Deleted between the events arriving and the
  // window closing, its leads and remarks went with it — so the rows are taken anyway,
  // because leaving them would keep this window due for ever, and said out loud,
  // because a queue that empties itself without a word is the thing nobody can debug.
  const target = await liveProject(projectId);
  if (target === null) {
    logQuietly("info", "notifications.window_dropped", {
      project: projectId,
      kind,
      rows: batch.length,
    });
    return false;
  }

  const ids = subjectIds(batch, kind);
  // Whether anything was actually addressed, not merely whether a batch was claimed:
  // a window can close with nobody to tell — a lone owner answering their own remarks,
  // or a batch whose every subject has since been deleted.
  return kind === "lead"
    ? await sendLeadsDigest(target, ids, pass)
    : await sendRemarksDigest(target, ids, pass);
}

/**
 * One pass over the overdue windows, within `budgetMs`. Returns how many digests
 * actually went out, which is what a test asserts on and what the poller logs.
 *
 * Windows are sent one after another rather than all at once: a pass runs on a server
 * that is also answering requests, and a burst of concurrent sends would spend the
 * database pool and the mail provider's rate budget on a background job.
 */
export async function sweepDigests(budgetMs: number): Promise<number> {
  const startedAt = Date.now();
  const { NOTIFICATION_WINDOW_SECONDS } = getNotificationConfig();
  const due = await dueWindows(NOTIFICATION_WINDOW_SECONDS);
  // Asked first, so the overwhelmingly common tick — nothing due — costs one query and
  // stops. Nothing has been claimed at this point, so the checks below still happen
  // before anything can be lost.
  if (due.length === 0) return 0;

  // Built before the first claim, and that ordering is the point: a stack that cannot
  // name itself or address a message throws here, with its queue untouched.
  const pass: DigestPass = {
    productName: getCompanyConfig().COMPANY_PRODUCT_NAME,
    deliver: makeDeliverer(),
  };
  let sent = 0;
  for (const [index, window] of due.entries()) {
    // Checked between windows, and only between them. A window already claimed is not
    // abandoned half-sent: its rows are gone, so a recipient skipped here would never
    // be told at all — late is a worse answer than never only if you are not the one
    // who was skipped. So one window may carry a pass past its budget, and what bounds
    // THAT is the ceiling on passes in flight (lib/notifications/poller.ts).
    //
    // What is not taken now is still due, and goes out on the next pass.
    if (Date.now() - startedAt > budgetMs) {
      logQuietly("info", "notifications.sweep_deferred", {
        left: due.length - index,
        afterMs: Date.now() - startedAt,
      });
      break;
    }
    try {
      if (await sendBatch(window.projectId, window.kind, pass)) sent += 1;
    } catch (error: unknown) {
      // One project's digest failing must not end the pass for the others.
      logQuietly("error", "notifications.window_failed", {
        project: window.projectId,
        kind: window.kind,
        error: errorMessage(error),
      });
    }
  }
  return sent;
}
