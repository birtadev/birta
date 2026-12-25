"use client";

// The step for an account that was issued a password.

import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";

import { QuietLink } from "./quiet-link";
import { StepHeading } from "./step-heading";

/**
 * The password step: the way in for an account that was issued one. No
 * Google button here — it belongs beside the address, which is where a sign-in starts.
 */
export function PasswordStep({
  email,
  password,
  error,
  retryAfter,
  pending,
  hydrated,
  setEmail,
  setPassword,
  signInWithPassword,
  goToCode,
}: {
  email: string;
  password: string;
  error: string | null;
  retryAfter: number;
  pending: boolean;
  hydrated: boolean;
  setEmail: (value: string) => void;
  setPassword: (value: string) => void;
  signInWithPassword: () => Promise<void>;
  // Null on a stack without mail: there is no code to go back to.
  goToCode: (() => void) | null;
}): React.JSX.Element {
  const { t } = useLingui();
  return (
    <>
      <StepHeading title={<Trans>Password sign-in</Trans>} />
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void signInWithPassword();
        }}
      >
        <div className="flex flex-col gap-3">
          <Input
            id="password-email"
            type="email"
            required
            autoComplete="email"
            placeholder={t`Email address`}
            aria-label={t`Email address`}
            className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {/* Field and message share one gap-less wrapper, for the same reason the
            email step does: a collapsed error must not reserve the form's gap. */}
          <div className="flex flex-col">
            <Input
              id="password"
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              placeholder={t`Password`}
              aria-label={t`Password`}
              className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <FieldError message={error} className="pt-4" />
          </div>
          {retryAfter > 0 && (
            <p className="text-sm text-muted-foreground">
              <Trans>Too many tries. Try again in {retryAfter} sec.</Trans>
            </p>
          )}
          <Button
            type="submit"
            size="lg"
            className="h-11 text-[0.9375rem]"
            disabled={!hydrated || pending || retryAfter > 0}
          >
            <Trans>Sign in</Trans>
          </Button>
        </div>
        {goToCode !== null && (
          <p className="text-center text-sm">
            <QuietLink disabled={pending} onClick={goToCode}>
              <Trans>Sign in with a code</Trans>
            </QuietLink>
          </p>
        )}
      </form>
    </>
  );
}
