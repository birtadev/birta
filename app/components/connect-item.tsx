"use client";

import { Trans } from "@lingui/react/macro";
import { Plug } from "lucide-react";

/** The menu's way to connect an agent; it stays after one is connected, for the next. */
export function ConnectItem({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      data-slot="connect-item"
      onClick={onOpen}
      className="flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg border bg-background px-2.5 py-1.5 text-left text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Plug aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
      <Trans>Connect your agent</Trans>
    </button>
  );
}
