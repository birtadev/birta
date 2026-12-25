"use client";

import { Switch } from "@base-ui/react/switch";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

/**
 * The per-site switch for the "made with Birta" mark; every owner has it.
 *
 * Optimistic: the switch moves at once and the page is refreshed after the answer, so
 * the state the owner sees is the server's. A refused or failed call puts it back and
 * says so — a silently reverted switch reads as a broken control.
 */
export function MarkSwitch({
  slug,
  shown,
}: {
  slug: string;
  shown: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [checked, setChecked] = useState(shown);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(next: boolean): Promise<void> {
    setChecked(next);
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(slug)}/mark`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ show: next }),
      });
      if (!res.ok) {
        setChecked(!next);
        setError(t`Could not change this setting. Please try again.`);
        return;
      }
      router.refresh();
    } catch (_e: unknown) {
      setChecked(!next);
      setError(t`Could not change this setting. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-3 text-sm">
        <Switch.Root
          checked={checked}
          disabled={pending}
          onCheckedChange={(next) => void set(next)}
          className={cn(
            "relative h-6 w-10 shrink-0 rounded-full border border-transparent bg-foreground/20 outline-none transition-colors",
            "focus-visible:ring-3 focus-visible:ring-ring/50 data-[checked]:bg-brand data-[disabled]:opacity-60 dark:data-[checked]:bg-brand-bright",
          )}
        >
          <Switch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform data-[checked]:translate-x-[1.125rem]" />
        </Switch.Root>
        <span>
          <Trans>Show the branding on this project</Trans>
        </span>
      </label>
      <FieldError message={error} />
    </div>
  );
}
