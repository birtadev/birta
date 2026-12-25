"use client";

import { Switch } from "@base-ui/react/switch";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field-error";
import { WEBHOOKS_API } from "@/lib/account/paths";
import { cn } from "@/lib/utils";
import type { WebhookView } from "@/lib/webhooks/view";

import { WebhookDialog, type WebhookAgent } from "./webhook-dialog";

/** The address as the row shows it: no scheme, and cut short — its tail is the secret part. */
function shortAddress(url: string): string {
  const bare = url.replace(/^https:\/\//, "").replace(/[?#].*$/, "");
  return bare.length > 36 ? `${bare.slice(0, 35)}…` : bare;
}

/**
 * The webhooks of the account: each with what it listens to, a
 * mark when its last call was refused, a switch and "Edit"; "Add webhook" above.
 */
export function WebhooksSection({
  initial,
  agents,
}: {
  initial: WebhookView[];
  agents: WebhookAgent[];
}): React.JSX.Element {
  const { t } = useLingui();
  const [webhooks, setWebhooks] = useState(initial);
  // undefined — closed; null — a new webhook.
  const [editing, setEditing] = useState<WebhookView | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** What the webhook listens to, in a line. */
  function summary(webhook: WebhookView): string {
    const parts: string[] = [];
    if (webhook.onMessage) {
      if (webhook.messageMode === "all") parts.push(t`My messages: all`);
      else if (webhook.agentScope === "any") parts.push(t`My messages: mentions of my agents`);
      else {
        const names = webhook.handles.map((handle) => `@${handle}`).join(", ");
        parts.push(t`My messages: mentions of ${names}`);
      }
    }
    if (webhook.onLead) parts.push(t`New lead`);
    return [shortAddress(webhook.url), ...parts].join(" · ");
  }

  /** Flip the row's switch; a failed save puts it back. */
  async function flip(webhook: WebhookView, enabled: boolean): Promise<void> {
    setError(null);
    setBusy(webhook.id);
    setWebhooks((rows) => rows.map((row) => (row.id === webhook.id ? { ...row, enabled } : row)));
    try {
      const res = await fetch(`${WEBHOOKS_API}/${webhook.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
    } catch (_e: unknown) {
      setWebhooks((rows) => rows.map((row) => (row.id === webhook.id ? { ...row, enabled: !enabled } : row)));
      setError(t`Could not save. Please try again`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold">
          <Trans>Webhooks</Trans>
        </h2>
        <Button size="sm" onClick={() => setEditing(null)}>
          <Trans>Add webhook</Trans>
        </Button>
      </div>
      <Card variant="outline">
        <CardContent className="flex flex-col divide-y">
          {webhooks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>Call your agent the moment you mention it in a thread, or when a form receives a lead</Trans>
            </p>
          ) : (
            webhooks.map((webhook) => (
              <div key={webhook.id} className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span id={`webhook-${webhook.id}`} className="truncate text-sm font-medium">
                    {webhook.name}
                  </span>
                  <span className="text-xs break-words text-muted-foreground">{summary(webhook)}</span>
                  {webhook.lastFailed ? (
                    <span className="text-xs text-destructive">
                      <Trans>Last delivery failed</Trans>
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="shrink-0 text-sm underline underline-offset-4"
                  onClick={() => setEditing(webhook)}
                >
                  <Trans>Edit</Trans>
                </button>
                <Switch.Root
                  aria-labelledby={`webhook-${webhook.id}`}
                  checked={webhook.enabled}
                  disabled={busy === webhook.id}
                  onCheckedChange={(next) => void flip(webhook, next)}
                  className={cn(
                    "relative h-6 w-10 shrink-0 rounded-full border border-transparent bg-foreground/20 outline-none transition-colors",
                    "focus-visible:ring-3 focus-visible:ring-ring/50 data-[checked]:bg-brand data-[disabled]:opacity-60 dark:data-[checked]:bg-brand-bright",
                  )}
                >
                  <Switch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform data-[checked]:translate-x-[1.125rem]" />
                </Switch.Root>
              </div>
            ))
          )}
        </CardContent>
      </Card>
      <FieldError message={error} />
      {editing !== undefined ? (
        <WebhookDialog
          key={editing?.id ?? "new"}
          webhook={editing}
          agents={agents}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => {
            setWebhooks((rows) =>
              rows.some((row) => row.id === saved.id)
                ? rows.map((row) => (row.id === saved.id ? saved : row))
                : [...rows, saved],
            );
            setEditing(undefined);
          }}
          onDeleted={(id) => {
            setWebhooks((rows) => rows.filter((row) => row.id !== id));
            setEditing(undefined);
          }}
        />
      ) : null}
    </section>
  );
}
