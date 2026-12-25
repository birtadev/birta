"use client";

import { panelPath } from "@/lib/panel/path";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

interface DeleteLeadButtonProps {
  slug: string;
  leadId: string;
}

/**
 * Delete one lead, with an explicit confirmation step. Deletion is
 * irreversible — the visitor's message is gone, and nobody can send it again — so
 * the first click only arms the action, exactly as deleting a project does.
 */
export function DeleteLeadButton({ slug, leadId }: DeleteLeadButtonProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(slug)}/leads/${encodeURIComponent(leadId)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        router.push(panelPath(`/projects/${slug}/leads`));
        router.refresh();
        return;
      }
      setError(t`Could not delete the lead. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not delete the lead. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  // Both states stay mounted so the confirmation grows in place instead of popping
  // in and shoving the fields above it (same shape as delete-project-button).
  return (
    <div className="flex flex-col">
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint motion-reduce:transition-[opacity]",
          confirming ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        )}
        inert={confirming ? true : undefined}
      >
        <div className="overflow-hidden">
          <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
            <Trans>Delete lead</Trans>
          </Button>
        </div>
      </div>

      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint motion-reduce:transition-[opacity]",
          confirming ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
        inert={confirming ? undefined : true}
      >
        <div className="overflow-hidden">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col">
              <p className="text-sm text-muted-foreground">
                <Trans>Delete this lead for good? You cannot get it back.</Trans>
              </p>
              <FieldError message={error} className="pt-3" />
            </div>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                size="sm"
                disabled={pending}
                onClick={() => void remove()}
              >
                <Trans>Delete</Trans>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setConfirming(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
