import type { Metadata } from "next";

import type { DocumentExtension } from "@/lib/extension-points/document";

/** An instance's pages carry nothing besides the product itself. */
export const documentExtension: DocumentExtension = {
  metadata: (): Metadata => ({}),
  translatedMounts: (): React.ReactNode => null,
  mounts: (): React.ReactNode => null,
};
