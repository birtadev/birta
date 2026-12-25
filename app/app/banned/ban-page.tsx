import { Trans } from "@lingui/react/macro";

import { APPEAL_SUBJECT } from "@/lib/admin/paths";

import { BanSignOut } from "./ban-sign-out";

/**
 * All a banned person sees of the panel, at any of its addresses: why,
 * where to appeal, and the way out. Nothing else of the panel is rendered behind it.
 */
export function BanPage({ reason, supportEmail }: { reason: string; supportEmail: string | null }): React.JSX.Element {
  const mailto = `mailto:${supportEmail}?subject=${encodeURIComponent(APPEAL_SUBJECT)}`;
  const link = supportEmail !== null && (
    <a href={mailto} className="underline underline-offset-4">
      {supportEmail}
    </a>
  );
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-16">
      <h1 className="text-2xl font-semibold">
        <Trans>Your account is suspended</Trans>
      </h1>
      <p className="text-muted-foreground">
        {reason}{" "}
        {supportEmail === null ? (
          <Trans>If you believe this is a mistake, contact your administrator.</Trans>
        ) : (
          <Trans>If you believe this is a mistake, write to {link}.</Trans>
        )}
      </p>
      <div>
        <BanSignOut />
      </div>
    </main>
  );
}
