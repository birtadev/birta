"use client";

import { panelPath } from "@/lib/panel/path";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { MIN_PASSWORD_LENGTH } from "@/lib/account/password-limits";

import { StepHeading } from "../login/step-heading";

/** The form of the set-password screen. */
export function SetPasswordForm({ email }: { email: string }): React.JSX.Element {
  const { t } = useLingui();
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(): Promise<void> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== repeat) {
      setError(t`The passwords do not match.`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/account/password-setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      // Already set (another tab did it) is the same place to go as just set.
      if (res.ok || res.status === 404) {
        window.location.assign(panelPath());
        return;
      }
      setError(t`Could not save the password. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not save the password. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4 py-16">
      <StepHeading title={<Trans>Set a password</Trans>}>
        <Trans>You will sign in to {email} with it.</Trans>
      </StepHeading>
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input
          type="password"
          autoComplete="new-password"
          autoFocus
          placeholder={t`New password`}
          aria-label={t`New password`}
          className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Input
          type="password"
          autoComplete="new-password"
          placeholder={t`Repeat the password`}
          aria-label={t`Repeat the password`}
          className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
        <FieldError message={error} />
        <Button type="submit" size="lg" className="h-11 text-[0.9375rem]" disabled={pending}>
          <Trans>Save and continue</Trans>
        </Button>
      </form>
    </main>
  );
}
