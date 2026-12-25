"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { forgetPasswordFor, peekPassword } from "@/lib/admin/fresh-password";
import { ADMIN_API } from "@/lib/admin/paths";

import { adminFetch, refusalCode } from "../../admin-fetch";
import { AdminDialog, ConfirmDialog } from "../../confirm-dialog";

/** What the menu needs from the password: generate, ask to replace or remove, and the windows. */
export interface PasswordActions {
  generate: () => Promise<string | null>;
  askReplace: () => void;
  askRemove: () => void;
  dialogs: React.JSX.Element;
}

/**
 * The issued password's actions, driven by the record's menu: generate
 * (asking first when one is there), remove, and the window that shows a fresh password once.
 */
export function usePasswordActions(userId: string, held = false): PasswordActions {
  const router = useRouter();
  const { t } = useLingui();
  // A password generated while creating this account opens here, once.
  const [shown, setShown] = useState<string | null>(() => peekPassword(userId));
  // Taken into the window, it is dropped at once: leaving and coming back never shows it again.
  useEffect(() => forgetPasswordFor(userId), [userId]);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [copied, setCopied] = useState(false);
  const failed = t`Could not do this. Please try again.`;
  const url = `${ADMIN_API}/users/${encodeURIComponent(userId)}/password`;

  /** Generate; a tab that missed another admin's password is asked first. Null when done. */
  async function generate(replace: boolean): Promise<string | null> {
    try {
      const res = await adminFetch(url, "POST", { replace });
      if (res.status === 409 && (await refusalCode(res)) === "confirm_replace") {
        setConfirmReplace(true);
        return null;
      }
      if (!res.ok) return failed;
      const body: unknown = await res.json();
      if (typeof body !== "object" || body === null || !("password" in body) || typeof body.password !== "string") {
        return failed;
      }
      setCopied(false);
      setShown(body.password);
      return null;
    } catch (_e: unknown) {
      return failed;
    }
  }

  /** Withdraw the password. Null when done. */
  async function remove(): Promise<string | null> {
    try {
      const res = await adminFetch(url, "DELETE");
      router.refresh();
      return res.ok ? null : failed;
    } catch (_e: unknown) {
      return failed;
    }
  }

  const dialogs = (
    <>
      <ConfirmDialog
        open={confirmReplace}
        onOpenChange={setConfirmReplace}
        title={<Trans>Generate a new one</Trans>}
        question={<Trans>Generate a new password? The current one stops working at once.</Trans>}
        confirmLabel={<Trans>Generate a new one</Trans>}
        onConfirm={() => generate(true)}
      />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={<Trans>Remove password</Trans>}
        destructive
        question={<Trans>Remove the password? Signing in with it stops working at once.</Trans>}
        confirmLabel={<Trans>Remove password</Trans>}
        onConfirm={remove}
      />
      <AdminDialog
        // A password generated with the account waits for the invite window to close.
        open={shown !== null && !held}
        onOpenChange={(open) => {
          if (open) return;
          // Closing shows what the record says now.
          setShown(null);
          router.refresh();
        }}
        title={<Trans>Password</Trans>}
      >
        <code className="rounded-md bg-muted px-3 py-2 font-mono text-base select-all">{shown}</code>
        <p className="text-sm text-muted-foreground">
          <Trans>This password is shown once. Copy it now: after you close this window nobody can see it again.</Trans>
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => {
              if (shown === null) return;
              void navigator.clipboard.writeText(shown).then(() => setCopied(true));
            }}
          >
            {copied ? <Trans>Copied</Trans> : <Trans>Copy</Trans>}
          </Button>
          <Button
            onClick={() => {
              setShown(null);
              router.refresh();
            }}
          >
            <Trans>Close</Trans>
          </Button>
        </div>
      </AdminDialog>
    </>
  );
  return {
    generate: () => generate(false),
    askReplace: () => setConfirmReplace(true),
    askRemove: () => setConfirmRemove(true),
    dialogs,
  };
}
