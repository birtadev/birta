// Stand in for the panel session without losing the real auth module. A route
// resolves its caller (lib/owner.ts) from the session, and answering that by replacing
// the module with an empty object breaks every file loaded after this one, because
// module mocks are global to the whole run.

import { mock } from "bun:test";

import * as auth from "@/lib/auth";

// Snapshotted before any mock replaces it: restoring from the live namespace would
// re-register the active mock instead of the real module (same rule as mem-s3).
const realAuth = { ...auth };

/** Answer the session question with this user, or with "nobody is signed in". */
export function mockSession(userId: string | null, email = "u@example.com"): void {
  mock.module("@/lib/auth", () => ({
    ...realAuth,
    getAuth: () => ({
      api: {
        getSession: () => Promise.resolve(userId ? { user: { id: userId, email } } : null),
      },
    }),
  }));
}

/** Put the real auth module back (call in afterEach). */
export function restoreAuth(): void {
  mock.module("@/lib/auth", () => realAuth);
}
