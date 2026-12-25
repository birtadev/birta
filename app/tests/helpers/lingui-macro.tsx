// A runtime stand-in for @lingui/react/macro, so a component that speaks to the owner
// can be rendered by a test at all.
//
// The real module is compile-time only: Next runs the Lingui macro through SWC, which
// turns `<Trans>Delete lead</Trans>` into a catalog lookup. `bun test` has no such
// transform, so importing the real macro throws before a single assertion runs. What a
// test needs from it is not the translation — the catalogs have their own checks — but
// the message the source declares, which is what these stand-ins hand back.
//
// Wired in by tests/helpers/preload.ts, which resolves the macro specifier here.

import type { ReactNode } from "react";

/** The source message a <Trans> declares, rendered as it stands. */
export function Trans({ children }: { children?: ReactNode }): React.JSX.Element {
  return <>{children}</>;
}

/** A counted message, rendered as the branch the count selects. */
export function Plural({
  value,
  one,
  other,
}: {
  value: number;
  one?: string;
  other: string;
}): React.JSX.Element {
  const chosen = value === 1 ? (one ?? other) : other;
  return <>{chosen.replaceAll("#", String(value))}</>;
}

/** A message declared outside JSX: a tagged template, or a descriptor with a context. */
function t(descriptor: { message: string; context?: string }): string;
function t(strings: TemplateStringsArray, ...values: unknown[]): string;
function t(
  first: TemplateStringsArray | { message: string; context?: string },
  ...values: unknown[]
): string {
  if (!("raw" in first)) return first.message;
  return first.reduce(
    (text, part, index) => text + part + (index < values.length ? String(values[index]) : ""),
    "",
  );
}

// A client component builds its links from the language it is rendering in,
// so the stand-in has to carry one. English unless a test says otherwise: the source
// language, and the one a component renders in by default.
let standInLocale = "en";

/** Render the next components as another language; put "en" back when done. */
export function setStandInLocale(locale: string): void {
  standInLocale = locale;
}

/** The hook a client component reads `t` and the active language off. */
export function useLingui(): { t: typeof t; i18n: { locale: string } } {
  return { t, i18n: { locale: standInLocale } };
}
