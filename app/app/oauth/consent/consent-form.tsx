"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { Eye, PenLine, Users } from "lucide-react";
import { useState } from "react";

import { QuietLink } from "@/app/login/quiet-link";
import { StepHeading } from "@/app/login/step-heading";
import { ChatBridge } from "@/components/chat-bridge";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import type { ChatMark } from "@/lib/mcp/chat-client";

/** The chat's callback the consent answer names, or null on anything malformed. */
function redirectFrom(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("url" in value)) return null;
  return typeof value.url === "string" ? value.url : null;
}

/** Answer the provider's consent endpoint; it hands back the chat's callback either way. */
async function answer(oauthQuery: string, accept: boolean): Promise<string> {
  const response = await fetch("/api/auth/oauth2/consent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accept, oauth_query: oauthQuery }),
  });
  const target = redirectFrom(await response.json());
  if (!response.ok || target === null) throw new Error("bad consent response");
  return target;
}

/** One group of what the chat gets: an icon, a verb and what it covers. */
function Reach({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <li className="flex gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand dark:text-brand-bright">
        {icon}
      </span>
      <div className="flex flex-col gap-0.5">
        <span className="text-[0.9375rem] font-medium">{title}</span>
        <span className="text-sm leading-normal text-muted-foreground">{children}</span>
      </div>
    </li>
  );
}

/**
 * Everything a chat's connection is allowed to do, named before it is granted: the
 * same reach as the online tool set, which the token opens whole. Laid out like the
 * sign-in it follows: one narrow column on the page, no card.
 */
export function ConsentForm({
  oauthQuery,
  clientName,
  redirectHost,
  chatMark,
  productName,
  email,
}: {
  oauthQuery: string | null;
  clientName: string;
  redirectHost: string | null;
  chatMark: ChatMark | null;
  productName: string;
  email: string;
}): React.JSX.Element {
  const { t } = useLingui();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chat = clientName === "" ? t`this chat app` : clientName;

  async function decide(accept: boolean): Promise<void> {
    if (oauthQuery === null) return;
    setPending(true);
    setError(null);
    try {
      window.location.assign(await answer(oauthQuery, accept));
    } catch (_error: unknown) {
      setError(t`Could not save your answer. Ask the chat to connect again.`);
      setPending(false);
    }
  }

  if (oauthQuery === null) {
    return (
      <Column>
        <StepHeading title={<Trans>Connection request not found</Trans>}>
          <Trans>No access was granted. Ask the chat to connect again.</Trans>
        </StepHeading>
      </Column>
    );
  }

  return (
    <div className="flex w-full flex-1 flex-col items-center">
      <Column>
        <ChatBridge mark={chatMark} linked />
        <StepHeading title={<Trans>Connect {chat} to your projects?</Trans>}>
          <Trans>It will work in {productName} on your behalf.</Trans>
        </StepHeading>
        {redirectHost !== null && (
          // The name above is whatever the chat registered; this host is where the
          // access actually goes, the one thing it cannot dress up.
          <p className="text-sm leading-normal text-muted-foreground">
            <Trans>
              Access will be sent to{" "}
              <span className="font-medium break-all text-foreground">{redirectHost}</span>
            </Trans>
          </p>
        )}
        <ul className="flex flex-col gap-4">
          <Reach icon={<Eye aria-hidden className="size-4.5" />} title={<Trans>See</Trans>}>
            <Trans>
              Projects, versions, files, settings, visitor stats and the leads your forms
              collect.
            </Trans>
          </Reach>
          <Reach
            icon={<PenLine aria-hidden className="size-4.5" />}
            title={<Trans>Change and publish</Trans>}
          >
            <Trans>
              Edit site files, publish them to the internet and roll them back. Delete
              versions, files and lead forms. Answer, close and reopen review remarks.
            </Trans>
          </Reach>
          <Reach
            icon={<Users aria-hidden className="size-4.5" />}
            title={<Trans>Manage access</Trans>}
          >
            <Trans>
              Give people access to your projects or take it away, and choose who may
              open version links. Connect and disconnect your own domains.
            </Trans>
          </Reach>
        </ul>
        <div className="flex flex-col gap-3">
          <FieldError message={error} />
          <Button
            size="lg"
            className="h-11 text-[0.9375rem]"
            disabled={pending}
            onClick={() => void decide(true)}
          >
            <Trans>Allow</Trans>
          </Button>
          <p className="mt-1 text-center text-[0.8125rem] text-muted-foreground">
            <Trans>Changed your mind?</Trans>{" "}
            <QuietLink disabled={pending} onClick={() => void decide(false)}>
              <Trans>Don’t allow</Trans>
            </QuietLink>
          </p>
        </div>
      </Column>
      <footer className="pt-8 text-center text-[0.8125rem] text-muted-foreground">
        <Trans>You are signed in as {email}. The chat will learn this address.</Trans>
      </footer>
    </div>
  );
}

/** The sign-in screen's narrow centred column, so consent reads as its next step. */
function Column({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex w-full max-w-[23.75rem] flex-1 flex-col justify-center gap-6">
      {children}
    </div>
  );
}
