"use client";

// The first step of signing in: the ways in that start from an address.
// Split out of the form so the container stays about state and destinations.

import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { ChatBridge } from "@/components/chat-bridge";
import { GitHubMark, GoogleMark } from "@/components/sign-in-marks";
import { ownProvider } from "@/extensions/own-provider";
import type { SocialProvider } from "@/lib/auth-providers";
import type { ChatClient } from "@/lib/mcp/chat-client";
import { cn } from "@/lib/utils";

import { QuietLink } from "./quiet-link";
import { StepHeading } from "./step-heading";

/** One provider's button, with the badge when this browser last came in through it. */
function ProviderButton({
  label,
  mark,
  lastUsed,
  disabled,
  className,
  onClick,
}: {
  label: React.ReactNode;
  mark: React.ReactNode;
  lastUsed: boolean;
  disabled: boolean;
  className?: string;
  onClick: () => void;
}): React.JSX.Element {
  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className={cn("relative h-11 w-full text-[0.9375rem]", className)}
      disabled={disabled}
      onClick={onClick}
    >
      {mark}
      {label}
      {lastUsed && (
        // Sits on the button's top border, like a tab on a folder.
        <span className="absolute -top-2 right-2 rounded-full border bg-background px-1.5 text-[0.6875rem] leading-4 font-normal text-muted-foreground">
          <Trans>Last used</Trans>
        </span>
      )}
    </Button>
  );
}

/**
 * The providers above the address field, and the rule that separates them from the
 * code. Full-width bands, one under the other with Google on top: the
 * full label always fits, and a lone provider looks no different from a pair.
 */
function SocialStart({
  googleEnabled,
  githubEnabled,
  ownProviderName,
  lastUsed,
  pending,
  hydrated,
  signInWithProvider,
}: {
  googleEnabled: boolean;
  githubEnabled: boolean;
  ownProviderName: string | null;
  lastUsed: SocialProvider | null;
  pending: boolean;
  hydrated: boolean;
  signInWithProvider: (provider: SocialProvider) => Promise<void>;
}): React.JSX.Element {
  const disabled = !hydrated || pending;
  return (
    <>
      <div className="flex flex-col gap-2.5">
        {googleEnabled && (
          <ProviderButton
            label={<Trans>Continue with Google</Trans>}
            mark={<GoogleMark />}
            lastUsed={lastUsed === "google"}
            disabled={disabled}
            onClick={() => void signInWithProvider("google")}
          />
        )}
        {githubEnabled && (
          <ProviderButton
            label={<Trans>Continue with GitHub</Trans>}
            mark={<GitHubMark />}
            lastUsed={lastUsed === "github"}
            disabled={disabled}
            onClick={() => void signInWithProvider("github")}
          />
        )}
        {ownProviderName !== null && (
          <ProviderButton
            label={<Trans>Continue with {ownProviderName}</Trans>}
            mark={<ownProvider.Mark />}
            lastUsed={lastUsed === ownProvider.id}
            disabled={disabled}
            onClick={() => void signInWithProvider(ownProvider.id)}
          />
        )}
      </div>
      {/* The rule is drawn by two flexible halves rather than a background under the
          word: the word is a translation and its width moves with the language. */}
      <div className="flex items-center gap-3" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        <span className="text-[0.8125rem] text-muted-foreground">
          <Trans>or</Trans>
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

/** The email step's body, split out so every step can share the form's one surface. */
export function EmailStep({
  chat,
  openingSite,
  note,
  googleEnabled,
  githubEnabled,
  ownProviderName,
  lastUsed,
  email,
  error,
  retryAfter,
  pending,
  hydrated,
  setEmail,
  sendCode,
  signInWithProvider,
  goToPassword,
  registrationOpen = true,
}: {
  /** The chat being connected; null on a visit that is not a chat's connection. */
  chat: ChatClient | null;
  openingSite: boolean;
  /** Why the person is here, when the version has something to say. */
  note: React.ReactNode;
  googleEnabled: boolean;
  githubEnabled: boolean;
  ownProviderName: string | null;
  lastUsed: SocialProvider | null;
  email: string;
  error: string | null;
  retryAfter: number;
  pending: boolean;
  hydrated: boolean;
  setEmail: (value: string) => void;
  sendCode: () => Promise<void>;
  signInWithProvider: (provider: SocialProvider) => Promise<void>;
  // Null on a stack without mail: "Continue" already leads to the password.
  goToPassword: (() => void) | null;
  // With registration closed the screen offers no sign-up.
  registrationOpen?: boolean;
}): React.JSX.Element {
  const { t } = useLingui();
  const context = chat !== null || note !== null;
  const chatName = chat?.name ?? "";
  return (
    <>
      {/* The picture says what is being connected; what the chat gets is named on the
          consent step after sign-in, so nothing here talks of access. */}
      {chat !== null && <ChatBridge mark={chat.mark} />}
      <StepHeading
        title={
          // A site address sent the reader here: the title says why.
          openingSite ? (
            <Trans>Sign in to open this project</Trans>
          ) : registrationOpen ? (
            <Trans>Sign in or sign up</Trans>
          ) : (
            <Trans>Sign in</Trans>
          )
        }
      >
        {/* Only when the visit came from somewhere: it says why the owner is here. A
            plain visit needs no explanation under the title. Each sentence carries its
            own trailing space, since more than one can apply at once. */}
        {context && (
          <>
            {chat !== null && (
              <>
                {/* Two sentences, not a fallback name: the stand-in would need its own
                    grammatical case in other languages. */}
                {chatName === "" ? (
                  <Trans>Sign in to connect the chat app.</Trans>
                ) : (
                  <Trans>Sign in to connect {chatName}.</Trans>
                )}{" "}
              </>
            )}
            {note !== null && <>{note} </>}
          </>
        )}
      </StepHeading>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void sendCode();
        }}
      >
        {(googleEnabled || githubEnabled || ownProviderName !== null) && (
          <SocialStart
            googleEnabled={googleEnabled}
            githubEnabled={githubEnabled}
            ownProviderName={ownProviderName}
            lastUsed={lastUsed}
            pending={pending}
            hydrated={hydrated}
            signInWithProvider={signInWithProvider}
          />
        )}
        {/* The address, its action and the password line are one group, tighter than
            the gaps between the groups. */}
        <div className="flex flex-col gap-3">
          {/* Field and message share one gap-less wrapper: a collapsed error is a
            zero-height child, so the group's gap would hold dead space under the
            field whenever there is nothing to say. */}
          <div className="flex flex-col">
            <Input
              id="email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              placeholder={t`Email address`}
              aria-label={t`Email address`}
              className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <FieldError message={error} className="pt-4" />
          </div>
          {retryAfter > 0 && (
            <p className="text-sm text-muted-foreground">
              <Trans>You can ask for a new code in {retryAfter} sec.</Trans>
            </p>
          )}
          <Button
            type="submit"
            size="lg"
            className="h-11 text-[0.9375rem]"
            disabled={!hydrated || pending || retryAfter > 0}
          >
            <Trans>Continue</Trans>
          </Button>
          {/* Everyone sees it, whether or not they have a password: a link that
            appeared only for accounts that do would answer "does this address have
            one?" to anybody who typed an address. Worded for the few who
            were handed a password, so everyone else reads past it. */}
          {goToPassword !== null && (
            <p className="mt-1 text-center text-[0.8125rem] text-muted-foreground">
              <Trans>Were you given a password?</Trans>{" "}
              <QuietLink disabled={!hydrated || pending} onClick={goToPassword}>
                <Trans>Sign in with a password</Trans>
              </QuietLink>
            </p>
          )}
        </div>
      </form>
    </>
  );
}
