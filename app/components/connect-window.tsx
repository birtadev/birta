"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import { useState } from "react";

import { ConnectBlock } from "@/components/connect-block";
import { ConnectItem } from "@/components/connect-item";

/** The menu item with its window: the connect block of an empty list, at hand on every page. */
export function ConnectWindow({ mcpUrl }: { mcpUrl: string }): React.JSX.Element {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);

  return (
    <>
      <ConnectItem onOpen={() => setOpen(true)} />
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40" />
          <Dialog.Popup
            aria-label={t`Connect your agent`}
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border bg-popover p-6 text-popover-foreground shadow-lg outline-none"
          >
            <Dialog.Close
              aria-label={t`Close`}
              className="absolute top-3 right-3 grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
            <ConnectBlock mcpUrl={mcpUrl} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
