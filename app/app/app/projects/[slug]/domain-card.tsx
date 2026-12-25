"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { BookOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyIcon } from "@/components/ui/copy-icon";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";
import { docsAddress } from "@/extensions/docs";
import { useLocaleHref } from "@/lib/locale/use-locale-href";
import { cn } from "@/lib/utils";

export type DomainStatus = "pending" | "active";

export interface DomainState {
  domain: string;
  status: DomainStatus;
}

interface DomainCardProps {
  projectSlug: string;
  domain: DomainState | null;
  // What the owner points their registrar at: an A record to our IP (for a root
  // domain) or a CNAME to the project's standard address (for a subdomain).
  targetIp: string;
  cnameTarget: string;
  // Outer-section classes: the pre-publish page keeps the default flat spacing,
  // the Settings tab embeds the card in its own framed block.
  className?: string;
}

interface DomainResponse {
  status?: DomainStatus;
  verified?: boolean;
  code?: string;
  error?: string;
}

/** Read the known fields off an unvalidated JSON body without asserting its shape. */
function parseDomainResponse(value: unknown): DomainResponse {
  if (typeof value !== "object" || value === null) return {};
  const result: DomainResponse = {};
  if ("status" in value && (value.status === "pending" || value.status === "active")) {
    result.status = value.status;
  }
  if ("verified" in value && typeof value.verified === "boolean") result.verified = value.verified;
  if ("code" in value && typeof value.code === "string") result.code = value.code;
  if ("error" in value && typeof value.error === "string") result.error = value.error;
  return result;
}

/**
 * The "Domain" section of the project card: connect a branded domain,
 * see what to set at the registrar, verify on demand, and disconnect. The
 * standard project address keeps working in every state.
 */
export function DomainCard({
  projectSlug,
  domain,
  targetIp,
  cnameTarget,
  className = "mt-8",
}: DomainCardProps): React.JSX.Element {
  return (
    <section className={className}>
      <h2 className="text-base font-semibold">
        <Trans>Domain</Trans>
      </h2>
      {domain === null ? (
        <ConnectForm projectSlug={projectSlug} />
      ) : (
        <ConnectedDomain
          projectSlug={projectSlug}
          domain={domain}
          targetIp={targetIp}
          cnameTarget={cnameTarget}
        />
      )}
    </section>
  );
}

/** Link to the step-by-step docs; opens in a new tab so the card keeps its state. */
function GuideLink(): React.JSX.Element {
  const localeHref = useLocaleHref();
  return (
    <a
      href={localeHref(docsAddress("/custom-domain"))}
      target="_blank"
      rel="noreferrer"
      className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground hover:underline"
    >
      <BookOpen className="size-3.5" aria-hidden />
      <Trans>How to connect your domain</Trans>
    </a>
  );
}

/** Connect a new domain: an input and a button, mirroring the create form. */
function ConnectForm({ projectSlug }: { projectSlug: string }): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function messageForCode(code: string | undefined): string {
    if (code === "taken") return t`That domain is already active on another project. Pick another.`;
    if (code === "project-has-domain")
      return t`This project already has a domain. Refresh the page.`;
    if (code === "invalid")
      return t`That does not look like a valid domain. Enter a domain like example.com.`;
    // An answer this form does not know is not evidence about the domain typed into it.
    return t`Could not connect the domain. Please try again.`;
  }

  async function connect(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectSlug)}/domain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain: value }),
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      const body = parseDomainResponse(await res.json().catch(() => null));
      setError(messageForCode(body.code));
    } catch (_e: unknown) {
      setError(t`Could not connect the domain. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="mt-3 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <p className="text-sm text-muted-foreground">
        <Trans>Open your site on your own domain instead of the standard address.</Trans>
      </p>
      <GuideLink />
      {/* Row and message in one gap-less wrapper: a collapsed error is a
          zero-height child, so the form's gap-3 would reserve 12px under the
          input for good. */}
      <div className="flex flex-col">
        <div className="flex gap-2">
          <Input
            value={value}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
            placeholder="example.com"
          />
          <Button type="submit" disabled={pending || value.trim().length === 0}>
            <Trans>Connect domain</Trans>
          </Button>
        </div>
        <FieldError message={error} className="pt-3" />
      </div>
    </form>
  );
}

/** A connected domain: its status, setup instructions while pending, and controls. */
function ConnectedDomain({
  projectSlug,
  domain,
  targetIp,
  cnameTarget,
}: {
  projectSlug: string;
  domain: DomainState;
  targetIp: string;
  cnameTarget: string;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [pending, setPending] = useState(false);
  const [notPointed, setNotPointed] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A successful check flips the card locally before the refresh repaints it from
  // the server: the one moment worth watching here — the domain going live — then
  // plays as the pill and the setup block changing state, not as a repaint.
  const [verified, setVerified] = useState(false);
  const isActive = domain.status === "active" || verified;

  async function verify(): Promise<void> {
    setPending(true);
    setError(null);
    setNotPointed(false);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectSlug)}/domain/verify`,
        { method: "POST" },
      );
      const body = parseDomainResponse(await res.json().catch(() => null));
      if (res.ok && body.verified === true) {
        setVerified(true);
        router.refresh();
        return;
      }
      if (res.ok) {
        // Reached us, but the domain does not point here yet — try again later.
        setNotPointed(true);
        return;
      }
      if (res.status === 429) {
        setError(t`Too many checks. Please try again in a moment.`);
        return;
      }
      if (body.code === "taken") {
        setError(
          t`This domain is now active on another project. Disconnect it here and connect a different one.`,
        );
        return;
      }
      setError(t`Could not check the domain. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not check the domain. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  async function disconnect(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectSlug)}/domain`, {
        method: "DELETE",
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      setError(t`Could not disconnect the domain. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not disconnect the domain. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    // No frame of its own: every caller now renders this inside an outline tile, and a
    // border here made a box inside a box.
    <div className="mt-3 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{domain.domain}</span>
        {/* One pill vocabulary across the panel: the brand dot marks a
            working state, and waiting for DNS stays neutral — nothing is broken,
            the provider is just slow, and a second accent colour would say
            otherwise.

            Both pills stay mounted in one grid cell, so verification cross-fades
            between them instead of swapping on a frame, and the cell is as wide
            as the wider label either way. */}
        <span className="grid justify-items-end">
          <span
            className={cn(
              "col-start-1 row-start-1 transition-opacity duration-200 ease-out-quint",
              !isActive && "opacity-0",
            )}
            inert={isActive ? undefined : true}
          >
            <StatusPill live>
              <Trans>Active · secured</Trans>
            </StatusPill>
          </span>
          <span
            className={cn(
              "col-start-1 row-start-1 transition-opacity duration-200 ease-out-quint",
              isActive && "opacity-0",
            )}
            inert={isActive ? true : undefined}
          >
            <StatusPill>
              <Trans>Waiting for DNS</Trans>
            </StatusPill>
          </span>
        </span>
      </div>

      {/* Two collapsing blocks rather than a conditional render: exactly one is
          open at a time, so verification closes the setup instructions and opens
          the confirmation in one movement. The wrapper carries no gap — a
          collapsed child would otherwise keep its share of it. */}
      <div className="flex flex-col">
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-out-quint motion-reduce:transition-[opacity]",
            isActive ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
          inert={isActive ? undefined : true}
        >
          <div className="overflow-hidden">
            <p className="text-sm text-muted-foreground">
              <Trans>Your site opens on your own domain over a secure connection.</Trans>
            </p>
          </div>
        </div>

        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-out-quint motion-reduce:transition-[opacity]",
            isActive ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
          )}
          inert={isActive ? true : undefined}
        >
          <div className="overflow-hidden">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                <Trans>
                  Add one of these records at your domain provider so the domain points to us, then
                  verify:
                </Trans>
              </p>
              {/* A record for a root domain (example.com); CNAME for a subdomain
                  (www.example.com) — either resolves to us and passes verification. */}
              <RecordRow type="A" hint={t`for a root domain`} value={targetIp} />
              <RecordRow type="CNAME" hint={t`for a subdomain`} value={cnameTarget} />
              {notPointed && (
                <p className="text-sm text-muted-foreground">
                  <Trans>
                    The domain does not point to us yet. Changes at your provider can take a while —
                    try again later.
                  </Trans>
                </p>
              )}
              <GuideLink />
            </div>
          </div>
        </div>

        <FieldError message={error} className="pt-4" />
      </div>

      {/* The button row and the confirmation copy share one wrapper, so the
          card's gap-4 never applies to a collapsed child — it would otherwise
          reserve 16px of dead space whenever the confirmation is closed. The
          paragraph's own top padding sits inside its clipper and grows with it. */}
      <div className="flex flex-col">
        {/* No gap on the row: Verify collapses along its own axis when the domain
            goes active, and its right margin rides inside the clipper so the
            spacing disappears with it instead of leaving 8px behind. */}
        <div className="flex flex-wrap items-center">
          <div
            className={cn(
              "grid transition-[grid-template-columns,opacity] duration-300 ease-out-quint motion-reduce:transition-[opacity]",
              isActive ? "grid-cols-[0fr] opacity-0" : "grid-cols-[1fr] opacity-100",
            )}
            inert={isActive ? true : undefined}
          >
            <div className="overflow-hidden">
              <Button className="mr-2" disabled={pending} onClick={() => void verify()}>
                <Trans>Verify</Trans>
              </Button>
            </div>
          </div>
          {/* Both states stay mounted — a conditional render has nothing to
              transition from — and they share one grid cell, so the row's width
              is the wider of the two and the buttons never shift sideways. A
              height collapse is wrong for horizontal siblings: grid-rows-[0fr]
              zeroes the height only, and the collapsed wrapper would still
              reserve its full width — the width collapse Verify uses above is
              the horizontal counterpart. */}
          <div className="grid">
            <div
              className={cn(
                "col-start-1 row-start-1 transition-opacity duration-200 ease-out-quint",
                confirmingRemove && "opacity-0",
              )}
              inert={confirmingRemove ? true : undefined}
            >
              <Button variant="ghost" disabled={pending} onClick={() => setConfirmingRemove(true)}>
                <Trans>Disconnect domain</Trans>
              </Button>
            </div>

            <div
              className={cn(
                "col-start-1 row-start-1 flex flex-wrap items-center gap-2 transition-opacity duration-200 ease-out-quint",
                !confirmingRemove && "opacity-0",
              )}
              inert={confirmingRemove ? undefined : true}
            >
              <Button variant="destructive" disabled={pending} onClick={() => void disconnect()}>
                <Trans>Disconnect</Trans>
              </Button>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => setConfirmingRemove(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </div>
        </div>

        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint motion-reduce:transition-[opacity]",
            confirmingRemove ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
          inert={confirmingRemove ? undefined : true}
        >
          <div className="overflow-hidden">
            <p className="pt-3 text-sm text-muted-foreground">
              <Trans>
                Disconnect this domain? The site stops opening on it and the domain is freed.
              </Trans>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** One DNS record line with its value and a copy button. */
function RecordRow({
  type,
  hint,
  value,
}: {
  type: string;
  hint: string;
  value: string;
}): React.JSX.Element {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (_e: unknown) {
      // Clipboard can be unavailable (permissions/insecure context); the value is
      // visible to select and copy by hand, so a failure needs no error surface.
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-sm">
      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">{type}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{hint}</span>
      <span className="ml-auto truncate">{value}</span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={t`Copy`}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <CopyIcon copied={copied} />
      </button>
    </div>
  );
}
