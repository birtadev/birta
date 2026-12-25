import "server-only";

import { redirect } from "next/navigation";

import { needsPasswordSetup, SET_PASSWORD_PATH } from "@/lib/account/password-setup";

import { isBanned } from "./state";

/** Where a banned person is sent from every panel address. */
export const BANNED_PATH = "/banned";

/**
 * Send a banned account to the ban page. Called by every panel page, not only the
 * layout: the panel's layout is a root layout that soft navigation does not re-run,
 * so a page opened before the ban would otherwise keep rendering after it. The ban
 * page has its own root layout, so getting there is a full navigation.
 */
export async function redirectIfBanned(userId: string): Promise<void> {
  if (await isBanned(userId)) redirect(BANNED_PATH);
  // Same rule for an account that came in through an invite link on a stack without
  // mail and owes its password: nothing but the set-password screen.
  if (await needsPasswordSetup(userId)) redirect(SET_PASSWORD_PATH);
}
