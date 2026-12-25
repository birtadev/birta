// Who may manage webhooks: a person signed in to the panel, and nobody
// else. A webhook sends project content to an address outside Birta, so these
// endpoints take the panel's session only — no agent connection, no token.

import { NextResponse } from "next/server";

import { isBanned } from "@/lib/admin/state";
import { getAuth } from "@/lib/auth";

import type { InputProblem } from "./store";

/** The signed-in account, or null. */
export async function sessionUser(req: Request): Promise<string | null> {
  const session = await getAuth().api.getSession({ headers: req.headers });
  // A banned account changes nothing; its panel shows only the ban page.
  if (!session || (await isBanned(session.user.id))) return null;
  return session.user.id;
}

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

const PROBLEM_TEXT: Record<InputProblem, string> = {
  bad_request: "The request is not a webhook.",
  name_required: "A webhook needs a name.",
  name_too_long: "The name is too long.",
  bad_url: "The address must be a public https:// URL.",
  bad_key: "The key must be a single line of plain characters.",
  no_events: "Pick at least one event.",
  no_agents: "Pick at least one agent.",
};

/** The refusal for input that is not a webhook; the code is what the window words. */
export function refused(problem: InputProblem): NextResponse {
  return NextResponse.json({ error: PROBLEM_TEXT[problem], code: problem }, { status: 400 });
}
