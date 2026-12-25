"use client";

import { useMailEnabled } from "@/components/mail-context";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ADMIN_API } from "@/lib/admin/paths";

import { adminFetch } from "../../admin-fetch";
import { ConfirmDialog } from "../../confirm-dialog";

/** What the menu needs from the ban: ask to ban, lift at once, and the confirmation window. */
export interface BanActions {
  askBan: () => void;
  liftBan: () => Promise<string | null>;
  dialog: React.JSX.Element;
}

/** "Ban" with its confirmation and "Lift ban" without one, driven by the menu. */
export function useBanActions({
  userId,
  who,
  productName,
}: {
  userId: string;
  who: string;
  productName: string;
}): BanActions {
  const router = useRouter();
  const { t } = useLingui();
  const mail = useMailEnabled();
  const [open, setOpen] = useState(false);
  const failed = t`Could not do this. Please try again.`;

  /** Send the change and re-read the record; null when it went through. */
  async function send(method: "PUT" | "DELETE"): Promise<string | null> {
    try {
      const res = await adminFetch(`${ADMIN_API}/users/${encodeURIComponent(userId)}/ban`, method);
      router.refresh();
      return res.ok ? null : failed;
    } catch (_e: unknown) {
      return failed;
    }
  }

  const dialog = (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title={<Trans>Ban</Trans>}
      destructive
      confirmLabel={<Trans>Ban</Trans>}
      question={
        mail ? (
          <Trans>
            Ban {who}? They will lose access to {productName} and their agents, and all their sites will stop opening.
            An email will tell them about it.
          </Trans>
        ) : (
          <Trans>
            Ban {who}? They will lose access to {productName} and their agents, and all their sites will stop opening.
          </Trans>
        )
      }
      onConfirm={() => send("PUT")}
    />
  );
  return { askBan: () => setOpen(true), liftBan: () => send("DELETE"), dialog };
}
