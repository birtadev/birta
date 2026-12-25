"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";

/** The shell every admin window shares: a title, a body and, below, the error line. */
export function AdminDialog({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg">
          <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * A yes/no question before an admin action. `onConfirm` returns an error to
 * show, or null when done — the window then closes.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  question,
  confirmLabel,
  destructive = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  question: React.ReactNode;
  confirmLabel: React.ReactNode;
  destructive?: boolean;
  onConfirm: () => Promise<string | null>;
}): React.JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Run the action and close on success. */
  async function confirm(): Promise<void> {
    setPending(true);
    setError(null);
    const failed = await onConfirm();
    setPending(false);
    if (failed === null) onOpenChange(false);
    else setError(failed);
  }

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
      title={title}
    >
      <Dialog.Description className="text-sm text-muted-foreground">{question}</Dialog.Description>
      <FieldError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
          <Trans>Cancel</Trans>
        </Button>
        <Button variant={destructive ? "destructive" : "default"} disabled={pending} onClick={() => void confirm()}>
          {confirmLabel}
        </Button>
      </div>
    </AdminDialog>
  );
}
