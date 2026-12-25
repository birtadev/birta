"use client";

import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyIcon } from "@/components/ui/copy-icon";
import { copyText } from "@/lib/clipboard";
import { COPIED_MS } from "@/lib/panel/files";

export type CopyState = "idle" | "copied" | "failed";

/**
 * Puts a link on the clipboard and reports the outcome: "Copied"
 * for a moment on success; when the clipboard is denied, a line saying so and the link
 * itself in a selected field, so it can still be taken by hand.
 */
export function useCopyLink(url: string): {
  state: CopyState;
  copy: () => Promise<void>;
  dismiss: () => void;
} {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  async function copy(): Promise<void> {
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (!(await putOnClipboard(url))) {
      setState("failed");
      return;
    }
    setState("copied");
    timer.current = window.setTimeout(() => setState("idle"), COPIED_MS);
  }

  return { state, copy, dismiss: () => setState("idle") };
}

/** The browser's clipboard first; a page served over plain http has none and needs the older way. */
async function putOnClipboard(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch (_e: unknown) {
    return copyText(url);
  }
}

/** The text and fallback field that go with a copy outcome. */
export function CopyOutcome({
  state,
  url,
  // Given where the field lies over something else: it takes focus, and leaving it closes it.
  onLeave,
}: {
  state: CopyState;
  url: string;
  onLeave?: () => void;
}): React.JSX.Element | null {
  const { t } = useLingui();
  if (state === "idle") return null;
  if (state === "copied") {
    return (
      <span role="status" className="text-xs text-muted-foreground">
        {t`Copied`}
      </span>
    );
  }
  return (
    <span role="status" className="flex items-center gap-2 text-xs text-destructive">
      {t`Couldn't copy`}
      <input
        readOnly
        value={url}
        aria-label={t`Link`}
        autoFocus={onLeave !== undefined}
        onBlur={onLeave}
        onKeyDown={(event) => {
          if (event.key === "Escape") onLeave?.();
        }}
        onFocus={(event) => event.currentTarget.select()}
        className="w-48 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
      />
    </span>
  );
}

/** The icon button that copies a link, with its outcome shown beside it. */
export function CopyLinkIcon({
  url,
  // The outcome lies over what is beside the button instead of pushing it, where the
  // width is fixed.
  floating = false,
}: {
  url: string;
  floating?: boolean;
}): React.JSX.Element {
  const { t } = useLingui();
  const { state, copy, dismiss } = useCopyLink(url);
  return (
    <span className="relative z-10 inline-flex items-center gap-2">
      {floating && state !== "idle" ? (
        <span className="absolute right-full z-10 mr-1 w-max rounded-md border bg-popover px-2 py-1 shadow-sm">
          <CopyOutcome state={state} url={url} onLeave={dismiss} />
        </span>
      ) : (
        <CopyOutcome state={state} url={url} />
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={() => void copy()}
        aria-label={t`Copy link`}
        title={t`Copy link`}
      >
        <CopyIcon copied={state === "copied"} />
      </Button>
    </span>
  );
}
