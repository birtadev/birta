"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { WEBHOOK_TEST_API, WEBHOOKS_API } from "@/lib/account/paths";
import { field, isWebhookView, type AgentScope, type MessageMode, type WebhookView } from "@/lib/webhooks/view";

/** One of the person's connected agents, as the window lists it. */
export interface WebhookAgent {
  handle: string;
  label: string;
}

type TestState = { kind: "idle" } | { kind: "pending" } | { kind: "ok" } | { kind: "failed"; reason: string | null };

/**
 * The webhook window: name, address and key, the events, and
 * below — delete, a test call and save. Opens empty for a new webhook and filled for
 * an existing one; the key of a saved webhook is never shown, only that there is one.
 */
export function WebhookDialog({
  webhook,
  agents,
  onClose,
  onSaved,
  onDeleted,
}: {
  // null — a new webhook.
  webhook: WebhookView | null;
  agents: WebhookAgent[];
  onClose: () => void;
  onSaved: (webhook: WebhookView) => void;
  onDeleted: (id: string) => void;
}): React.JSX.Element {
  const { t } = useLingui();
  const id = useId();
  const [name, setName] = useState(webhook?.name ?? "");
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [key, setKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [onMessage, setOnMessage] = useState(webhook?.onMessage ?? true);
  const [messageMode, setMessageMode] = useState<MessageMode>(webhook?.messageMode ?? "mention");
  const [agentScope, setAgentScope] = useState<AgentScope>(webhook?.agentScope ?? "any");
  const [handles, setHandles] = useState<string[]>(webhook?.handles ?? []);
  const [onLead, setOnLead] = useState(webhook?.onLead ?? false);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [test, setTest] = useState<TestState>({ kind: "idle" });

  const hasStoredKey = webhook?.hasKey === true && !removeKey;
  // An agent picked earlier and disconnected since stays listed, so the person sees
  // why the webhook stopped firing and can untick it.
  const listed: WebhookAgent[] = [
    ...agents,
    ...handles
      .filter((handle) => !agents.some((agent) => agent.handle === handle))
      .map((handle) => ({ handle, label: handle })),
  ];

  /** The words for a refusal the server names by code. */
  function problemText(code: unknown): string | null {
    switch (code) {
      case "name_required":
        return t`Enter a name`;
      case "name_too_long":
        return t`The name is too long`;
      case "bad_url":
        return t`Enter a public https:// address`;
      case "bad_key":
        return t`The key must be one line without spaces`;
      case "no_events":
        return t`Pick at least one event`;
      case "no_agents":
        return t`Pick at least one agent`;
      case "too_many":
        return t`You have reached the limit of webhooks`;
      default:
        return null;
    }
  }

  function toggleHandle(handle: string, checked: boolean): void {
    setHandles((current) => (checked ? [...new Set([...current, handle])] : current.filter((h) => h !== handle)));
  }

  /** Save the window as it stands and close it. */
  async function save(): Promise<void> {
    setProblem(null);
    setError(null);
    setPending(true);
    try {
      const body = {
        name,
        url,
        ...(key.trim() !== "" ? { key: key.trim() } : removeKey ? { key: null } : {}),
        enabled: webhook?.enabled ?? true,
        onMessage,
        messageMode,
        agentScope,
        handles,
        onLead,
      };
      const res = await fetch(webhook === null ? WEBHOOKS_API : `${WEBHOOKS_API}/${webhook.id}`, {
        method: webhook === null ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const answer: unknown = await res.json().catch(() => null);
      const saved = field(answer, "webhook");
      if (res.ok && isWebhookView(saved)) {
        onSaved(saved);
        return;
      }
      const known = problemText(field(answer, "code"));
      if (known !== null) setProblem(known);
      else setError(t`Could not save. Please try again`);
    } catch (_e: unknown) {
      setError(t`Could not save. Please try again`);
    } finally {
      setPending(false);
    }
  }

  /** Remove the webhook; the first press only asks. */
  async function remove(): Promise<void> {
    if (webhook === null) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const res = await fetch(`${WEBHOOKS_API}/${webhook.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`status ${res.status}`);
      onDeleted(webhook.id);
    } catch (_e: unknown) {
      setError(t`Could not delete. Please try again`);
    } finally {
      setPending(false);
    }
  }

  /** Call the address as typed and say at once whether it took the call. */
  async function sendTest(): Promise<void> {
    setProblem(null);
    setTest({ kind: "pending" });
    try {
      const res = await fetch(WEBHOOK_TEST_API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url,
          ...(key.trim() !== "" ? { key: key.trim() } : {}),
          ...(webhook !== null && hasStoredKey ? { id: webhook.id } : {}),
        }),
      });
      const answer: unknown = await res.json().catch(() => null);
      if (res.ok && field(answer, "ok") === true) {
        setTest({ kind: "ok" });
        return;
      }
      const known = problemText(field(answer, "code"));
      if (res.status === 400 && known !== null) {
        setProblem(known);
        setTest({ kind: "idle" });
        return;
      }
      if (res.status === 429) {
        setTest({ kind: "failed", reason: t`Too many tests. Try again in a minute` });
        return;
      }
      const status = field(answer, "status");
      const reason = field(answer, "reason");
      setTest({
        kind: "failed",
        reason:
          typeof status === "number"
            ? t`The address answered ${status}`
            : reason === "timeout"
              ? t`The address did not answer in time`
              : t`Could not reach the address`,
      });
    } catch (_e: unknown) {
      setTest({ kind: "failed", reason: null });
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg">
          <Dialog.Title className="text-lg font-semibold">
            <Trans>Webhook</Trans>
          </Dialog.Title>
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-name`} className="text-sm font-medium">
                <Trans>Name</Trans>
              </label>
              <Input id={`${id}-name`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-url`} className="text-sm font-medium">
                <Trans>POST to</Trans>
              </label>
              <Input
                id={`${id}-url`}
                type="url"
                inputMode="url"
                placeholder="https://"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setTest({ kind: "idle" });
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-key`} className="flex items-baseline gap-2 text-sm font-medium">
                <Trans>Key</Trans>
                <span className="text-xs font-normal text-muted-foreground">
                  <Trans>optional</Trans>
                </span>
              </label>
              <Input
                id={`${id}-key`}
                type="password"
                autoComplete="off"
                placeholder={hasStoredKey ? t`Saved. Type a new key to replace it` : ""}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setTest({ kind: "idle" });
                }}
              />
              <p className="text-xs text-muted-foreground">
                <Trans>Sent as “Authorization: Bearer &lt;key&gt;”. Copy both from your Grok Bot routine.</Trans>
              </p>
              {hasStoredKey && key === "" ? (
                <button
                  type="button"
                  className="self-start text-xs underline underline-offset-4"
                  onClick={() => setRemoveKey(true)}
                >
                  <Trans>Remove the saved key</Trans>
                </button>
              ) : null}
            </div>

            <fieldset className="flex flex-col gap-3 border-t pt-4">
              <legend className="float-left mb-3 w-full text-sm font-medium">
                <Trans>Events</Trans>
              </legend>
              <div className="flex flex-col gap-2">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={onMessage}
                    onChange={(e) => setOnMessage(e.target.checked)}
                  />
                  <span className="flex flex-col">
                    <Trans>My message in a thread</Trans>
                    <span className="text-xs text-muted-foreground">
                      <Trans>In your projects and projects shared with you</Trans>
                    </span>
                  </span>
                </label>
                {onMessage ? (
                  <div className="flex flex-col gap-2 pl-6" role="radiogroup">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={`${id}-mode`}
                        checked={messageMode === "mention"}
                        onChange={() => setMessageMode("mention")}
                      />
                      <Trans>Only when I mention my agent</Trans>
                    </label>
                    {messageMode === "mention" ? (
                      <div className="flex flex-col gap-2 pl-6" role="radiogroup">
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name={`${id}-scope`}
                            checked={agentScope === "any"}
                            onChange={() => setAgentScope("any")}
                          />
                          <Trans>Any of my agents</Trans>
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name={`${id}-scope`}
                            checked={agentScope === "selected"}
                            onChange={() => setAgentScope("selected")}
                          />
                          <Trans>Selected agents</Trans>
                        </label>
                        {agentScope === "selected" ? (
                          <div className="flex flex-col gap-2 pl-6">
                            {listed.length === 0 ? (
                              <p className="text-xs text-muted-foreground">
                                <Trans>You have no connected agents yet</Trans>
                              </p>
                            ) : (
                              listed.map((agent) => (
                                <label key={agent.handle} className="flex items-center gap-2 text-sm">
                                  <input
                                    type="checkbox"
                                    checked={handles.includes(agent.handle)}
                                    onChange={(e) => toggleHandle(agent.handle, e.target.checked)}
                                  />
                                  {agent.label}
                                  <span className="text-xs text-muted-foreground">@{agent.handle}</span>
                                </label>
                              ))
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={`${id}-mode`}
                        checked={messageMode === "all"}
                        onChange={() => setMessageMode("all")}
                      />
                      <Trans>Every message I write</Trans>
                    </label>
                  </div>
                ) : null}
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={onLead}
                  onChange={(e) => setOnLead(e.target.checked)}
                />
                <span className="flex flex-col">
                  <Trans>New lead</Trans>
                  <span className="text-xs text-muted-foreground">
                    <Trans>A form on a site you own or can edit receives a submission</Trans>
                  </span>
                </span>
              </label>
            </fieldset>

            <FieldError message={problem ?? error} />
            {test.kind === "ok" ? (
              <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
                <Trans>The address accepted the test call</Trans>
              </p>
            ) : test.kind === "failed" ? (
              <p role="status" className="text-sm text-destructive">
                <Trans>The address did not accept the test call</Trans>
                {test.reason === null ? null : <>. {test.reason}</>}
              </p>
            ) : null}

            <div className="flex items-center gap-2 border-t pt-4">
              {webhook !== null ? (
                <button
                  type="button"
                  disabled={pending}
                  className="text-sm text-destructive underline-offset-4 hover:underline disabled:opacity-50"
                  onClick={() => void remove()}
                >
                  {confirmDelete ? <Trans>Delete for good?</Trans> : <Trans>Delete</Trans>}
                </button>
              ) : null}
              <span className="flex-1" />
              <Button
                type="button"
                variant="outline"
                disabled={pending || test.kind === "pending"}
                onClick={() => void sendTest()}
              >
                <Trans>Send test</Trans>
              </Button>
              <Button type="submit" disabled={pending}>
                <Trans>Save</Trans>
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
