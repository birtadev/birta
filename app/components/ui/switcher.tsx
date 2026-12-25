"use client";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The panel's one-line switch: a row of toggles of which exactly one is pressed —
 * the analytics period and the shape of the site list. Kept in
 * one place because two of them sit side by side on the dashboard, where a difference
 * in how they behave or how they read would be visible.
 *
 * Named as a group rather than left as bare buttons: side by side they are otherwise
 * a run of five toggles with nothing saying where one switch ends and the next
 * begins.
 */
export function Switcher<T extends string>({
  label,
  options,
  labels,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  labels: Record<T, string>;
  value: T;
  onChange: (next: T) => void;
}): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn(
            buttonVariants({ variant: option === value ? "secondary" : "ghost", size: "xs" }),
          )}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  );
}
