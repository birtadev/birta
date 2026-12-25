import { Trans } from "@lingui/react/macro";
import Link from "next/link";

import { BandTop, PanelBand } from "@/components/panel-band";
import { ADMIN_TABS } from "@/extensions/admin-tabs";
import { ADMIN_PATH } from "@/lib/admin/paths";
import { cn } from "@/lib/utils";

/** The section's heading with its tabs; `tab` is the open one's address. */
export function AdminBand({ tab }: { tab: string }): React.JSX.Element {
  const tabClass = (active: boolean): string =>
    cn(
      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
      active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
    );
  return (
    <PanelBand>
      <BandTop>
        <h1 className="text-2xl font-semibold tracking-tight">
          <Trans>Admin</Trans>
        </h1>
      </BandTop>
      <nav className="mt-4 flex gap-1">
        <Link href={ADMIN_PATH} className={tabClass(tab === ADMIN_PATH)} aria-current={tab === ADMIN_PATH ? "page" : undefined}>
          <Trans>People</Trans>
        </Link>
        {ADMIN_TABS.map(({ path, Label }) => (
          <Link key={path} href={path} className={tabClass(tab === path)} aria-current={tab === path ? "page" : undefined}>
            <Label />
          </Link>
        ))}
      </nav>
    </PanelBand>
  );
}
