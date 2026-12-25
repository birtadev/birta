// Resolve the acting owner (a user id) from a request, by admin session.

import { getAuth } from "@/lib/auth";
import type { OwnerSurface } from "@/lib/product-events/names";

/** Owner id from the admin session cookie, or null when not signed in. */
export async function ownerFromSession(req: Request): Promise<string | null> {
  const session = await getAuth().api.getSession({ headers: req.headers });
  return session ? session.user.id : null;
}

/** The owner AND the session row backing them: for anything that must outlive a redirect. */
export interface PanelSession {
  userId: string;
  sessionId: string;
}

/**
 * The admin session as both halves. Separate from ownerFromSession because almost
 * nothing needs the second one: the review handshake carries the session
 * id onto the version address so that signing out closes it there too, and the user
 * id alone cannot express that.
 *
 * Deliberately stricter than ownerFromSession: a session with no row of its own can
 * still say who is asking, which is all that one wants, but it cannot be the anchor
 * a version address hangs on — so this refuses it rather than issuing access that
 * nothing can later revoke.
 *
 * Nothing currently produces such a session (no cookie cache is configured), and if
 * one ever does, the sign-in page has to learn the same distinction: it sends an
 * already-signed-in owner straight on to whatever asked for them, and a target that
 * disagreed about what "signed in" means would send them back.
 */
export async function panelSession(req: Request): Promise<PanelSession | null> {
  const session = await getAuth().api.getSession({ headers: req.headers });
  if (!session) return null;
  // A session without its own row is not one this can be anchored to.
  const sessionId: unknown = session.session?.id;
  return typeof sessionId === "string" ? { userId: session.user.id, sessionId } : null;
}

/** The owner and the surface they act from, as product analytics labels an action. */
export interface ActingOwner {
  userId: string;
  surface: OwnerSurface;
}

/** The signed-in owner acting from the panel, or null when nobody is signed in. */
export async function resolveOwner(req: Request): Promise<ActingOwner | null> {
  const userId = await ownerFromSession(req);
  return userId === null ? null : { userId, surface: "panel" };
}

/** Owner id from the admin session; null when not signed in. */
export async function resolveOwnerId(req: Request): Promise<string | null> {
  return ownerFromSession(req);
}
