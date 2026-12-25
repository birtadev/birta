/** One visit to the sign-in screen, as the server sees it. */
export interface SignInVisit {
  params: Record<string, string | string[] | undefined>;
  /** Whether a chat is waiting for this sign-in to finish its connection. */
  oauth: boolean;
  /** The site address that bounced the reader here, already vetted; null on other visits. */
  siteTarget: string | null;
  /** Whether the visit came back from a provider that did not sign the person in. */
  failed: boolean;
  /** One cookie of the request by name. */
  cookie(name: string): string | undefined;
}

/** What a version adds to the sign-in screen for one visit. */
export interface SignInEntry<FormExtras> {
  /** Where else a completed sign-in returns to, vetted; null for the usual places. */
  returnTo: string | null;
  /** Whether `returnTo` wins over the site address the visit came from. */
  overridesSite: boolean;
  /** Whether `returnTo` is a redirect endpoint that needs a full navigation. */
  leavesPanel: boolean;
  /** A sentence over the first step that says why the person is here. */
  note: React.ReactNode;
  /** What the browser half (extensions/sign-in-form) needs; plain data only. */
  form: FormExtras;
}

/** The browser half: what else runs around an attempt to sign in. */
export interface SignInFormHooks {
  /** An attempt starts, whichever way in. */
  starting(): void;
  /** The browser is about to leave for a provider. */
  leaving(): void;
  /** The provider was never reached; the person is still on this page. */
  stayed(): void;
  /** Signed in; the page is about to be left. */
  completed(): void;
  /** What stands at the foot of the address and password steps. */
  footer(pending: boolean): React.ReactNode;
}
