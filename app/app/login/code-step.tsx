"use client";

// The step that takes the one-time code from the mailbox.

import { Trans } from "@lingui/react/macro";
import { REGEXP_ONLY_DIGITS } from "input-otp";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";

import { QuietLink } from "./quiet-link";
import { StepHeading } from "./step-heading";

// All codes are 6 digits — the generated ones and the fixed local-stack one.
const OTP_LENGTH = 6;

/** The code step's body: the OTP form plus the two secondary actions. */
export function CodeStep({
  email,
  otp,
  error,
  retryAfter,
  pending,
  setOtp,
  signIn,
  sendCode,
  changeEmail,
}: {
  email: string;
  otp: string;
  error: string | null;
  retryAfter: number;
  pending: boolean;
  setOtp: (value: string) => void;
  signIn: () => Promise<void>;
  sendCode: () => Promise<void>;
  changeEmail: () => void;
}): React.JSX.Element {
  return (
    <>
      <StepHeading title={<Trans>Enter the code</Trans>}>
        <Trans>Sent to {email}</Trans>
      </StepHeading>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void signIn();
        }}
      >
        {/* Slots and message share one gap-less wrapper, for the same reason the
            email step does: a collapsed error must not reserve the form's gap. The
            six slots share the form's full width as flex children, so the row
            scales with it and each box is an easy tap target on a phone. */}
        <div className="flex flex-col">
          <InputOTP
            maxLength={OTP_LENGTH}
            pattern={REGEXP_ONLY_DIGITS}
            autoFocus
            value={otp}
            onChange={setOtp}
            containerClassName="w-full"
          >
            <InputOTPGroup className="w-full gap-2">
              {Array.from({ length: OTP_LENGTH }, (_, i) => (
                <InputOTPSlot
                  key={i}
                  index={i}
                  className="h-13 flex-1 rounded-md border-l font-mono text-xl"
                />
              ))}
            </InputOTPGroup>
          </InputOTP>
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
          disabled={pending || otp.length < OTP_LENGTH}
        >
          <Trans>Sign in</Trans>
        </Button>
        {/* Both ways out are quiet text, not buttons: the screen has one action, and
            these are for when it did not go to plan. */}
        <div className="flex justify-between text-sm">
          <QuietLink disabled={pending || retryAfter > 0} onClick={() => void sendCode()}>
            <Trans>Send a new code</Trans>
          </QuietLink>
          <QuietLink disabled={pending} onClick={changeEmail}>
            <Trans>Change email</Trans>
          </QuietLink>
        </div>
      </form>
    </>
  );
}
