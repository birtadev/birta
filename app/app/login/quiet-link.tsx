"use client";

// The look of every secondary action under a sign-in step: muted text that reads as a
// link. The screen has one action per step, and these are for when it did not go to
// plan, so they stay quiet next to it.

/** A button that looks like a muted link, with the same keyboard focus ring as Button. */
export function QuietLink({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="rounded-sm text-muted-foreground underline decoration-muted-foreground/40 underline-offset-3 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
