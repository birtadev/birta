"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

interface FieldErrorProps {
  message: string | null;
  /**
   * `block` collapses the row's height — the default, for a message under its
   * field. `inline` collapses its width instead, for a message that sits beside
   * its control in a row: zeroing the height there would still reserve the full
   * width and shove the control sideways anyway.
   */
  axis?: "block" | "inline";
  // Spacing for the message itself. It lives inside the clipper, so the gap it
  // adds grows with the message instead of being reserved while collapsed —
  // which is also why callers must not put this in a `gap`-ed flex parent.
  className?: string;
}

/**
 * An inline form error that grows into place instead of landing on one frame: a
 * bare `{error !== null && <p>}` has nothing to transition from, so it pops in
 * and shoves every control under it. Both states stay mounted, the same way the
 * panel's confirmation steps already do.
 */
export function FieldError({
  message,
  axis = "block",
  className,
}: FieldErrorProps): React.JSX.Element {
  // The text outlives its own message by one collapse: dropping it on the frame
  // the row starts closing would blank the line before the height even moves.
  const [shown, setShown] = useState(message ?? "");
  if (message !== null && message !== shown) setShown(message);

  const open = message !== null;
  return (
    <div
      className={cn(
        "grid",
        axis === "block"
          ? "transition-[grid-template-rows,opacity] duration-200 ease-out-quint"
          : "transition-[grid-template-columns,opacity] duration-200 ease-out-quint",
        axis === "block" && (open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"),
        axis === "inline" && (open ? "grid-cols-[1fr] opacity-100" : "grid-cols-[0fr] opacity-0"),
        "motion-reduce:transition-[opacity]",
      )}
      inert={open ? undefined : true}
    >
      <div className="overflow-hidden">
        <p
          className={cn(
            "text-sm text-destructive",
            axis === "inline" && "whitespace-nowrap",
            className,
          )}
        >
          {shown}
        </p>
      </div>
    </div>
  );
}
