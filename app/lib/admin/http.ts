// Reading the admin API's bodies. Small and strict: a field of the wrong
// shape is a 400, never a guess.

import { NextResponse } from "next/server";

export { jsonObject } from "@/lib/request-body";

/** The 400 for a body the section's own forms never send. */
export function badRequest(code: string = "bad_request"): NextResponse {
  return NextResponse.json({ error: code, code }, { status: 400 });
}
