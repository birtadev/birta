import { Trans } from "@lingui/react/macro";

import type { ProjectRole } from "@/lib/projects/roles";

/** How the reader stands in a project, in the words of the lists' "Role" column. */
export function RoleName({ role }: { role: ProjectRole }): React.JSX.Element {
  switch (role) {
    case "owner":
      return <Trans>Owner</Trans>;
    case "edit":
      return <Trans>Can edit</Trans>;
    case "comment":
      return <Trans>Can comment</Trans>;
    case "view":
      return <Trans>Can view</Trans>;
  }
}
