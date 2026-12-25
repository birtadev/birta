"use client";

import { panelPath } from "@/lib/panel/path";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

interface DeleteProjectButtonProps {
  // The address identifies the project; the name is what the owner reads.
  slug: string;
  name: string;
}

/**
 * Delete a project, with an explicit confirmation step. Deletion freezes the
 * address forever, so the first click only arms the action.
 */
export function DeleteProjectButton({ slug, name }: DeleteProjectButtonProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(slug)}`, { method: "DELETE" });
      if (res.ok) {
        router.push(panelPath());
        router.refresh();
        return;
      }
      setError(t`Could not delete the project. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not delete the project. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  // No gap between the two wrappers: flex gap still applies to a zero-height
  // child, so it would leave a permanent 12px of dead space under whichever
  // state is collapsed. Only one of them is ever visible anyway.
  return (
    <div className="flex flex-col">
      {/* Both states stay mounted: a conditional render has nothing to
          transition from, so the confirmation would pop in and shove the page. */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint motion-reduce:transition-[opacity]",
          confirming ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        )}
        inert={confirming ? true : undefined}
      >
        <div className="overflow-hidden">
          <Button variant="destructive" onClick={() => setConfirming(true)}>
            <Trans>Delete project</Trans>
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
            {/* Copy and message in one gap-less wrapper: a collapsed error is a
                zero-height child, and the gap-3 would hold 12px under the
                question whenever there is nothing wrong. */}
            <div className="flex flex-col">
              <p className="text-sm text-muted-foreground">
                <Trans>
                  Delete {name} for good? The site stops opening, its address can never be used
                  again, and the leads it received are deleted with it.
                </Trans>
              </p>
              <FieldError message={error} className="pt-3" />
            </div>
            <div className="flex gap-2">
              <Button variant="destructive" disabled={pending} onClick={() => void remove()}>
                <Trans>Delete</Trans>
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
