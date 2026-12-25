// The identity providers this product can be configured with. Its own
// module because the sign-in screen, which runs in the browser, needs the names too,
// and the route rules beside them import server-side event code.

import { ownProvider } from "@/extensions/own-provider";

/** A third-party way in: Google, GitHub or the provider the stack describes. */
export type SocialProvider = "google" | "github" | typeof ownProvider.id;

/** Narrows whatever a request or a cookie names as its provider to one we know. */
export function socialProviderOf(value: unknown): SocialProvider | null {
  return value === "google" || value === "github" || value === ownProvider.id ? value : null;
}
