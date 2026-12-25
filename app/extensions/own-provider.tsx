import { KeyRound } from "lucide-react";

import type { OwnProvider } from "@/lib/extension-points/own-provider";
import type { Locale } from "@/lib/locale/locales";

/** Any provider may stand behind the settings, so the mark is a plain key. */
export const ownProvider = {
  id: "oauth",
  offered: (_locale: Locale) => true,
  Mark: () => <KeyRound aria-hidden data-icon="inline-start" />,
} as const satisfies OwnProvider;
