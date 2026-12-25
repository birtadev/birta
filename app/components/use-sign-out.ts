"use client";

import { useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { forgetPerson } from "@/extensions/sign-out";
import { authClient } from "@/lib/auth-client";
import { clearSiteView } from "@/lib/site-view-browser";

/** Signing out with everything the browser forgets on the way; shared by the menu and the ban page. */
export function useSignOut(): {
  signOut: () => Promise<void>;
  pending: boolean;
  error: string | null;
} {
  const router = useRouter();
  const { t } = useLingui();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut(): Promise<void> {
    setPending(true);
    setError(null);
    // finally: HTTP errors land in onError, but a rejected fetch (network down,
    // aborted) would otherwise skip setPending and freeze the control forever.
    try {
      await authClient.signOut({
        fetchOptions: {
          onSuccess: () => {
            forgetPerson();
            // Also cleared on arrival at the sign-in screen, which covers an expiry
            // or a sign-out elsewhere; here because the session is already gone and
            // the navigation below may never happen.
            clearSiteView();
            router.push("/login");
            router.refresh();
          },
          // A swallowed failure looks like a dead control — always say something.
          onError: () => {
            setError(t`Could not sign out. Please try again.`);
          },
        },
      });
    } finally {
      setPending(false);
    }
  }

  return { signOut, pending, error };
}
