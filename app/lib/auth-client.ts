import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Browser-side auth client; same-origin, so no baseURL needed. */
export const authClient = createAuthClient({
  plugins: [emailOTPClient()],
});
