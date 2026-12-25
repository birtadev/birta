// Keeping a draft's review pins on their elements while the agent edits it file by
// file. Every file tool that changes a draft stores through here:
// the touched pages are read as they were, the change is stored, and the pins are
// carried along it. Nothing about the pins can refuse the edit — a place that could
// not be worked out leaves its thread unplaced until the next change or read.

import { siteRootPrefix } from "@/lib/validation";

import { logger } from "@/lib/logger";
import type { VersionTarget } from "@/lib/projects/files";
import type { Project, VersionRow } from "@/lib/projects/repo";
import type { TextHunk } from "@/lib/projects/text-edit";
import { isPagePath } from "@/lib/review/placement";
import { placedVersion, placeOnDraftChange, readPages, type PageChange } from "@/lib/review/relocate";

const decoder = new TextDecoder();

/** What one package file becomes: its new bytes (null when it goes) and, when the tool knows it, the exact edit. */
export interface FileChange {
  bytes: Uint8Array | null;
  hunks?: TextHunk[];
}

/** The draft a file tool resolved, as much of it as storing a change takes. */
export interface DraftTarget {
  project: Project;
  target: VersionRow;
  storage: VersionTarget;
}

/** A package path as the draft serves it, or null when it sits outside the site root. */
function servedPath(siteRoot: string, path: string): string | null {
  const root = siteRootPrefix(siteRoot);
  if (root === "") return path;
  return path.startsWith(root) ? path.slice(root.length) : null;
}

/**
 * Store one change of a draft's files and carry its pins along. `changes` maps each
 * package path the change touches to what it becomes. Never refuses: the change is
 * stored whatever happens to the pins.
 */
export async function storeDraftChange(
  draft: DraftTarget,
  changes: Map<string, FileChange>,
  store: () => Promise<void>,
): Promise<void> {
  const pages = new Map<string, PageChange>();
  for (const [path, change] of changes) {
    const served = servedPath(draft.storage.siteRoot, path);
    if (served === null || !isPagePath(served)) continue;
    pages.set(served, {
      text: change.bytes === null ? null : decoder.decode(change.bytes),
      hunks: change.hunks,
    });
  }

  // Unreadable pages only mean every pin on them is searched for afresh.
  let before: Map<string, string | null> | null = null;
  if (pages.size > 0) {
    try {
      before = await readPages(draft.storage.projectSlug, draft.storage.token, [...pages.keys()]);
    } catch (e: unknown) {
      logger.warn("draft_edit.read_before_failed", {
        publicationId: draft.target.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  await store();
  // Even a change to no page is a change of the draft: threads unplaced on it are
  // searched for again on every one.
  await placeOnDraftChange(placedVersion(draft.project, draft.target), draft.target.id, before, pages);
}
