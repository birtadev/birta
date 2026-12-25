import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { redirectIfBanned } from "@/lib/admin/panel-gate";
import { isAdmin } from "@/lib/admin/state";
import { getRequestSession } from "@/lib/auth-request";

/**
 * The door of every admin page: a non-admin gets the panel's own 404, as
 * for an address that does not exist; a banned admin gets the ban page.
 */
export async function requireAdmin(): Promise<{ userId: string; email: string }> {
  // Pages render in parallel with their layout, so the guard cannot be inherited.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  await redirectIfBanned(session.user.id);
  if (!(await isAdmin(session.user.id))) notFound();
  return { userId: session.user.id, email: session.user.email };
}
