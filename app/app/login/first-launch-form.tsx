"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MIN_PASSWORD_LENGTH } from "@/lib/account/password-limits";
import { authClient } from "@/lib/auth-client";

import { StepHeading } from "./step-heading";

/** What an instance without a single account shows instead of the sign-in. */
export function FirstLaunchForm(): React.JSX.Element {
  const { t } = useLingui();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function create(): Promise<void> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/account/first-admin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (res.status === 400) {
        setError(t`Check the email and the password.`);
        return;
      }
      if (!res.ok && res.status !== 404) {
        setError(t`Something went wrong. Please try again.`);
        return;
      }
      if (res.ok) await authClient.signIn.email({ email, password });
      // The same address again: signed in it leads on, and an instance somebody else has
      // just opened shows the ordinary sign-in.
      window.location.reload();
    } catch (_error: unknown) {
      setError(t`Something went wrong. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex w-full max-w-[23.75rem] flex-col gap-6">
      <StepHeading title={<Trans>Create the admin account</Trans>} />
      <form
        // POST, so a press before the page's code has loaded cannot put the password in the address.
        method="post"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="first-admin-email">
            <Trans>Email</Trans>
          </Label>
          <Input
            id="first-admin-email"
            type="email"
            required
            autoFocus
            autoComplete="email"
            className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="first-admin-password">
            <Trans>Password</Trans>
          </Label>
          <Input
            id="first-admin-password"
            type="password"
            required
            autoComplete="new-password"
            className="h-11 text-[0.9375rem] md:text-[0.9375rem]"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <FieldError message={error} />
        <Button type="submit" size="lg" className="h-11 text-[0.9375rem]" disabled={pending}>
          <Trans>Continue</Trans>
        </Button>
      </form>
    </div>
  );
}
