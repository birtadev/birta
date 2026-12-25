"use client";

import { Menu } from "@base-ui/react/menu";
import { Trans } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { personActions, type ActionFacts, type PersonAction } from "@/lib/admin/record-view";
import { cn } from "@/lib/utils";

import { useBanActions } from "./ban-controls";
import { MENU_ITEM, MenuPopup } from "./menu-parts";
import { useInviteLinkActions } from "./invite-link-control";
import { usePasswordActions } from "./password-control";

/** A menu item's name. */
function ActionName({ action }: { action: PersonAction }): React.JSX.Element {
  switch (action) {
    case "generate_password":
      return <Trans>Generate password</Trans>;
    case "generate_new_password":
      return <Trans>Generate a new one</Trans>;
    case "remove_password":
      return <Trans>Remove password</Trans>;
    case "new_invite_link":
      return <Trans>New invite link</Trans>;
    case "ban":
      return <Trans>Ban</Trans>;
    case "lift_ban":
      return <Trans>Lift ban</Trans>;
  }
}

/**
 * Every action on the person in one "Actions" menu. Items with a
 * confirmation or a form open the same windows as before; "Lift ban" and the first
 * password run at once and report a failure on a line under the menu.
 */
export function PersonActions({
  userId,
  who,
  productName,
  facts,
}: {
  userId: string;
  who: string;
  productName: string;
  facts: ActionFacts;
}): React.JSX.Element | null {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const ban = useBanActions({ userId, who, productName });
  const invite = useInviteLinkActions(userId, who);
  const password = usePasswordActions(userId, invite.open);
  const { main, ban: banItems } = personActions(facts);

  /** Run an action that has no window of its own, reporting a failure under the menu. */
  function runNow(action: () => Promise<string | null>): void {
    setPending(true);
    setError(null);
    void action().then((e) => {
      setError(e);
      setPending(false);
    });
  }

  /** What choosing an item does. */
  function choose(action: PersonAction): void {
    setError(null);
    switch (action) {
      case "generate_password":
        return runNow(password.generate);
      case "generate_new_password":
        return password.askReplace();
      case "remove_password":
        return password.askRemove();
      case "new_invite_link":
        return runNow(invite.issue);
      case "ban":
        return ban.askBan();
      case "lift_ban":
        return runNow(ban.liftBan);
    }
  }

  // An account with nothing to do has no menu at all.
  if (main.length === 0 && banItems.length === 0) return null;
  const item = (action: PersonAction): React.JSX.Element => (
    <Menu.Item
      key={action}
      onClick={() => choose(action)}
      className={cn(MENU_ITEM, action === "ban" && "text-destructive")}
    >
      <ActionName action={action} />
    </Menu.Item>
  );
  return (
    <div className="flex flex-col items-end">
      <Menu.Root>
        <Menu.Trigger disabled={pending} className={cn(buttonVariants({ variant: "outline" }), "gap-1.5")}>
          <Trans context="record menu">Actions</Trans>
          <ChevronDown aria-hidden className="size-4" />
        </Menu.Trigger>
        <MenuPopup>
          {main.map(item)}
          {main.length > 0 && banItems.length > 0 ? <Menu.Separator className="-mx-1 my-1 h-px bg-border" /> : null}
          {banItems.map(item)}
        </MenuPopup>
      </Menu.Root>
      <FieldError message={error} className="pt-2" />
      {invite.dialog}
      {password.dialogs}
      {ban.dialog}
    </div>
  );
}
