"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";

import { StepHeading } from "../../login/step-heading";

/** The one press that uses an invite link and signs in with it. */
export function InviteAccept({ token, productName }: { token: string; productName: string }): React.JSX.Element {
  const { t } = useLingui();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function accept(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/invite-link/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.ok && typeof body === "object" && body !== null && "redirect" in body && typeof body.redirect === "string") {
        window.location.assign(body.redirect);
        return;
      }
      setError(
        res.status === 400
          ? t`This invite link no longer works. Ask the admin for a new one.`
          : t`Something went wrong. Please try again.`,
      );
    } catch (_e: unknown) {
      setError(t`Something went wrong. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4 py-16">
      <StepHeading title={<Trans>You are invited to {productName}</Trans>} />
      <Button size="lg" className="h-11 text-[0.9375rem]" disabled={pending} onClick={() => void accept()}>
        <Trans>Sign in</Trans>
      </Button>
      <FieldError message={error} />
    </main>
  );
}
