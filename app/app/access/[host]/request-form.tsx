"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { MailCheck } from "lucide-react";
import { useState } from "react";

import { StepHeading } from "@/app/login/step-heading";
import { QuietLink } from "@/app/login/quiet-link";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { forgetPerson } from "@/extensions/sign-out";
import { authClient } from "@/lib/auth-client";
import { clearSiteView } from "@/lib/site-view-browser";

/** Whether the endpoint's answer says the request is on file. */
function isFiled(body: unknown): boolean {
  if (typeof body !== "object" || body === null || !("status" in body)) return false;
  return body.status === "sent" || body.status === "pending";
}

/**
 * The one action of the access request screen, and the way out of it for someone
 * signed in with the wrong email.
 */
export function AccessRequestForm({
  host,
  email,
  alreadySent,
  signInAgain,
  mailEnabled = true,
}: {
  host: string;
  email: string;
  alreadySent: boolean;
  signInAgain: string;
  // Whether the stack has mail to promise.
  mailEnabled?: boolean;
}): React.JSX.Element {
  const { t } = useLingui();
  const [sent, setSent] = useState(alreadySent);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** File the request; a repeat answers "pending" and shows the same confirmation. */
  async function request(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/access/${encodeURIComponent(host)}`, { method: "POST" });
      // Let in meanwhile — an invite, or the project opened by link: the gate says so.
      if (res.status === 409) {
        window.location.assign(signInAgain);
        return;
      }
      if (res.ok && isFiled(await res.json())) {
        setSent(true);
        return;
      }
      setError(t`Could not send the request. Please try again.`);
    } catch (_error: unknown) {
      setError(t`Could not send the request. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  /** Sign out and back to sign-in, which returns to the same site afterwards. */
  async function switchEmail(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await authClient.signOut({
        fetchOptions: {
          onSuccess: () => {
            forgetPerson();
            clearSiteView();
            window.location.assign(signInAgain);
          },
          onError: () => {
            setError(t`Could not sign out. Please try again.`);
          },
        },
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex w-full max-w-sm flex-col gap-6">
      <StepHeading title={<Trans>You don&apos;t have access to this project</Trans>}>
        <Trans>You&apos;re signed in as {email}</Trans>
      </StepHeading>
      {sent ? (
        // In place of the button, so the one action of the screen visibly happened.
        <p role="status" className="flex items-start gap-2.5 rounded-lg bg-brand/10 p-3 text-left text-sm leading-normal">
          <MailCheck className="mt-0.5 size-4 shrink-0 text-brand dark:text-brand-bright" aria-hidden />
          <span>
            {mailEnabled ? (
              <Trans>Request sent. The owner got an email, and you&apos;ll get the answer by email.</Trans>
            ) : (
              <Trans>Request sent.</Trans>
            )}
          </span>
        </p>
      ) : (
        <Button size="lg" disabled={pending} onClick={() => void request()}>
          <Trans>Request access</Trans>
        </Button>
      )}
      <div className="flex flex-col text-center text-sm">
        <QuietLink disabled={pending} onClick={() => void switchEmail()}>
          <Trans>Sign in with another email</Trans>
        </QuietLink>
        <FieldError message={error} className="pt-4" />
      </div>
    </div>
  );
}
