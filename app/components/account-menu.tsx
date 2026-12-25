"use client";

import { Menu } from "@base-ui/react/menu";
import { Plural, Trans } from "@lingui/react/macro";
import { BookOpen, ChevronsUpDown, LogOut, Settings, ShieldCheck } from "lucide-react";
import Link from "next/link";

import { FieldError } from "@/components/ui/field-error";
import { useSignOut } from "@/components/use-sign-out";
import { accountInitials, accountNick } from "@/lib/account/nick";
import type { PanelHelp } from "@/lib/extension-points/panel";
import { cn } from "@/lib/utils";

const ITEM =
  "flex min-h-9 cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

const ICON = { "aria-hidden": true, className: "size-4 shrink-0 text-muted-foreground", strokeWidth: 1.75 } as const;

/** The person's round mark; `dot` says there is something unread behind it. */
function Avatar({ name, dot }: { name: string; dot: boolean }): React.JSX.Element {
  return (
    <span
      aria-hidden
      className="relative grid size-8.5 shrink-0 place-items-center rounded-full bg-brand text-xs font-semibold text-brand-foreground"
    >
      {accountInitials(name)}
      {dot && (
        <span
          data-slot="unread-dot"
          className="absolute -top-px -right-px size-2.5 rounded-full border-2 border-sidebar bg-destructive"
        />
      )}
    </span>
  );
}

/** The name with the email under it, as the row and the top of its menu both show them. */
function NameAndEmail({ name, email }: { name: string; email: string }): React.JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
      <span className="truncate text-sm font-medium text-foreground">{name}</span>
      <span className="truncate text-xs text-muted-foreground">{email}</span>
    </span>
  );
}

/**
 * The person's own menu: the row with their name opens what belongs to the account
 * rather than to a site, so that none of it takes a line of the side menu. A person
 * without a name goes by the part of their email before the "@".
 */
export function AccountMenu({
  placement,
  help,
  name,
  email,
  docsHref,
  settingsHref,
  adminHref,
}: {
  // "menu": the bottom row of the side menu, whose popup opens upward;
  // "strip": the round mark alone in the folded menu of a narrow screen.
  placement: "menu" | "strip";
  help: PanelHelp | null;
  name: string;
  email: string;
  docsHref: string;
  settingsHref: string;
  // The admin section, only for an account with the admin mark.
  adminHref: string | null;
}): React.JSX.Element {
  const { signOut, pending, error } = useSignOut();
  const shownName = name.trim() || accountNick(email);
  const unread = help?.unread ?? 0;
  const inMenu = placement === "menu";

  return (
    <div className={inMenu ? "flex flex-col" : "flex items-center"}>
      {/* The message sits beside the trigger in the strip, growing out of zero
          width so the mark glides left instead of being shoved. */}
      <FieldError message={error} axis="inline" className="pr-2" />
      <Menu.Root>
        <Menu.Trigger
          className={cn(
            "flex cursor-pointer items-center gap-2.5 outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-foreground/5",
            inMenu ? "w-full rounded-xl p-2" : "rounded-full",
          )}
        >
          <Avatar name={shownName} dot={unread > 0} />
          {inMenu ? (
            <>
              <NameAndEmail name={shownName} email={email} />
              <ChevronsUpDown {...ICON} />
            </>
          ) : (
            <span className="sr-only">{email}</span>
          )}
          {unread > 0 && (
            <span className="sr-only">
              {" "}
              <Plural value={unread} one="# unread reply" other="# unread replies" />
            </span>
          )}
        </Menu.Trigger>

        <Menu.Portal>
          <Menu.Positioner
            side={inMenu ? "top" : "bottom"}
            align={inMenu ? "start" : "end"}
            sideOffset={6}
            className="z-50"
          >
            <Menu.Popup className="w-[max(var(--anchor-width),14rem)] origin-[var(--transform-origin)] rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out-quint data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
              <div className="flex items-center gap-2.5 px-2 pt-1 pb-2.5">
                <Avatar name={shownName} dot={false} />
                <NameAndEmail name={shownName} email={email} />
              </div>
              <Menu.LinkItem closeOnClick render={<Link href={settingsHref} />} className={ITEM}>
                <Settings {...ICON} />
                <Trans>Settings</Trans>
              </Menu.LinkItem>
              {adminHref !== null && (
                <Menu.LinkItem closeOnClick render={<Link href={adminHref} />} className={ITEM}>
                  <ShieldCheck {...ICON} />
                  <Trans>Admin</Trans>
                </Menu.LinkItem>
              )}
              <Menu.LinkItem closeOnClick render={<Link href={docsHref} />} className={ITEM}>
                <BookOpen {...ICON} />
                <Trans>Docs</Trans>
              </Menu.LinkItem>
              {help !== null && (
                <Menu.Item closeOnClick onClick={help.open} className={ITEM}>
                  <help.Icon {...ICON} />
                  {help.label}
                </Menu.Item>
              )}
              <Menu.Separator className="my-1 h-px bg-border" />
              <Menu.Item closeOnClick disabled={pending} onClick={() => void signOut()} className={ITEM}>
                <LogOut {...ICON} />
                <Trans>Sign out</Trans>
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}
