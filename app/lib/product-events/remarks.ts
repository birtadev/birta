import { events } from "@/extensions/events";
import type { Project } from "@/lib/projects/repo";
import type { ReviewViewer } from "@/lib/review/viewer";

import { captureRemarkCreated, type RemarkAuthorKind } from "./events";

/**
 * Who wrote a remark, in the three words the event carries: the
 * project's owner, a participant it is shared with, or a guest. A signed-in person
 * without access to the project reaches the version the way a guest does and counts
 * as one.
 */
export function remarkAuthorKind(project: Project, viewer: ReviewViewer): RemarkAuthorKind {
  if (viewer.kind !== "member") return "guest";
  return viewer.userId === project.userId ? "owner" : "participant";
}

/** A remark was just left on a version of `project`. Fire-and-forget. */
export function noteRemark(project: Project, viewer: ReviewViewer): void {
  captureRemarkCreated(project.userId, {
    projectId: project.id,
    author: remarkAuthorKind(project, viewer),
  });
  events.remarkLeft(project);
}
