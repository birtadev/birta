import { events } from "@/extensions/events";
import type { OwnerChange } from "@/lib/extension-points/events";

/**
 * Report an action on a project as a change of its owner's account: only the owner
 * acting in it counts, so a participant's work is nobody's.
 */
export function noteProjectAction(actorId: string, projectOwnerId: string, change: OwnerChange): void {
  if (actorId !== projectOwnerId) return;
  events.ownerChanged(projectOwnerId, change);
}
