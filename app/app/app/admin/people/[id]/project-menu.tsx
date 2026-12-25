"use client";

import { useMailEnabled } from "@/components/mail-context";
import { Menu } from "@base-ui/react/menu";
import { Trans, useLingui } from "@lingui/react/macro";
import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { FieldError } from "@/components/ui/field-error";
import { ADMIN_API } from "@/lib/admin/paths";
import { cn } from "@/lib/utils";

import { adminFetch } from "../../admin-fetch";
import { ConfirmDialog } from "../../confirm-dialog";
import { MENU_ITEM, MenuPopup } from "./menu-parts";

/**
 * A project row's "⋯" menu: "Block" with its confirmation, or "Unblock"
 * at once.
 */
export function ProjectMenu({
  projectId,
  name,
  address,
  blocked,
}: {
  projectId: string;
  name: string;
  address: string;
  // The project's own block; a block that comes from the owner's ban is lifted with the ban.
  blocked: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const mail = useMailEnabled();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = t`Could not do this. Please try again.`;

  /** Send the change and re-read the record; null when it went through. */
  async function send(method: "PUT" | "DELETE"): Promise<string | null> {
    try {
      const res = await adminFetch(`${ADMIN_API}/projects/${encodeURIComponent(projectId)}/block`, method);
      router.refresh();
      return res.ok ? null : failed;
    } catch (_e: unknown) {
      return failed;
    }
  }

  /** Unblock straight from the menu; a failure shows under it. */
  function unblock(): void {
    setPending(true);
    setError(null);
    void send("DELETE").then((e) => {
      setError(e);
      setPending(false);
    });
  }

  return (
    <div className="flex flex-col items-end">
      <Menu.Root>
        <Menu.Trigger
          disabled={pending}
          aria-label={t`Project actions`}
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-foreground/5"
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </Menu.Trigger>
        <MenuPopup>
          {blocked ? (
            <Menu.Item onClick={unblock} className={MENU_ITEM}>
              <Trans>Unblock</Trans>
            </Menu.Item>
          ) : (
            <Menu.Item
              onClick={() => {
                setError(null);
                setOpen(true);
              }}
              className={cn(MENU_ITEM, "text-destructive")}
            >
              <Trans>Block</Trans>
            </Menu.Item>
          )}
        </MenuPopup>
      </Menu.Root>
      <FieldError message={error} className="pt-1 text-right" />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={<Trans>Block</Trans>}
        destructive
        confirmLabel={<Trans>Block</Trans>}
        question={
          mail ? (
            <Trans>
              Block {name} ({address})? Its site will stop opening, and nobody will be able to change the project.
              The owner will get an email about it.
            </Trans>
          ) : (
            <Trans>
              Block {name} ({address})? Its site will stop opening, and nobody will be able to change the project.
            </Trans>
          )
        }
        onConfirm={() => send("PUT")}
      />
    </div>
  );
}
