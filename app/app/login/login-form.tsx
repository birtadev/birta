"use client";

import { panelPath } from "@/lib/panel/path";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

import { NO_SIGN_IN_EXTRAS, type SignInFormExtras, useSignInForm } from "@/extensions/sign-in-form";
import { authClient } from "@/lib/auth-client";
import type { ChatClient } from "@/lib/mcp/chat-client";
import { MCP_AUTHORIZE_PATH } from "@/lib/mcp/oauth-resume";
import { ownProvider } from "@/extensions/own-provider";
import type { SocialProvider } from "@/lib/auth-providers";
import { socialErrorReturnTo, type SocialSignInFailure } from "@/lib/auth-sign-in-error";
import { cn } from "@/lib/utils";

import { CodeStep } from "./code-step";
import { EmailStep } from "./email-step";
import { LOGIN_PATH, PASSWORD_LOGIN_PATH } from "./paths";
import { PasswordStep } from "./password-step";

/** The hydration flag never changes after mount, so there is nothing to subscribe to. */
function subscribeNever(): () => void {
  return () => {};
}

/**
 * How long a refusal says to wait. The body is read first — that is where the
 * per-address guards put the number, and it is the one part of a response that
 * survives whatever a proxy does to headers — then the headers the built-in IP
 * limiter sets. A minute when neither says: long enough to be a real pause, short
 * enough not to look like a lockout.
 */
function refusalRetryAfter(error: unknown, headers: Headers): number {
  const fromBody =
    typeof error === "object" && error !== null && "retryAfter" in error
      ? Number(error.retryAfter)
      : Number.NaN;
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
  const header = headers.get("X-Retry-After") ?? headers.get("Retry-After");
  const seconds = header === null ? 60 : Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60;
}

/** Which step an address opens the screen on; the code step is only reached from one. */
export type SignInStep = "email" | "password";

/**
 * Move the address onto the step now being shown, keeping everything the
 * address was carrying — the return the sign-in owes, a chat's pending authorize.
 *
 * Replaced, not pushed: the steps are one screen over one piece of state, so a step is
 * not a place to come Back to. The code step keeps the screen's own address — it is only ever reached from
 * the address step, and it cannot be opened cold.
 */
function markStepInAddress(step: SignInStep): void {
  const url = new URL(window.location.href);
  url.pathname = step === "password" ? PASSWORD_LOGIN_PATH : LOGIN_PATH;
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

/**
 * Three-step sign-in: email first, then the one-time code from the mailbox.
 * With oauthQuery set, a chat is waiting for consent and the form resumes its
 * OAuth flow. A safe returnTo names the page to go back to instead.
 *
 * `initialStep` is the step the address that opened the screen asks for.
 * From there the steps move inside the screen — the address typed travels with the
 * owner — and the browser's address is replaced to match, so what it shows and what
 * the card shows never disagree, and a reload lands on the step being looked at.
 */
export function LoginForm({
  initialStep = "email",
  oauthQuery = null,
  chat = null,
  returnTo = null,
  openingSite = false,
  leavesPanel = false,
  note = null,
  extras = NO_SIGN_IN_EXTRAS,
  googleEnabled = false,
  githubEnabled = false,
  ownProviderName = null,
  signInFailure = null,
  lastUsed = null,
  mailEnabled = true,
  registrationOpen = true,
}: {
  initialStep?: SignInStep;
  oauthQuery?: string | null;
  /** The chat behind oauthQuery, shown above the first step; null on other visits. */
  chat?: ChatClient | null;
  returnTo?: string | null;
  openingSite?: boolean;
  /** Whether returnTo is a redirect, not a page, so it needs the same full navigation a version does. */
  leavesPanel?: boolean;
  /** Why the person is here, when the version has something to say (extensions/sign-in). */
  note?: React.ReactNode;
  /** What the version adds around the sign-in (extensions/sign-in-form). */
  extras?: SignInFormExtras;
  googleEnabled?: boolean;
  githubEnabled?: boolean;
  /** What the stack's own provider is called; null when the screen does not offer it. */
  ownProviderName?: string | null;
  /** The provider sign-in this visit returns from having failed; the screen vets it. */
  signInFailure?: SocialSignInFailure | null;
  /** The provider this browser last completed a sign-in with. */
  lastUsed?: SocialProvider | null;
  /** Whether the stack has mail: without it, "Continue" leads to the password. */
  mailEnabled?: boolean;
  /** Whether a sign-in may make an account. */
  registrationOpen?: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [step, setStep] = useState<"email" | "code" | "password">(initialStep);
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const hooks = useSignInForm(extras);
  const [pending, setPending] = useState(false);
  /** The message for a provider sign-in that did not work out, in the screen's words. */
  function providerFailedMessage(provider: SocialProvider): string {
    // Without mail there is no code to fall back on.
    if (!mailEnabled) {
      if (provider === "github") return t`Could not sign in with GitHub. Please try again.`;
      if (provider === ownProvider.id) return t`Could not sign in with ${ownProviderName}. Please try again.`;
      return t`Could not sign in with Google. Please try again.`;
    }
    if (provider === "github") return t`Could not sign in with GitHub. Try again, or sign in with a code.`;
    if (provider === ownProvider.id) return t`Could not sign in with ${ownProviderName}. Try again, or sign in with a code.`;
    return t`Could not sign in with Google. Try again, or sign in with a code.`;
  }

  // A provider sign-in that did not work has no component state to come back to — the
  // browser left the page for it — so the message rides in on the address instead,
  // and the step it lands on is the first one, which is where a reload lands too.
  const [error, setError] = useState<string | null>(() => {
    if (signInFailure === null) return null;
    if (signInFailure.unverifiedEmail) {
      if (!mailEnabled) return t`Your GitHub account has no verified primary email. Verify it on GitHub.`;
      return t`Your GitHub account has no verified primary email. Verify it on GitHub, or sign in with a code.`;
    }
    return providerFailedMessage(signInFailure.provider);
  });
  const [retryAfter, setRetryAfter] = useState(0);
  const [passwordWait, setPasswordWait] = useState(0);
  // Until hydration attaches onSubmit, a click would fall back to the native
  // GET submit (page reload to /login?); keep the button disabled before that.
  // Server snapshot is false, client snapshot is true → flips exactly at hydration.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );

  // Tick the resend countdown shown after hitting the send-frequency limit.
  useEffect(() => {
    if (retryAfter <= 0) return;
    const timer = setTimeout(() => setRetryAfter((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);

  // The password step's own countdown, ticked separately because the two budgets are
  // separate: running out of password tries does not hold back a request for a code.
  useEffect(() => {
    if (passwordWait <= 0) return;
    const timer = setTimeout(() => setPasswordWait((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [passwordWait]);

  async function sendCode(): Promise<void> {
    setPending(true);
    setError(null);
    hooks.starting();
    // finally: HTTP errors land in onError, but a rejected fetch (network down,
    // aborted) would otherwise skip setPending and freeze the button forever.
    try {
      await authClient.emailOtp.sendVerificationOtp(
        { email, type: "sign-in" },
        {
          onSuccess: () => {
            setOtp("");
            setStep("code");
          },
          onError: (ctx) => {
            if (ctx.response.status === 429) {
              setRetryAfter(refusalRetryAfter(ctx.error, ctx.response.headers));
              setError(t`Too many code requests for now.`);
              return;
            }
            setError(t`We could not send the code. Please try again.`);
          },
        },
      );
    } finally {
      setPending(false);
    }
  }

  /** Top-level navigation re-runs authorize with the fresh session and lands on the chat's callback. */
  function finishOAuth(): void {
    // Non-null: callers gate on oauthQuery before reaching this.
    window.location.assign(`${MCP_AUTHORIZE_PATH}?${oauthQuery ?? ""}`);
  }

  /**
   * Where a completed sign-in leaves the owner — the same endings whichever way
   * in they took: the chat's consent, the version gate, or the panel.
   */
  function finishSignIn(): void {
    // Here rather than at each call site, so the code step and the password step are
    // both covered once.
    hooks.completed();
    if (oauthQuery !== null) {
      finishOAuth();
      return;
    }
    // The version gate is a redirect endpoint on this origin, not a page the router
    // can render — leave with a full navigation so it can hand the browser on to the
    // version's own host.
    if ((openingSite || leavesPanel) && returnTo) {
      window.location.assign(returnTo);
      return;
    }
    router.push(returnTo ?? panelPath());
    router.refresh();
  }

  /**
   * Where a provider is told to bring the browser back on success. The same destinations
   * `finishSignIn` picks, except that the session is already set by the time the
   * browser arrives, so there is no form left to run and each one has to be an
   * address.
   */
  function providerCallbackUrl(): string {
    if (oauthQuery !== null) return `${MCP_AUTHORIZE_PATH}?${oauthQuery}`;
    return returnTo ?? panelPath();
  }

  /** Leave for a provider; every one of them starts and fails the same way. */
  async function signInWithProvider(provider: SocialProvider): Promise<void> {
    setPending(true);
    setError(null);
    hooks.starting();
    hooks.leaving();
    // The departure that was marked above has to be taken back by every ending that
    // leaves the owner on this page, not only by the one the client reports: a
    // rejected call (the network went away mid-request) never reaches onError.
    const stayedHere = (): void => {
      setError(providerFailedMessage(provider));
      hooks.stayed();
    };
    try {
      await authClient.signIn.social(
        {
          provider,
          callbackURL: providerCallbackUrl(),
          errorCallbackURL: socialErrorReturnTo(window.location.href, provider),
        },
        // The provider was never reached — no redirect happened, so say so here rather
        // than through the return address nobody is going to come back from.
        { onError: stayedHere },
      );
    } catch (_error: unknown) {
      stayedHere();
    } finally {
      setPending(false);
    }
  }

  async function signInWithPassword(): Promise<void> {
    setPending(true);
    setError(null);
    hooks.starting();
    try {
      await authClient.signIn.email(
        { email, password },
        {
          // Same reason as the code step: with a chat waiting, the mcp plugin's
          // after-hook turns this response into a 302 carrying a single-use code.
          ...(oauthQuery !== null ? { redirect: "manual" as const } : {}),
          onSuccess: () => {
            finishSignIn();
          },
          onError: (ctx) => {
            if (oauthQuery !== null && ctx.response.status === 0) {
              // Same as the code step: the success path never runs here, so the
              // conversion has to be reported before leaving (PERF-001).
              hooks.completed();
              finishOAuth();
              return;
            }
            if (ctx.response.status === 429) {
              // Its own countdown, not the code's: a password step that has run out
              // of tries says nothing about whether a code may be asked for.
              setPasswordWait(refusalRetryAfter(ctx.error, ctx.response.headers));
              return;
            }
            // One message for every way the pair can fail — wrong password, an
            // account without one, no account at all — so the step never answers
            // "is there an account at this address?".
            setError(t`That email and password did not work.`);
          },
        },
      );
    } finally {
      setPending(false);
    }
  }

  async function signIn(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await authClient.signIn.emailOtp(
        { email, otp },
        {
          // In the OAuth case the mcp plugin's after-hook turns this response
          // into a 302 carrying a single-use code; letting fetch follow it
          // would burn the code off-screen, so surface it as opaque instead.
          ...(oauthQuery !== null ? { redirect: "manual" as const } : {}),
          onSuccess: () => {
            finishSignIn();
          },
          onError: (ctx) => {
            // redirect: "manual" reports the after-hook's 302 as an opaque
            // status-0 response — the session cookie is set, so proceed.
            if (oauthQuery !== null && ctx.response.status === 0) {
              // A signed-in owner arrives here, not in onSuccess, so `finishSignIn`
              // never runs and the conversion has to be reported here. The two
              // callbacks are alternatives for one request, so this cannot
              // double-count.
              hooks.completed();
              finishOAuth();
              return;
            }
            const code = ctx.error.code;
            if (code === "OTP_EXPIRED") {
              setError(t`That code has expired. Ask for a new one and try again.`);
            } else if (code === "TOO_MANY_ATTEMPTS") {
              setError(t`Too many tries with that code. Ask for a new one to continue.`);
            } else if (code === "INVALID_OTP") {
              setError(t`That code did not work. Check it and try again.`);
            } else {
              setError(t`Something went wrong. Please try again.`);
            }
          },
        },
      );
    } finally {
      setPending(false);
    }
  }

  /**
   * Typing in the address field. The password pause is counted by address on the
   * server, so it has to let go when the address changes — otherwise noticing a
   * typo after running the tries out would hold the corrected address too, on a
   * budget it never spent.
   */
  function typeEmail(value: string): void {
    setEmail(value);
    setPasswordWait(0);
  }

  /** Returns to the email field; the step change is what slides the form back. */
  function changeEmail(): void {
    setStep("email");
    setError(null);
  }

  /**
   * To the password step and back. The address is one piece of state for the whole
   * card, so it travels both ways on its own; what does not travel is the message —
   * it was about the step being left.
   */
  function goToPassword(): void {
    setStep("password");
    markStepInAddress("password");
    setPassword("");
    setError(null);
  }

  function goToCode(): void {
    setStep("email");
    markStepInAddress("email");
    setError(null);
  }

  const footer = step === "code" ? null : hooks.footer(pending);

  // No height transition on the form: its height is `auto` before and after the
  // swap, and interpolate-size only unlocks transitions where the specified
  // value itself changes between a keyword and a length. Content reflow at a
  // constant `height: auto` is not covered, so the utilities were dead weight.
  // The step swap is carried by the slide alone.
  return (
    // The steps take the middle of the screen and the version's footer its foot: it applies to
    // every way in, so it sits under all of them rather than inside one.
    <div className="flex w-full flex-1 flex-col items-center">
      <div className="flex w-full max-w-[23.75rem] flex-1 flex-col justify-center">
        {/* Keyed on `step` so React mounts a fresh node and @starting-style fires.
          The direction is derived from the step itself rather than tracked: the two
          steps past the address are only ever reached going forward and "email" only
          by coming back, so the step carries the same information a previous-value ref
          would. No card around it: the page is the surface, and the steps sit on it
          as one narrow column. */}
        <div
          key={step}
          className={cn(
            "flex flex-col gap-6 transition-[opacity,translate] duration-200 ease-out-quint starting:opacity-0",
            step === "email"
              ? "motion-safe:starting:-translate-x-2"
              : "motion-safe:starting:translate-x-2",
          )}
        >
          {step === "email" && (
            <EmailStep
              chat={oauthQuery === null ? null : (chat ?? { name: "", mark: null })}
              openingSite={openingSite}
              note={note}
              googleEnabled={googleEnabled}
              githubEnabled={githubEnabled}
              ownProviderName={ownProviderName}
              lastUsed={lastUsed}
              email={email}
              error={error}
              retryAfter={retryAfter}
              pending={pending}
              hydrated={hydrated}
              setEmail={typeEmail}
              // Without mail "Continue" opens the password step for this address.
              sendCode={mailEnabled ? sendCode : async () => goToPassword()}
              signInWithProvider={signInWithProvider}
              goToPassword={mailEnabled ? goToPassword : null}
              registrationOpen={registrationOpen}
            />
          )}
          {step === "code" && (
            <CodeStep
              email={email}
              otp={otp}
              error={error}
              retryAfter={retryAfter}
              pending={pending}
              setOtp={setOtp}
              signIn={signIn}
              sendCode={sendCode}
              changeEmail={changeEmail}
            />
          )}
          {step === "password" && (
            <PasswordStep
              email={email}
              password={password}
              error={error}
              retryAfter={passwordWait}
              pending={pending}
              hydrated={hydrated}
              setEmail={typeEmail}
              setPassword={setPassword}
              signInWithPassword={signInWithPassword}
              goToCode={mailEnabled ? goToCode : null}
            />
          )}
        </div>
      </div>
      {/* Not on the code step: the choice was already sent with the code request. */}
      {footer !== null && <footer className="pt-8">{footer}</footer>}
    </div>
  );
}
