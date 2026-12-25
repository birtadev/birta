import { Trans } from "@lingui/react/macro";

import { StatusPill } from "@/components/ui/status-pill";
import type { ProjectRole } from "@/lib/projects/roles";

/** The role half of the mark, in the words the access block uses for it. */
function RoleWord({ role }: { role: ProjectRole }): React.JSX.Element | null {
  switch (role) {
    case "edit":
      return <Trans>can edit</Trans>;
    case "comment":
      return <Trans>can comment</Trans>;
    case "view":
      return <Trans>can view</Trans>;
    case "owner":
      return null;
  }
}

/**
 * The mark a project someone shared with this account carries —
 * the same pill the publish state uses, because it answers the same kind of question
 * about the site, and an icon of its own read as a control rather than as a state.
 * The role rides in it: it is what tells a member why half the tabs are missing.
 *
 * Its own module rather than a part of site-facts.tsx: the project band renders it on
 * the server, and site-facts is the list's client-side half.
 */
export function SharedMark({ role }: { role: ProjectRole }): React.JSX.Element {
  return (
    <StatusPill>
      <Trans>Shared</Trans>
      <span aria-hidden>·</span>
      <RoleWord role={role} />
    </StatusPill>
  );
}
