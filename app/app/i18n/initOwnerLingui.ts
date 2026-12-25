import { initLingui } from "./initLingui";
import type { getI18nInstance } from "./appRouterI18n";
import { appLocale } from "@/lib/locale/request";

/**
 * initLingui for the surfaces shown to one owner — the panel, sign-in and the agent
 * connection: the account's language, or the browser's before there is an account. Kept
 * apart from initLingui so nothing a public page imports reads the request.
 */
export async function initOwnerLingui(): Promise<ReturnType<typeof getI18nInstance>> {
  return initLingui(await appLocale());
}
