import { cn } from "@/lib/utils";

/**
 * The panel's page header as its own material: a tinted strip under
 * the app header carrying the title, the primary action and the facts about what
 * the page is showing. Shared by the project page and the dashboard so both
 * surfaces open with the same shape.
 *
 * No top border — the sticky app header already draws that line, and two
 * hairlines a pixel apart read as a rendering artifact.
 */
export function PanelBand({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="border-b bg-muted/45">
      <div className="mx-auto w-full max-w-6xl px-6 py-6">{children}</div>
    </div>
  );
}

/**
 * The band's top line: identity on the left, the one primary action on the right.
 *
 * min-h-9 is the height of that action (a default-size button). Pages that have
 * none — an unpublished project — would otherwise render a band 4px shorter than
 * their neighbours, so moving between them nudged the whole page.
 */
export function BandTop({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">{children}</div>
  );
}

/**
 * The facts row. `grid-flow-col` with `auto-cols-fr` splits the row evenly by
 * however many facts the caller passes, so a page with three facts and a page
 * with four both stay flush without either declaring a column count.
 */
export function BandFacts({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <dl className="mt-5 grid grid-cols-1 sm:auto-cols-fr sm:grid-flow-col">{children}</dl>
  );
}

/**
 * A sentence the band carries under its facts, with the way out of it on the right: a
 * limit the owner has run into, such as the space of this project being nearly gone.
 *
 * One component, one look: every strip of this kind is the alarm colour. It was two
 * looks before — a tinted one for a ceiling and a red one for space — and two strips
 * saying the same kind of thing in different colours read as two different kinds of
 * thing. Whatever the band says here, the owner cannot do the next thing until they
 * act on it, so it gets the colour that says exactly that.
 */
export function BandNote({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3">
      <p className="text-sm">{children}</p>
      {action !== undefined && <div className="ml-auto">{action}</div>}
    </div>
  );
}

/**
 * One fact: its quiet label over the value, hairline-separated from its neighbours.
 *
 * `fill` is for a fact that is a counted limit: the figure stays the value,
 * and how full the limit is sits under it as the same bar every other limit uses. It
 * rides inside the value rather than under the band, because it is the same answer.
 */
export function Fact({
  label,
  children,
  fill,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  fill?: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-0.5 border-t py-3 first:border-t-0 sm:border-t-0 sm:border-l sm:py-0 sm:pl-5 sm:first:border-l-0 sm:first:pl-0",
        className,
      )}
    >
      <dt className="text-xs text-muted-foreground">{label}</dt>
      {fill === undefined ? (
        <dd className="truncate text-sm">{children}</dd>
      ) : (
        // The clipping moves onto the figure: the bar under it is a block of its own
        // and a truncating parent would cut it to a sliver.
        <dd className="text-sm">
          <span className="block truncate">{children}</span>
          <span className="mt-2 block max-w-44">{fill}</span>
        </dd>
      )}
    </div>
  );
}
