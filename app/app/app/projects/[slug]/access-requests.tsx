"use client";

import { useMailEnabled } from "@/components/mail-context";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { nextRole, type MemberRole } from "@/lib/publish/projects-access";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";

import { cn } from "@/lib/utils";

import { RoleMenu, sendChange, useRoleLabels } from "../access-controls";

/** One undecided request, as the owner's block lists it. */
export interface AccessRequestRow {
  id: string;
  email: string;
  name: string;
  currentRole: MemberRole | null;
  requestedRole: MemberRole;
}

/**
 * The owner's undecided requests: "Grant" with the role picked in
 * advance, or "Decline". The request email links here with `?request=<id>` — that row
 * is highlighted and scrolled to — and its "Decline" adds `decline=1`, which opens the
 * row on the decline question. A request already decided is simply not in the list.
 */
export function RequestsList({
  projectSlug,
  requests,
}: {
  projectSlug: string;
  requests: AccessRequestRow[];
}): React.JSX.Element | null {
  const params = useSearchParams();
  const focused = params.get("request");
  const declining = params.get("decline") === "1";
  if (requests.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2">
      {requests.map((request) => (
        <RequestRow
          key={request.id}
          projectSlug={projectSlug}
          request={request}
          focused={request.id === focused}
          askDecline={request.id === focused && declining}
        />
      ))}
    </ul>
  );
}

/** One request with its two decisions, as an amber plaque above the list. */
function RequestRow({
  projectSlug,
  request,
  focused,
  askDecline,
}: {
  projectSlug: string;
  request: AccessRequestRow;
  focused: boolean;
  askDecline: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const roles = useRoleLabels();
  const [role, setRole] = useState(request.requestedRole);
  const [confirming, setConfirming] = useState(askDecline);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);

  // Arriving from the email, the row may sit below the fold of a long settings tab.
  useEffect(() => {
    if (focused) row.current?.scrollIntoView({ block: "center" });
  }, [focused]);

  async function decide(body: { role: MemberRole } | { decision: "decline" }): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const url = `/api/projects/${encodeURIComponent(projectSlug)}/requests/${encodeURIComponent(request.id)}`;
      const sent = await sendChange(url, "POST", body);
      // Answered elsewhere meanwhile: the refreshed list no longer has it either way.
      if (sent.ok || sent.code === "no_request") {
        router.refresh();
        return;
      }
      setError(t`Could not answer the request. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not answer the request. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  const who = request.email;
  return (
    <li
      ref={row}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 dark:border-amber-500/30 dark:bg-amber-500/10",
        focused && "ring-2 ring-amber-400/70",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">
          <Trans>
            <b className="font-medium">{who}</b> asks for access
          </Trans>
        </span>
        {request.currentRole !== null && (
          <span className="text-xs text-muted-foreground">
            <Trans>now: {roles[request.currentRole]}</Trans>
          </span>
        )}
      </span>
      {confirming ? (
        <span className="flex items-center gap-1">
          <span className="text-sm">
            <Trans>Decline the request?</Trans>
          </span>
          <Button variant="destructive" size="sm" disabled={pending} onClick={() => void decide({ decision: "decline" })}>
            <Trans>Decline</Trans>
          </Button>
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(false)}>
            <Trans>Cancel</Trans>
          </Button>
        </span>
      ) : (
        <span className="flex items-center gap-1">
          <RoleMenu label={t`Role to grant ${who}`} value={role} disabled={pending} onChange={setRole} />
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => void decide({ decision: "decline" })}>
            <Trans>Decline</Trans>
          </Button>
          <Button size="sm" disabled={pending} onClick={() => void decide({ role })}>
            <Trans>Grant</Trans>
          </Button>
        </span>
      )}
      <FieldError message={error} className="w-full" />
    </li>
  );
}

/**
 * A member below "Can edit" asks the owner for access. The request
 * names no role: the owner picks one, with the next role chosen in advance. Once asked,
 * the button says so until the owner answers.
 */
export function RequestMoreButton({
  projectSlug,
  role,
  alreadySent,
}: {
  projectSlug: string;
  role: MemberRole;
  alreadySent: boolean;
}): React.JSX.Element | null {
  const { t } = useLingui();
  const mail = useMailEnabled();
  const [sent, setSent] = useState(alreadySent);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (nextRole(role) === null) return null;

  async function ask(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const result = await sendChange(`/api/projects/${encodeURIComponent(projectSlug)}/requests`, "POST");
      if (result.ok) {
        setSent(true);
        return;
      }
      setError(t`Could not send the request. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not send the request. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {mail ? (
          <Trans>Request sent. The owner got an email, and you&apos;ll get the answer by email.</Trans>
        ) : (
          <Trans>Request sent.</Trans>
        )}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-start">
      <Button variant="outline" size="sm" disabled={pending} onClick={() => void ask()}>
        <Trans>Request access to the project</Trans>
      </Button>
      <FieldError message={error} className="pt-2" />
    </div>
  );
}
