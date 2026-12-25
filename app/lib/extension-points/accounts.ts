import type { SocialProvider } from "@/lib/auth-providers";

/** One completed sign-in, while its response can still carry cookies. */
export interface CompletedSignIn {
  userId: string;
  /** The provider whose callback brought the browser back; null for every other way in. */
  returnedFrom: SocialProvider | null;
  cookieHeader: string | null;
  /** Whether this stack's cookies are Secure. */
  secure: boolean;
  setCookie(name: string, value: string, options: SignInCookieOptions): void;
}

/** The cookie attributes a listener may set. */
export interface SignInCookieOptions {
  path: string;
  maxAge: number;
  sameSite: "lax";
  httpOnly?: boolean;
  secure?: boolean;
}

/** Who may open an account here, and what else happens around a sign-in. */
export interface AccountsExtension {
  /** Whether a person may open an account on their own, without an administrator. */
  selfSignUp: boolean;
  /** Called when the auth instance is built, so a broken setting fails at start. */
  checkConfig(): void;
  /** An account was just opened by its owner; the session waits for this. Must not throw. */
  registered(userId: string, cookieHeader: string | null): Promise<void>;
  /** A session row was just created. Neither awaited nor allowed to fail the sign-in. */
  sessionOpened(userId: string, cookieHeader: string | null, registered: boolean): void;
  /** The sign-in is complete and its response is being written. */
  completed(signIn: CompletedSignIn): void;
}
