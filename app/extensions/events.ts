import type { EventsExtension } from "@/lib/extension-points/events";

/** Nobody outside the instance hears what happens on it. */
export const events: EventsExtension = {
  capture(): void {},
  ownerChanged(): void {},
  versionPublished(): void {},
  remarkLeft(): void {},
  async remarksRead(): Promise<void> {},
};
