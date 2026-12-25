"use client";

import { Trans } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { useSignOut } from "@/components/use-sign-out";

/** The ban page's one control besides the support link. */
export function BanSignOut(): React.JSX.Element {
  const { signOut, pending, error } = useSignOut();
  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" disabled={pending} onClick={() => void signOut()}>
        <Trans>Sign out</Trans>
      </Button>
      <FieldError message={error} />
    </div>
  );
}
