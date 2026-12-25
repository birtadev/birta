// What every surface checks before a set of files may be stored or published
// and how a refused attempt is recorded. There is no
// "publish a package in one call" path any more: a folder upload fills
// the project's draft and publishing is a separate act on that draft, so what the
// two share is exactly this — the package rules, the space one version may take, the one-line
// note, and the row that lets the project card show the last outcome.

import { validatePackage, type DroppedFile, type Violation } from "@/lib/validation";

import { getPublishConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import { VERSION_BYTES } from "@/lib/limits";
import { storageLimitRefusal } from "@/lib/limits/refusals";
import { recordPublication, type PublicationStatus } from "@/lib/projects/repo";

// A version note is one short line for the history list, not a changelog.
export const MAX_DESCRIPTION_CHARS = 200;

/** Reject a version note that wouldn't render as one short history line. */
export function checkDescription(value: string): string | null {
  if (value.length > MAX_DESCRIPTION_CHARS) {
    return `The description must be at most ${MAX_DESCRIPTION_CHARS} characters.`;
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return "The description must not contain line breaks or control characters.";
  }
  return null;
}

/** One-line reason from blocking violations, for the project's last-outcome record. */
export function rejectionReason(violations: Violation[]): string {
  return violations.map((v) => v.message).join("; ");
}

/**
 * Record an outcome without letting a recording failure change the verdict — a
 * stored draft stays stored, a rejection keeps its refusal. A DB blip here only
 * costs the card a stale last-outcome, which we log.
 */
export async function recordOutcome(
  projectId: string,
  status: PublicationStatus,
  detail?: string,
): Promise<void> {
  try {
    await recordPublication(projectId, status, detail);
  } catch (e: unknown) {
    logger.error("publish.record_failed", {
      projectId,
      status,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

// The closed set of verdicts on a set of files. Every caller maps them to its own
// wording, so a new failure mode forces a decision rather than falling through.
export type PackageVerdict =
  | {
      kind: "ok";
      servable: Record<string, Uint8Array>;
      sources: Record<string, Uint8Array>;
      dropped: DroppedFile[];
      storedBytes: number;
    }
  | { kind: "rejected"; violations: Violation[] }
  // Nothing about the site is wrong — it is bigger than the space one version may
  // take, so the answer names that limit.
  | { kind: "over-space"; message: string };

/**
 * Check a set of files against the package rules and the space one
 * project version may take. Shared by the folder upload and
 * by publishing a draft, so a draft assembled file by file can never get past what
 * the same bytes uploaded as folders would.
 */
export function checkPackage(
  entries: Record<string, Uint8Array>,
  siteRoot: string,
): PackageVerdict {
  const { MAX_FILE_BYTES, MAX_FILE_COUNT } = getPublishConfig();
  const allowance = VERSION_BYTES;
  const { blocking, dropped, servable, sources, storedBytes } = validatePackage(
    entries,
    { maxPackageBytes: allowance, maxFileBytes: MAX_FILE_BYTES, maxFileCount: MAX_FILE_COUNT },
    siteRoot,
  );

  // Over the space is answered as a limit, not as a broken package. Read from the
  // validation rather than from
  // the upload, because what a site costs is what is KEPT — a 40 MB video the
  // validator drops is not stored, so refusing for carrying one would be a lie the
  // client's own pre-check would contradict.
  if (blocking.some((violation) => violation.code === "package_too_large")) {
    return {
      kind: "over-space",
      message: storageLimitRefusal({
        sizeBytes: storedBytes,
        allowanceBytes: allowance,
      }),
    };
  }
  if (blocking.length > 0) return { kind: "rejected", violations: blocking };
  return { kind: "ok", servable, sources, dropped, storedBytes };
}
