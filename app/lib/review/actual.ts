// Which versions of a project still take review writes: the one on the
// project address — after a rollback too — and the draft. Every other version is a
// past one, read as history.

import type { Project, VersionRow } from "@/lib/projects/repo";

/** Whether writes on this version are still accepted. */
export function isActualVersion(
  version: Pick<VersionRow, "id" | "status">,
  project: Pick<Project, "activePublicationId">,
): boolean {
  return version.status === "draft" || version.id === project.activePublicationId;
}
