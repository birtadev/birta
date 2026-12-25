import { Trans } from "@lingui/react/macro";
import Link from "next/link";
import { connection } from "next/server";

import { buttonVariants } from "@/components/ui/button";

/** Drawn per request: one image serves every instance, so the build knows no instance's settings. */
export async function notFoundRenders(): Promise<void> {
  await connection();
}

/** The answer to an address nothing matched; the way back is the instance's root. */
export function NotFoundPage(): React.JSX.Element {
  return (
    <main className="mx-auto flex max-w-3xl flex-col items-center gap-6 px-6 py-24 text-center">
      <h1 className="text-3xl font-semibold">
        <Trans>Page not found</Trans>
      </h1>
      <Link href="/" className={buttonVariants({ variant: "outline" })}>
        <Trans>Back to the start</Trans>
      </Link>
    </main>
  );
}
