"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

interface RollbackButtonProps {
  slug: string;
  versionId: string;
}

/**
 * Roll the site back to this version, with an explicit confirmation step —
 * the visitors see the previous site the moment it completes.
 */
export function RollbackButton({ slug, versionId }: RollbackButtonProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rollback(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(slug)}/versions/${encodeURIComponent(versionId)}/rollback`,
        { method: "POST" },
      );
      if (res.ok) {
        setConfirming(false);
        router.refresh();
        return;
      }
      setError(t`Could not restore the version. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not restore the version. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  // No gap between the two wrappers: flex gap still applies to a zero-height
  // child, so it would leave a permanent 8px of dead space under whichever
  // state is collapsed. Only one of them is ever visible anyway.
  //
  // The collapsed confirmation still contributes its width, and that copy used to
  // carry the version number — so a row for v4 and a row for v11 sized their
  // action column differently and the Preview/Download links above them drifted
  // sideways from row to row. A fixed width pins every row's column to
  // the same size; the copy no longer repeats the number, which the row already
  // shows.
  return (
    <div className="flex w-full flex-col items-end sm:w-64">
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
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            <Trans>Restore this version</Trans>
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
          <div className="flex flex-col items-end gap-2">
            {/* Copy and message in one gap-less wrapper: a collapsed error is a
                zero-height child, so the gap-2 above would otherwise sit under
                the question for good. */}
            <div className="flex flex-col items-end">
              <p className="text-right text-sm text-muted-foreground">
                <Trans>Restore this version? Your site address will serve it right away.</Trans>
              </p>
              <FieldError message={error} className="pt-2 text-right" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => void rollback()}>
                <Trans>Restore</Trans>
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
