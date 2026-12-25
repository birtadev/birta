"use client";

import { Trans } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";

/** The list could not be loaded: say so and offer a retry, never an empty list. */
export default function FilesError({ reset }: { reset: () => void }): React.JSX.Element {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-start gap-3 px-6 pt-8">
      <p role="alert" className="text-sm text-muted-foreground">
        <Trans>Couldn&apos;t load files</Trans>
      </p>
      <Button variant="outline" onClick={() => reset()}>
        <Trans>Refresh</Trans>
      </Button>
    </main>
  );
}
