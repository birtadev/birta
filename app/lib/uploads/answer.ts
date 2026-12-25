// The answer a send to an upload address gets. One JSON shape for
// every outcome, so an agent's script reads the same fields whatever happened: the
// reason is a code from a closed list, the text says it in a sentence.

import type { StoredUploadAnswer } from "@/lib/db/schema";
import type { DraftRefusalReason } from "@/lib/mcp/draft-target";

export type UploadReason =
  | DraftRefusalReason
  | "account_banned"
  | "project_blocked"
  | "validation_failed"
  | "failed"
  | "limit"
  | "too_many"
  | "busy";

export interface WrittenFile {
  path: string;
  bytes: number;
}

export interface RejectedFile {
  // Empty when the file was sent without a path.
  path: string;
  reason: string;
}

// A type alias, not an interface, so it is storable as the address's JSON result.
export type UploadAnswerBody = {
  refused: boolean;
  // Empty when nothing was refused.
  reason: UploadReason | "";
  version: number;
  written: WrittenFile[];
  rejected: RejectedFile[];
  // One summary line about the junk and secrets left out; empty when none were.
  excluded: string;
  // True when this answer replays the send that used the address up.
  repeat: boolean;
  text: string;
};

// HTTP status per reason: what a plain HTTP client branches on before it reads the body.
const STATUS: Record<UploadReason, number> = {
  no_such_project: 404,
  not_found: 404,
  role_too_low: 403,
  account_banned: 403,
  project_blocked: 403,
  wrong_state: 409,
  external_build: 409,
  busy: 409,
  validation_failed: 422,
  too_many: 413,
  limit: 413,
  failed: 503,
};

/** A send refused as a whole, with whatever per-file detail it already has. */
export function refusedAnswer(
  reason: UploadReason,
  version: number,
  text: string,
  detail: { rejected?: RejectedFile[]; excluded?: string } = {},
): StoredUploadAnswer {
  const body: UploadAnswerBody = {
    refused: true,
    reason,
    version,
    written: [],
    rejected: detail.rejected ?? [],
    excluded: detail.excluded ?? "",
    repeat: false,
    text,
  };
  return { status: STATUS[reason], body };
}

/** The one line naming junk and secrets left out of the send. */
export function excludedLine(paths: string[]): string {
  if (paths.length === 0) return "";
  const shown = paths.slice(0, 5).join(", ");
  const more = paths.length > 5 ? ` and ${paths.length - 5} more` : "";
  return `Left out ${paths.length} build/VCS junk or secret file(s), never stored: ${shown}${more}.`;
}

/** The sentence listing rejected files, for the answer's text. */
function rejectedSentence(rejected: RejectedFile[]): string {
  if (rejected.length === 0) return "";
  const each = rejected.map((r) => `${r.path === "" ? "(no path)" : r.path} — ${r.reason}`);
  return ` Not written: ${each.join("; ")}.`;
}

/** A send that put at least one file into the draft: not a refusal. */
export function writtenAnswer(
  version: number,
  written: WrittenFile[],
  rejected: RejectedFile[],
  excluded: string,
): StoredUploadAnswer {
  const files = written.map((w) => `${w.path} (${w.bytes} bytes)`).join(", ");
  const text =
    `Wrote ${written.length} file(s) into draft version ${version}: ${files}.` +
    rejectedSentence(rejected) +
    (excluded === "" ? "" : ` ${excluded}`);
  const body: UploadAnswerBody = {
    refused: false,
    reason: "",
    version,
    written,
    rejected,
    excluded,
    repeat: false,
    text,
  };
  return { status: 200, body };
}

/** A used address answering again: the first send's answer, marked as a repeat. */
export function repeatAnswer(stored: StoredUploadAnswer): StoredUploadAnswer {
  const text = typeof stored.body.text === "string" ? stored.body.text : "";
  return {
    status: stored.status,
    body: {
      ...stored.body,
      repeat: true,
      text:
        "This upload address was already used; this is the answer to that send, and nothing new " +
        `was read. Ask for a new address to send again. ${text}`,
    },
  };
}

/** Rejected files named in a refusal's sentence, for the all-rejected case. */
export function allRejectedText(version: number, rejected: RejectedFile[], excluded: string): string {
  const base = `Nothing was written into draft version ${version}: no file of the send passed the checks.`;
  return base + rejectedSentence(rejected) + (excluded === "" ? "" : ` ${excluded}`);
}
