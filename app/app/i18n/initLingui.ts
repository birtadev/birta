import { setI18n } from "@lingui/react/server";

import { getI18nInstance } from "./appRouterI18n";
import type { Locale } from "@/lib/locale/locales";

/**
 * Must be called in every server page/layout that renders translated text:
 * soft navigations re-render only the changed segment, so the root layout's
 * setI18n call never runs for them.
 *
 * The language is always handed in. Public pages pass their segment's —
 * they are prepared ahead of any request, so this module must never read one; the
 * owner surfaces go through initOwnerLingui, which resolves the account's.
 */
export async function initLingui(locale: Locale): Promise<ReturnType<typeof getI18nInstance>> {
  const i18n = getI18nInstance(locale);
  setI18n(i18n);
  return i18n;
}
