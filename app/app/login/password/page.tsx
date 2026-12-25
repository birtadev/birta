import type { Metadata } from "next";

import { SignInScreen } from "../screen";

// Same as the address step it shares a screen with: not a landing surface.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The password step under its own address. A password is issued from
 * outside the product, so the person who was given one is told where to use it —
 * an app catalogue's reviewer opening a demo account should land on the pair of
 * fields, not hunt for the link under the code form.
 *
 * Everything else is the sign-in screen exactly as /login serves it: the same
 * destinations, the same redirect for someone already signed in, and the link back
 * to the code, which switches the step in place and keeps the address typed.
 */
export default async function PasswordLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  return <SignInScreen searchParams={searchParams} initialStep="password" />;
}
