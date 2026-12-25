import { NextResponse } from "next/server";

import { completePasswordSetup } from "@/lib/account/password-setup";
import { isBanned } from "@/lib/admin/state";
import { getAuth } from "@/lib/auth";
import { jsonObject } from "@/lib/request-body";

/**
 * The set-password screen's one action: the account that came in through
 * an invite link on a stack without mail writes its password. Session only, and only
 * while the account owes one — this is not a general way to change a password.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const session = await getAuth().api.getSession({ headers: req.headers });
  if (!session || (await isBanned(session.user.id))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await jsonObject(req);
  if (body === null || typeof body.password !== "string") {
    return NextResponse.json({ error: "Bad request", code: "bad_request" }, { status: 400 });
  }
  const outcome = await completePasswordSetup(session.user.id, body.password);
  switch (outcome.kind) {
    case "set":
      return NextResponse.json({ ok: true });
    case "bad_password":
      return NextResponse.json({ error: "Bad password", code: "bad_password" }, { status: 400 });
    case "not_needed":
      return NextResponse.json({ error: "Not found", code: "not_needed" }, { status: 404 });
  }
}
