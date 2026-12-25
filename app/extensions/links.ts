import { BIRTA_SITE } from "@/lib/brand/site";
import type { LinksExtension } from "@/lib/extension-points/links";

/** On an instance the person's administrator is the support and opens the accounts. */
export const links: LinksExtension = {
  supportEmail: () => null,
  productSite: () => BIRTA_SITE,
  makeOwnPage: () => null,
};
