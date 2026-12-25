// One send to a draft's upload address, from arrival to answer. The
// order matters: who the address is, whether it still takes a
// send, whether the draft is still editable by the person it was issued to, then the
// content — read under the version limit and the receive deadline, judged as a whole,
// judged file by file — and finally the write, under the draft's lease, after the
// same rights are checked once more.

import { isIgnored } from "@/lib/validation";

import { isBanned, isProjectBlocked } from "@/lib/admin/state";
import { ACCOUNT_BANNED, accountBannedText, PROJECT_BLOCKED, projectBlockedText } from "@/lib/admin/refusals";
import { getPublishConfig } from "@/lib/config";
import type { StoredUploadAnswer } from "@/lib/db/schema";
import { isRefusal, overFileLimitReason, packagePathProblem, resolveDraft, type Resolved } from "@/lib/mcp/draft-target";
import { VERSION_BYTES } from "@/lib/limits";
import { uploadStorageRefusal } from "@/lib/limits/refusals";
import { logger } from "@/lib/logger";
import { persistently } from "@/lib/s3";
import { agentActor, captureLimitHit } from "@/lib/product-events/events";

import {
  allRejectedText,
  excludedLine,
  refusedAnswer,
  repeatAnswer,
  writtenAnswer,
  type RejectedFile,
} from "./answer";
import { receiveBody } from "./body";
import { parseSend, type SendEntry } from "./parse";
import {
  claimUpload,
  findUploadByToken,
  markUploadUsed,
  RECEIVE_DEADLINE_MS,
  releaseUpload,
  touchUpload,
  withDraftLease,
  type UploadAddressRow,
} from "./repo";
import { writeSend, type GoodFile } from "./write";

// How long a send waits for a publish or discard of its draft to finish.
export const SEND_LEASE_WAIT_MS = 60_000;

// Tries to record an address as used, or give it back, before giving up and logging it.
const MARK_USED_ATTEMPTS = 3;

/** What the route answers with, and the address it answered for (for the call event). */
export interface UploadReply {
  answer: StoredUploadAnswer;
  address: UploadAddressRow;
}

type DraftCheck = { kind: "ok"; draft: Resolved } | { kind: "refused"; answer: StoredUploadAnswer };

/**
 * Whether the person the address was issued to may still change that draft — the same
 * checks, reasons and words a per-file edit gets in the same situation.
 */
async function checkDraft(address: UploadAddressRow): Promise<DraftCheck> {
  const refused = (reason: Parameters<typeof refusedAnswer>[0], text: string): DraftCheck => ({
    kind: "refused",
    answer: refusedAnswer(reason, address.version, text),
  });
  if (await isBanned(address.userId)) return refused(ACCOUNT_BANNED, accountBannedText());
  const resolved = await resolveDraft(address.userId, address.projectSlug, address.version);
  if (isRefusal(resolved)) return refused(resolved.reason, resolved.text);
  if (await isProjectBlocked(resolved.project)) return refused(PROJECT_BLOCKED, projectBlockedText());
  // The number now belongs to a different draft than the one the address was issued for.
  if (resolved.target.id !== address.publicationId) {
    return refused(
      "wrong_state",
      `The draft this address was issued for is gone. Ask for a new upload address for the current draft.`,
    );
  }
  return { kind: "ok", draft: resolved };
}

/** Record the answer that used the address up, and hand it back. */
async function spendAddress(address: UploadAddressRow, answer: StoredUploadAnswer): Promise<UploadReply> {
  await markUploadUsed(address.id, answer);
  return { answer, address };
}

/**
 * Give the address back (nothing was judged) and answer. A failure to release is
 * retried, then logged: the answer still goes out, and a mark left busy goes stale.
 */
async function giveBack(address: UploadAddressRow, answer: StoredUploadAnswer): Promise<UploadReply> {
  try {
    await persistently(() => releaseUpload(address.id), MARK_USED_ATTEMPTS);
  } catch (e: unknown) {
    logger.error("upload.release_failed", { uploadId: address.id, error: e instanceof Error ? e.message : String(e) });
  }
  return { answer, address };
}

/** The refusal for a send that never arrived whole: nothing judged, send again. */
function notReceived(version: number, why: "timeout" | "broken"): StoredUploadAnswer {
  const what = why === "timeout" ? "took longer than the time allowed to arrive" : "broke off on the way";
  return refusedAnswer(
    "failed",
    version,
    `The send ${what}; its content was not looked at and nothing was written. ` +
      "Send it again to the same upload address while it is valid.",
  );
}

/** Why one file of the send can't be written, or null when it can. */
function fileProblem(entry: SendEntry, siteRoot: string): string | null {
  if (entry.path === null) return "it was sent without a path";
  if (entry.symlink) return "that path can't be used: it is a link to another file";
  return packagePathProblem(entry.path, siteRoot) ?? overFileLimitReason(entry.bytes);
}

// What judging a send leads to: an answer that uses the address up, the space
// refusal (which also records the limit hit), or the files to write.
type Verdict =
  | { kind: "answer"; answer: StoredUploadAnswer }
  | { kind: "over-space" }
  | { kind: "write"; good: GoodFile[]; rejected: RejectedFile[]; excluded: string };

/**
 * Judge a received send. Returns the answer that uses the address up, or the good
 * files to write. Junk and secrets are left out before anything is counted.
 */
function judge(
  address: UploadAddressRow,
  draft: Resolved,
  entries: SendEntry[],
  duplicates: string[],
  allowance: number,
): Verdict {
  const version = address.version;
  const answer = (value: StoredUploadAnswer): Verdict => ({ kind: "answer", answer: value });
  if (entries.length === 0) return answer(refusedAnswer("validation_failed", version, "The send has no files."));
  if (duplicates.length > 0) {
    return answer(
      refusedAnswer(
        "validation_failed",
        version,
        `Nothing was written: more than one file of the send has the path ${duplicates.join(", ")}.`,
      ),
    );
  }
  const left = entries.flatMap((e) => (e.path !== null && isIgnored(e.path) ? [e.path] : []));
  const excluded = excludedLine(left);
  const counted = entries.filter((e) => e.path === null || !isIgnored(e.path));

  const { MAX_FILE_COUNT } = getPublishConfig();
  if (counted.length > MAX_FILE_COUNT) {
    return answer(
      refusedAnswer(
        "too_many",
        version,
        `Nothing was written: the send has ${counted.length} files, over the ${MAX_FILE_COUNT}-file limit of ` +
          "a package. Split it into several sends, each to a new upload address.",
        { excluded },
      ),
    );
  }
  const total = counted.reduce((sum, e) => sum + e.bytes.byteLength, 0);
  if (total > allowance) return { kind: "over-space" };

  const good: GoodFile[] = [];
  const rejected: RejectedFile[] = [];
  for (const entry of counted) {
    const problem = fileProblem(entry, draft.storage.siteRoot);
    if (entry.path !== null && problem === null) good.push({ path: entry.path, bytes: entry.bytes });
    else rejected.push({ path: entry.path ?? "", reason: problem ?? "it was sent without a path" });
  }
  if (good.length === 0) {
    return answer(
      refusedAnswer("validation_failed", version, allRejectedText(version, rejected, excluded), { rejected, excluded }),
    );
  }
  return { kind: "write", good, rejected, excluded };
}

/**
 * Take one send to the address `token` names. Null for an address that was never
 * issued: the route answers that without any answer fields and records no call.
 */
export async function receiveUpload(req: Request, token: string): Promise<UploadReply | null> {
  const address = await findUploadByToken(token);
  if (address === null) return null;
  const version = address.version;
  if (address.expiresAt.getTime() <= Date.now()) {
    const text = "This upload address has expired. Ask for a new one with get_upload_address.";
    return { answer: refusedAnswer("wrong_state", version, text), address };
  }
  if (address.state === "used" && address.result) return { answer: repeatAnswer(address.result), address };
  let claimedAt: Date | null;
  try {
    claimedAt = await claimUpload(address.id);
  } catch (e: unknown) {
    // Not taken, so nothing to give back: the address stays as it was.
    logger.error("upload.claim_failed", { uploadId: address.id, error: e instanceof Error ? e.message : String(e) });
    return { answer: failedToStore(version), address };
  }
  if (claimedAt === null) return { answer: busyAnswer(version), address };
  try {
    return await receiveClaimed(req, address, claimedAt);
  } catch (e: unknown) {
    // Whatever broke, the send was not taken: the address goes back and the draft is
    // as it was (the write phase restores itself before anything can throw past it).
    logger.error("upload.receive_failed", {
      uploadId: address.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return giveBack(address, failedToStore(version));
  }
}

/** The refusal for a second send while one is still being received. */
function busyAnswer(version: number): StoredUploadAnswer {
  const text = "Another send to this upload address is still being received. Wait for its answer.";
  return refusedAnswer("busy", version, text);
}

/** The refusal for a send whose files could not be stored: nothing kept, send again. */
function failedToStore(version: number): StoredUploadAnswer {
  return refusedAnswer(
    "failed",
    version,
    "Nothing was written: storing the files failed. The draft is unchanged; send again to the same upload address.",
  );
}

/** The rest of a send, once this request holds the address. */
async function receiveClaimed(req: Request, address: UploadAddressRow, claimedAt: Date): Promise<UploadReply> {
  const version = address.version;
  const first = await checkDraft(address);
  if (first.kind === "refused") return giveBack(address, first.answer);

  const allowance = VERSION_BYTES;
  const overSpace = async (): Promise<UploadReply> => {
    captureLimitHit(agentActor(address.userId), { limit: "project_storage" });
    const text = uploadStorageRefusal({ allowanceBytes: allowance });
    return spendAddress(address, refusedAnswer("limit", version, text));
  };

  const body = await receiveBody(req, allowance, RECEIVE_DEADLINE_MS);
  if (body.kind === "failed") return giveBack(address, notReceived(version, body.why));
  if (body.kind === "too-large") return overSpace();

  const parsed = await parseSend(body.bytes, body.contentType, allowance);
  if (parsed.kind === "too-large") return overSpace();
  if (parsed.kind === "unreadable") {
    const text =
      "Nothing was written: the send is neither files of a form nor a zip archive. " +
      "Send multipart/form-data with one part per file, or a zip with content-type application/zip.";
    return spendAddress(address, refusedAnswer("validation_failed", version, text));
  }

  const verdict = judge(address, first.draft, parsed.entries, parsed.duplicates, allowance);
  if (verdict.kind === "over-space") return overSpace();
  if (verdict.kind === "answer") return spendAddress(address, verdict.answer);

  // The lease wait and the write still lie ahead: renew the busy mark so a retry
  // can't take the address over as stale meanwhile. Lost already — another send has it.
  let mark = await touchUpload(address.id, claimedAt);
  if (mark === null) return { answer: busyAnswer(version), address };
  // Each lease renewal renews the busy mark too, so a long write or restore keeps it.
  const keepBusy = async (): Promise<void> => {
    if (mark === null) return;
    mark = await touchUpload(address.id, mark);
    if (mark === null) logger.warn("upload.busy_mark_lost", { uploadId: address.id });
  };

  // The write itself, holding the draft's lease so publish and discard see all or none.
  const leased = await withDraftLease(address.publicationId, SEND_LEASE_WAIT_MS, async () => {
    const again = await checkDraft(address);
    if (again.kind === "refused") return again.answer;
    return (await writeSend(again.draft, verdict.good)) ? "stored" : "failed";
  }, keepBusy);
  const failed = failedToStore(version);
  if (leased.kind === "timed-out") return giveBack(address, failed);
  const outcome = leased.value;
  if (outcome === "failed") return giveBack(address, failed);
  if (outcome !== "stored") return giveBack(address, outcome);
  const written = verdict.good.map((file) => ({ path: file.path, bytes: file.bytes.byteLength }));
  return spendStored(address, writtenAnswer(version, written, verdict.rejected, verdict.excluded));
}

/**
 * Use the address up once the files are in. The files stand whatever happens here, so
 * a failure to record that is logged, never turned into a "nothing was written" answer.
 * It is retried first: an address left busy is taken over once stale and could take a
 * second send within its lifetime.
 */
async function spendStored(address: UploadAddressRow, answer: StoredUploadAnswer): Promise<UploadReply> {
  try {
    await persistently(() => markUploadUsed(address.id, answer), MARK_USED_ATTEMPTS);
  } catch (e: unknown) {
    logger.error("upload.mark_used_failed", { uploadId: address.id, error: e instanceof Error ? e.message : String(e) });
  }
  return { answer, address };
}
