import { Trans } from "@lingui/react/macro";

import type { LeadFieldType } from "@/lib/publish";

/**
 * What a field collects, in the owner's words. A switch rather than a
 * lookup table because every branch has to be a `<Trans>` the extractor can see —
 * a map of plain strings would ship untranslated.
 */
export function FieldTypeLabel({ type }: { type: LeadFieldType }): React.JSX.Element {
  switch (type) {
    case "short_text":
      return <Trans>short text</Trans>;
    case "long_text":
      return <Trans>long text</Trans>;
    case "email":
      return <Trans>email</Trans>;
    case "phone":
      return <Trans>phone</Trans>;
    case "number":
      return <Trans>number</Trans>;
    case "date":
      return <Trans>date</Trans>;
    case "single_choice":
      return <Trans>one of several</Trans>;
    case "multi_choice":
      return <Trans>several of several</Trans>;
    case "consent":
      return <Trans>consent</Trans>;
  }
}
