"use client";

import { Trans } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";

import { CopyLinkButton } from "@/app/app/projects/[slug]/versions/copy-link-button";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A version's address, as the two things anyone does with it: open it to leave
 * remarks, or take it to hand to someone else. Shared by the
 * three surfaces that offer a version: the history row, the draft card and the
 * dashboard's site list.
 *
 * One segmented control rather than a link with a button loitering beside it. The
 * pair was already meant to read as one thing — it used to be pulled together with
 * a negative offset — but nothing said which half did what, and the icon read as a
 * third action on the row. Inside one border split by a hairline, the halves are
 * legible as what they are: the label leaves the panel, the icon stays.
 *
 * `lead` is what the version is worth on the surface it sits on: a row of history
 * offers this quietly, a draft has nothing else worth doing to it.
 *
 * `label` is for surfaces where the version is not already named around the control.
 * On the project's own pages the row says which version it is, so the default reads
 * as the action alone; the dashboard list names projects, not versions, so its rows
 * put the number in the label instead.
 */
export function ReviewLink({
  url,
  lead = "ghost",
  label,
}: {
  url: string;
  lead?: "ghost" | "solid";
  label?: React.ReactNode;
}): React.JSX.Element {
  const solid = lead === "solid";
  return (
    // relative z-10: on the dashboard list this sits inside a row or a card whose
    // name link is stretched over the whole surface by its own `::after`.
    // That cover is positioned and would paint above a static control, swallowing
    // every click meant for either half — the address link beside it carries the same
    // pair for the same reason. Harmless on the project's own pages, which have no
    // such cover.
    <span
      className={cn(
        "relative z-10 inline-flex items-stretch overflow-hidden rounded-[min(var(--radius-md),10px)] border",
        solid ? "border-transparent" : "border-border bg-background shadow-xs",
      )}
    >
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={cn(
          buttonVariants({ variant: solid ? "default" : "ghost", size: "sm" }),
          "rounded-none border-0",
        )}
      >
        {label ?? <Trans>Review &amp; comment</Trans>}
        <ExternalLink className="size-3.5" aria-hidden />
      </a>
      {/* The divider belongs to the copy half so it cannot fall out of step with the
          fill beside it: one element carries both the seam and the ground. */}
      <CopyLinkButton
        url={url}
        className={cn(
          "rounded-none border-0 border-l",
          solid
            ? "border-primary-foreground/25 bg-primary text-primary-foreground hover:bg-primary/80 hover:text-primary-foreground"
            : "border-border",
        )}
      />
    </span>
  );
}
