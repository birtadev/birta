import type { Locale } from "@/lib/locale/locales";

/** How the provider the stack describes in OAUTH_SIGNIN_* is known and shown. Runs in the browser too. */
export interface OwnProvider {
  /** Its id in the callback address, the account link and events; changing it unlinks accounts. */
  id: string;
  /** Whether a screen in this language offers it. */
  offered(locale: Locale): boolean;
  /** The mark on its button, beside the name. */
  Mark(): React.JSX.Element;
}
