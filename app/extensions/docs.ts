import { BIRTA_SITE } from "@/lib/brand/site";

/** The address of a documentation page: an instance has none of its own, so the site's section for instances. */
export function docsAddress(page: "" | `/${string}` = ""): string {
  return `${BIRTA_SITE}/docs/self-hosting${page}`;
}
