"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { ToolGrid } from "@/components/tool-grid";
import { Button, buttonVariants } from "@/components/ui/button";
import { CopyIcon } from "@/components/ui/copy-icon";
import { docsAddress } from "@/extensions/docs";
import { copyText, selectTextOf } from "@/lib/clipboard";
import { instanceConnectPrompt, instancePluginCommands } from "@/lib/connect/snippets";
import { CONNECT_TOOLS, type ConnectTool } from "@/lib/connect/tools";

/** The first step on an instance: pick a tool and hand it a prompt that names this instance. */
export function ConnectBlock({ mcpUrl }: { mcpUrl: string }): React.JSX.Element {
  const { t } = useLingui();
  const [tool, setTool] = useState<ConnectTool>(CONNECT_TOOLS[0]);
  const commands =
    tool.slug === "claude-code" || tool.slug === "codex" ? instancePluginCommands(tool.slug, mcpUrl) : null;

  return (
    <section className="flex w-full max-w-2xl flex-col gap-5">
      <div className="space-y-2">
        <h2 className="text-2xl font-semibold tracking-tight">
          <Trans>Connect your agent</Trans>
        </h2>
        <p className="text-sm text-muted-foreground">
          <Trans>Choose the tool you use to create pages.</Trans>
        </p>
      </div>
      <ToolGrid
        selected={tool.slug}
        onSelect={(slug) => setTool(CONNECT_TOOLS.find((entry) => entry.slug === slug) ?? CONNECT_TOOLS[0])}
      />
      <dl className="flex flex-col gap-4 text-sm">
        {commands !== null && (
          <CopyRow key={tool.slug} label={t`Install the plugin in your terminal`} text={commands} mono />
        )}
        <CopyRow
          key="prompt"
          label={commands !== null ? t`Then paste this to ${tool.label}` : t`Paste this to ${tool.label}`}
          text={instanceConnectPrompt(mcpUrl, docsAddress())}
        />
      </dl>
      <a
        href={docsAddress(`/${tool.slug}`)}
        target="_blank"
        rel="noreferrer"
        className={buttonVariants({ variant: "outline", size: "lg", className: "self-start px-5" })}
      >
        <Trans>How to connect</Trans>
      </a>
    </section>
  );
}

/** A text to take along: selected by a press, copied by the button. */
function CopyRow({ label, text, mono = false }: { label: string; text: string; mono?: boolean }): React.JSX.Element {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    setCopied(await copyText(text));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <dt className="font-medium">{label}</dt>
      <dd className="flex items-start gap-2 rounded-lg border bg-muted/40 py-2 pr-2 pl-3">
        <span
          className={
            "min-w-0 flex-1 self-center leading-relaxed break-words whitespace-pre-wrap " +
            (mono ? "font-mono text-xs" : "text-sm")
          }
          onClick={(e) => selectTextOf(e.currentTarget)}
        >
          {text}
        </span>
        <Button type="button" variant="outline" size="sm" aria-label={t`Copy: ${label}`} onClick={() => void copy()}>
          <CopyIcon copied={copied} />
          {copied ? <Trans>Copied</Trans> : <Trans>Copy</Trans>}
        </Button>
      </dd>
    </div>
  );
}
