import type { SiteHostsExtension } from "@/lib/extension-points/site-hosts";

/** Under an instance's sites domain there are only projects and versions. */
export const siteHosts: SiteHostsExtension = {
  route: () => null,
  owns: () => false,
};
