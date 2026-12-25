"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

interface DraftActionsProps {
  slug: string;
  // The draft's number — what the row already shows and what every surface addresses
  // a version by.
  version: number;
}

/** The confirmation an action opens into, or none while both are collapsed. */
type Armed = "publish" | "discard" | null;

/**
 * Publish or throw away the project's draft, each behind its own confirmation step. Both
 * change something the owner cannot take back in one click — publishing moves what every
 * visitor sees, discarding loses the round of edits — so the first click only arms the
 * action.
 */
export function DraftActions({ slug, version }: DraftActionsProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [armed, setArmed] = useState<Armed>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: Armed): Promise<void> {
    // Never a fallback: the confirming button is only reachable once something is
    // armed, and "publish" must not be what an unarmed click does.
    if (action === null) return;
    setPending(true);
    setError(null);
    const base = `/api/projects/${encodeURIComponent(slug)}/versions/${version}`;
    try {
      const res = await fetch(action === "publish" ? `${base}/publish` : base, {
        method: action === "publish" ? "POST" : "DELETE",
      });
      if (res.ok) {
        setArmed(null);
        router.refresh();
        return;
      }
      // The server's own sentence: on a refused publish it is the whole list of
      // what is in the way, which is the only useful thing to show here.
      const body: unknown = await res.json().catch(() => ({}));
      const message =
        typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
          ? body.error
          : null;
      setError(
        message ??
          (action === "publish"
            ? t`Could not publish the draft. Please try again.`
            : t`Could not discard the draft. Please try again.`),
      );
    } catch (_e: unknown) {
      setError(
        action === "publish"
          ? t`Could not publish the draft. Please try again.`
          : t`Could not discard the draft. Please try again.`,
      );
    } finally {
      setPending(false);
    }
  }

  // Both states stay mounted and collapse by grid rows, like the other destructive
  // confirmations in the panel: a conditional render has nothing to transition from,
  // so the question would pop in and shove the page.
  return (
    <div className="flex flex-col">
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint motion-reduce:transition-[opacity]",
          armed === null ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
        inert={armed === null ? undefined : true}
      >
        <div className="overflow-hidden">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setArmed("publish")}>
              <Trans>Publish</Trans>
            </Button>
            <Button variant="outline" size="sm" onClick={() => setArmed("discard")}>
              <Trans>Discard</Trans>
            </Button>
          </div>
        </div>
      </div>

      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint motion-reduce:transition-[opacity]",
          armed === null ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        )}
        inert={armed === null ? true : undefined}
      >
        <div className="overflow-hidden">
          <div className="flex flex-col gap-3">
            {/* Question and message in one gap-less wrapper: a collapsed error is a
                zero-height child, and the gap above would hold space under the
                question whenever there is nothing wrong. */}
            <div className="flex flex-col">
              <p className="text-sm text-muted-foreground">
                {armed === "discard" ? (
                  <Trans>
                    Discard this draft? Its edits are gone for good, its address stops opening,
                    and the live site does not change. Threads stay in the project.
                  </Trans>
                ) : (
                  <Trans>
                    Publish this draft? Your site address will serve it right away, and it becomes
                    the newest version in the history.
                  </Trans>
                )}
              </p>
              <FieldError message={error} className="pt-3" />
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={armed === "discard" ? "destructive" : "default"}
                disabled={pending}
                onClick={() => void run(armed)}
              >
                {armed === "discard" ? <Trans>Discard</Trans> : <Trans>Publish</Trans>}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => {
                  setArmed(null);
                  setError(null);
                }}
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
