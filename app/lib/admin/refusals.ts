// The two refusals a ban and a block add to what an agent or the panel can be told.
// One wording per refusal on every surface: the panel's API and the online MCP
// answer with these sentences and these codes.

import { NextResponse } from "next/server";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { links } from "@/extensions/links";
import { refusalReasons } from "@/extensions/refusal-reasons";

import { isBanned } from "./state";

export const ACCOUNT_BANNED = "account_banned";
export const PROJECT_BLOCKED = "project_blocked";

/** Whom to turn to: the support address, or the instance's own administrator where there is none. */
function appealText(): string {
  const email = links.supportEmail();
  return email === null
    ? "If you believe this is a mistake, contact your administrator."
    : `If you believe this is a mistake, write to ${email}.`;
}

/** The ban page's text, which is what a banned account's agent is told. */
export function accountBannedText(): string {
  return `${getI18nInstance("en")._(refusalReasons.accountSuspended)} ${appealText()}`;
}

/** The project page's notice line, which is what an agent changing it is told. */
export function projectBlockedText(): string {
  return `${getI18nInstance("en")._(refusalReasons.projectBlocked)} ${appealText()}`;
}

/** The HTTP answer to a banned account's request; the action is not performed. */
export function accountBannedResponse(): NextResponse {
  return NextResponse.json({ error: accountBannedText(), code: ACCOUNT_BANNED }, { status: 403 });
}

/** The HTTP answer to a change of a blocked project. */
export function projectBlockedResponse(): NextResponse {
  return NextResponse.json({ error: projectBlockedText(), code: PROJECT_BLOCKED }, { status: 403 });
}

/**
 * The refusal for this caller when banned, or null to go on. Routes that resolve the
 * caller themselves call this right after; projectForRequest does it for the rest.
 */
export async function bannedRefusal(userId: string): Promise<NextResponse | null> {
  return (await isBanned(userId)) ? accountBannedResponse() : null;
}
