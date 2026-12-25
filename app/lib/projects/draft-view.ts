// The project's open draft as an agent reads it. Built in one place
// because two callers produce it — the online tools and the panel's draft card —
// and a draft described differently on the two would be the surface split leaking
// into what the owner is told.

import type { DraftEntry } from "@/lib/publish";


import { versionById, type VersionRow } from "./repo";
import { versionRoot } from "@/lib/site/addresses";

/**
 * Describe one draft: where its content came from, when it last changed and the
 * address the owner looks at it on. Its remarks are the project's and counted there.
 */
export async function draftEntryFor(
  draft: VersionRow,
  // Who opened it — only asked for in a shared project, so the caller
  // decides whether the question applies at all.
  author: string | null,
): Promise<DraftEntry> {
  // A parent reference is cleared when its version is deleted, so a set parentId
  // always resolves; the number is what a reader can act on, not the internal id.
  const parent = draft.parentId === null ? null : await versionById(draft.parentId);
  return {
    id: draft.token,
    number: draft.version,
    previewUrl: versionRoot(draft.token),
    description: draft.description,
    fromPackage: draft.fromPackage,
    fromVersion: parent?.version ?? null,
    author,
    editedAt: (draft.editedAt ?? draft.createdAt).toISOString(),
  };
}
