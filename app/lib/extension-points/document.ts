import type { Metadata } from "next";

import type { Locale } from "@/lib/locale/locales";

/** What a version adds to the html document every page is drawn in. */
export interface DocumentExtension {
  /** Metadata of the pages that set none of their own, besides the brand title. */
  metadata(locale: Locale): Metadata;
  /** Mounts inside the translation provider, after the page. */
  translatedMounts(): React.ReactNode;
  /** Mounts at the end of the body. */
  mounts(): React.ReactNode;
}
