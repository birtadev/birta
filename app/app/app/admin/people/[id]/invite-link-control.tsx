"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { forgetInviteFor, peekInvite, type FreshInvite } from "@/lib/admin/fresh-password";
import { ADMIN_API } from "@/lib/admin/paths";

import { adminFetch } from "../../admin-fetch";
import { AdminDialog } from "../../confirm-dialog";

/** What the menu needs from the invite link: issue a new one, and the window. */
export interface InviteLinkActions {
  issue: () => Promise<string | null>;
  // A window is open: the password window, if any, waits behind it.
  open: boolean;
  dialog: React.JSX.Element;
}

/**
 * The invite link's action and window. The window shows a link once —
 * the one issued while creating the account, or a new one from the menu — and says
 * whether it was mailed or has to be passed on by hand.
 */
export function useInviteLinkActions(userId: string, who: string): InviteLinkActions {
  const { t } = useLingui();
  const [shown, setShown] = useState<FreshInvite | null>(() => peekInvite(userId));
  useEffect(() => forgetInviteFor(userId), [userId]);
  const [copied, setCopied] = useState(false);
  const failed = t`Could not do this. Please try again.`;

  /** Issue a new link; the previous one stops working. Null when done. */
  async function issue(): Promise<string | null> {
    try {
      const res = await adminFetch(`${ADMIN_API}/users/${encodeURIComponent(userId)}/invite-link`, "POST");
      if (!res.ok) return failed;
      const body: unknown = await res.json();
      if (
        typeof body !== "object" ||
        body === null ||
        !("url" in body) ||
        typeof body.url !== "string" ||
        !("mailed" in body) ||
        typeof body.mailed !== "boolean" ||
        !("mailEnabled" in body) ||
        typeof body.mailEnabled !== "boolean"
      ) {
        return failed;
      }
      setCopied(false);
      setShown({ url: body.url, mailed: body.mailed, mailEnabled: body.mailEnabled });
      return null;
    } catch (_e: unknown) {
      return failed;
    }
  }

  const dialog = (
    <AdminDialog
      open={shown !== null}
      onOpenChange={(open) => {
        if (!open) setShown(null);
      }}
      title={<Trans>Invite link</Trans>}
    >
      <code className="rounded-md bg-muted px-3 py-2 font-mono text-sm break-all select-all">{shown?.url}</code>
      <p className="text-sm">
        {shown === null ? null : !shown.mailEnabled ? (
          <Trans>Mail is not set up here. Send this link to {who} yourself.</Trans>
        ) : shown.mailed ? (
          <Trans>Sent to {who}.</Trans>
        ) : (
          <Trans>The email to {who} did not go out. Send this link yourself.</Trans>
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        <Trans>This link is shown once. Copy it now: after you close this window nobody can see it again.</Trans>
      </p>
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          onClick={() => {
            if (shown === null) return;
            void navigator.clipboard.writeText(shown.url).then(() => setCopied(true));
          }}
        >
          {copied ? <Trans>Copied</Trans> : <Trans>Copy</Trans>}
        </Button>
        <Button onClick={() => setShown(null)}>
          <Trans>Close</Trans>
        </Button>
      </div>
    </AdminDialog>
  );
  return { issue, open: shown !== null, dialog };
}
