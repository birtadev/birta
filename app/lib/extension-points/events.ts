import type { ProductEvent } from "@/lib/product-events/capture";
import type { EventSurface } from "@/lib/product-events/names";
import type { Project } from "@/lib/projects/repo";

/** What happened to an owner's account or projects. */
export type OwnerChange =
  | { kind: "projects" }
  | { kind: "version" }
  | { kind: "publication" }
  | { kind: "agent"; client: string };

/**
 * Who listens to what happens in the product. No method throws or changes the
 * action it hears about: the person's work never depends on a listener.
 */
export interface EventsExtension {
  /** One product event with its labels. */
  capture(event: ProductEvent): void;
  /** Something changed on this owner's account. */
  ownerChanged(ownerId: string, change: OwnerChange): void;
  /** A version of the project just went live. */
  versionPublished(project: Project, surface: EventSurface): void;
  /** A remark was just left in the project. */
  remarkLeft(project: Project): void;
  /** An agent connection just read the project's remarks; its answer waits for this. */
  remarksRead(userId: string, clientId: string, projectId: string): Promise<void>;
}
