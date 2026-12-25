import { Check, Copy } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Copy affordance that cross-fades into its confirmation instead of swapping on
 * one frame. Both icons stay mounted — a conditional render has nothing to
 * transition from. Colour is inherited, so each surface keeps its own palette.
 */
export function CopyIcon({ copied }: { copied: boolean }): React.JSX.Element {
  // `scale`, not `transform`: Tailwind v4's scale-* utilities write the individual
  // scale property, so a transform-only transition list would leave the shrink
  // un-animated and only the fade would run.
  const base =
    "col-start-1 row-start-1 size-4 transition-[opacity,scale] duration-200 ease-out-quint motion-reduce:scale-100 motion-reduce:delay-0";
  // The incoming glyph waits for the outgoing one to clear. Cross-fading both at
  // once in the same spot reads as an instant swap rather than a transition,
  // because the eye only ever sees the blend. 200ms + 75ms stays under the 300ms
  // UI budget.
  const enter = "delay-75";
  const leave = "scale-75 opacity-0";
  return (
    <span className="relative grid size-4 place-items-center">
      <Copy aria-hidden className={cn(base, copied ? leave : enter)} />
      <Check aria-hidden className={cn(base, copied ? enter : leave)} />
    </span>
  );
}
