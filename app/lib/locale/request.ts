import "server-only";

import { headers } from "next/headers";

import { getRequestSession } from "@/lib/auth-request";

import type { Locale } from "./locales";
import { parseLocale } from "./locales";
import { pickBrowserLocale } from "./negotiate";

/**
 * Which language a request shown to one owner gets: the account's,
 * falling back to the browser before there is an account to ask.
 *
 * Pages that live for search never come here: their language is the segment of
 * the address they are prepared under (lib/locale/params).
 */

/** Language of the browser making this request; English when it asks for nothing we have. */
export async function browserLocale(): Promise<Locale> {
  return pickBrowserLocale((await headers()).get("accept-language"));
}

/**
 * Language stored on the signed-in account, or null when nobody is signed in.
 * The session lookup is the one already memoized per request (getRequestSession),
 * so asking here costs nothing on a page that reads the session anyway.
 */
export async function accountLocale(): Promise<Locale | null> {
  const session = await getRequestSession();
  // Narrowed rather than asserted: the language is an additional field on the user,
  // and Better Auth's inferred session type is built from the base columns only.
  const account: unknown = session?.user;
  if (typeof account !== "object" || account === null || !("locale" in account)) return null;
  const stored: unknown = account.locale;
  return typeof stored === "string" ? parseLocale(stored) : null;
}

/**
 * Language for a surface shown to one owner — the panel, sign-in, the review
 * widget: the account's language, or the browser's until there is an account.
 */
export async function appLocale(): Promise<Locale> {
  return (await accountLocale()) ?? (await browserLocale());
}
