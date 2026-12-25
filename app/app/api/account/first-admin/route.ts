import { NextResponse } from "next/server";

import { createFirstAdmin } from "@/lib/account/first-launch";
import { jsonObject } from "@/lib/request-body";

/** The first-launch screen's one action; not found once any account exists. */
export async function POST(req: Request): Promise<NextResponse> {
  const body = await jsonObject(req);
  if (body === null || typeof body.email !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "Bad request", code: "bad_request" }, { status: 400 });
  }
  const outcome = await createFirstAdmin(body.email, body.password);
  switch (outcome) {
    case "created":
      return NextResponse.json({ ok: true }, { status: 201 });
    case "closed":
      return NextResponse.json({ error: "Not found", code: outcome }, { status: 404 });
    case "bad_email":
    case "bad_password":
      return NextResponse.json({ error: "Bad request", code: outcome }, { status: 400 });
  }
}
