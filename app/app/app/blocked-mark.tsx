import { Trans } from "@lingui/react/macro";

import { StatusPill } from "@/components/ui/status-pill";

/**
 * The mark of a project an admin blocked or whose owner is banned, in
 * the same pill as the shared mark: it is a state of the site, not a control.
 */
export function BlockedMark(): React.JSX.Element {
  return (
    <StatusPill className="text-destructive">
      <Trans>Blocked</Trans>
    </StatusPill>
  );
}
