import { Trans } from "@lingui/react/macro";

import type { FilesSection } from "@/lib/panel/files";

/** The name of a project list, the same in the menu and over the list. */
export function SectionName({ section }: { section: FilesSection }): React.JSX.Element {
  switch (section) {
    case "home":
      return <Trans>Home</Trans>;
    case "mine":
      return <Trans>My projects</Trans>;
    case "shared":
      return <Trans>Shared with me</Trans>;
  }
}

/** The heading of a project list. */
export function SectionTitle({ section }: { section: FilesSection }): React.JSX.Element {
  return (
    <h1 className="text-2xl font-semibold tracking-tight">
      <SectionName section={section} />
    </h1>
  );
}
