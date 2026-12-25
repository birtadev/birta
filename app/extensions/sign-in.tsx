import type { SignInFormExtras } from "@/extensions/sign-in-form";
import type { SignInEntry, SignInVisit } from "@/lib/extension-points/sign-in";

/** An instance's sign-in screen returns only to the usual places. */
export function signInEntry(_visit: SignInVisit): SignInEntry<SignInFormExtras> {
  return { returnTo: null, overridesSite: false, leavesPanel: false, note: null, form: null };
}
