"use client";

import type { SignInFormHooks } from "@/lib/extension-points/sign-in";

/** What the server half (extensions/sign-in) hands to the form: nothing. */
export type SignInFormExtras = null;

/** A visit with nothing to add. */
export const NO_SIGN_IN_EXTRAS: SignInFormExtras = null;

const HOOKS: SignInFormHooks = {
  starting(): void {},
  leaving(): void {},
  stayed(): void {},
  completed(): void {},
  footer: () => null,
};

/** Nothing else runs around a sign-in on an instance. */
export function useSignInForm(_extras: SignInFormExtras): SignInFormHooks {
  return HOOKS;
}
