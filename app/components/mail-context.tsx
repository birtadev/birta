"use client";

import { createContext, useContext } from "react";

// Whether this stack has mail, for the screens that would otherwise promise
// an email. Set once by the layout that reads the stack's settings; the default is the
// stack with mail, which is what every screen said before.
const MailContext = createContext(true);

/** Provide the stack's mail setting to the screens below. */
export function MailProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }): React.JSX.Element {
  return <MailContext.Provider value={enabled}>{children}</MailContext.Provider>;
}

/** Whether an email can be promised on this screen. */
export function useMailEnabled(): boolean {
  return useContext(MailContext);
}
