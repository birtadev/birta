import { Card, CardContent } from "@/components/ui/card";

import { DomainCard, type DomainState } from "./domain-card";

/**
 * The project's own-domain tile.
 *
 * One component for both places the tile stands — the settings tab, and the project's
 * page before its first publish, where there is no tab bar yet — so the two never drift.
 */
export function DomainTile({
  projectSlug,
  domain,
  targetIp,
  cnameTarget,
}: {
  projectSlug: string;
  domain: DomainState | null;
  targetIp: string;
  cnameTarget: string;
}): React.JSX.Element {
  return (
    <Card variant="outline">
      <CardContent>
        <DomainCard
          projectSlug={projectSlug}
          domain={domain}
          targetIp={targetIp}
          cnameTarget={cnameTarget}
          className=""
        />
      </CardContent>
    </Card>
  );
}
