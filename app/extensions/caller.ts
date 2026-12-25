import type { CallerExtension } from "@/lib/extension-points/caller";

/** The caller is whoever the configured header names (AUTH_CLIENT_IP_HEADER). */
export const caller: CallerExtension = {
  address: () => null,
};
