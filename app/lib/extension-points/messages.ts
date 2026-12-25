import type { Messages } from "@lingui/core";

import type { Locale } from "@/lib/locale/locales";

/** Compiled strings a version adds, laid over the core's own, and every other language whole. */
export type MessagesExtension = Record<Locale, Messages>;
