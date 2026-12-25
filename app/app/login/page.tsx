import type { Metadata } from "next";

import { SignInScreen } from "./screen";

// Sign-in is not a landing surface — keep it out of search results.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Sign-in entry point; lives outside the (admin) group so it is never guarded. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  return <SignInScreen searchParams={searchParams} />;
}
