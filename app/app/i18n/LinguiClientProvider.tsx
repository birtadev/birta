"use client";

import { type Messages, setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { useState } from "react";

interface Props {
  children: React.ReactNode;
  initialLocale: string;
  initialMessages: Messages;
}

/** Makes the i18n instance available to Client Components via React context. */
export function LinguiClientProvider({
  children,
  initialLocale,
  initialMessages,
}: Props): React.JSX.Element {
  // The I18n object is not serializable, so the client re-creates it from
  // the locale + messages passed down by the server.
  const [i18n] = useState(() =>
    setupI18n({
      locale: initialLocale,
      messages: { [initialLocale]: initialMessages },
    }),
  );

  return <I18nProvider i18n={i18n}>{children}</I18nProvider>;
}
