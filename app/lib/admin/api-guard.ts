// The door of every admin API route: anyone who is not a signed-in,
// unbanned admin gets the same 404 as an address that does not exist.

import { NextResponse } from "next/server";

import { getAuth } from "@/lib/auth";

import { isAdmin, isBanned } from "./state";

/** The admin acting, named by email as the records keep them. */
export interface ActingAdmin {
  userId: string;
  email: string;
}

/** The 404 a non-admin gets from any admin address. */
export function notFound(): NextResponse {
  return NextResponse.json({ error: "not_found" }, { status: 404 });
}

/** The acting admin, or the 404 to answer with. */
export async function requireAdminApi(req: Request): Promise<ActingAdmin | NextResponse> {
  const session = await getAuth().api.getSession({ headers: req.headers });
  if (!session) return notFound();
  const userId = session.user.id;
  // A ban outweighs the admin mark.
  const [admin, banned] = await Promise.all([isAdmin(userId), isBanned(userId)]);
  if (!admin || banned) return notFound();
  return { userId, email: session.user.email };
}
