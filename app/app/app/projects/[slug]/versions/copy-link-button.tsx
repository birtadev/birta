"use client";

import { useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyIcon } from "@/components/ui/copy-icon";

/**
 * The copy half of a version's address control (see review-link.tsx): the same
 * address the link opens, put on the clipboard so it can be handed to someone else.
 * Icon-only — the labelled link it is joined to already says what the address is —
 * and sized to the `sm` link so the pair keeps one height.
 *
 * `className` is how the group reshapes it into a segment: square corners and the
 * hairline seam belong to the arrangement, not to the button.
 *
 * Clipboard access needs a secure context and can be denied; the address stays
 * visible through the link's own context menu, so a failure is left silent
 * rather than given an error surface of its own.
 */
export function CopyLinkButton({
  url,
  className,
}: {
  url: string;
  className?: string;
}): React.JSX.Element {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      // Revert so a second copy gives feedback again.
      window.setTimeout(() => setCopied(false), 1500);
    } catch (_e: unknown) {
      // Nothing to report: the link itself remains copyable by hand.
    }
  }

  const label = copied ? t`Link copied` : t`Copy link`;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={className}
      onClick={() => void copy()}
      aria-label={label}
      title={label}
    >
      <CopyIcon copied={copied} />
    </Button>
  );
}
