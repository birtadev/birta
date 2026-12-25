import {
  MARK_MASS,
  MARK_TRAIL,
  markHairHeight,
  markSlotPath,
} from "@/lib/brand/mark";

/**
 * Birta's mark: one mass whose horizon is a slot cut through it, continued
 * outward by a hair of the same tone, with a reflection trail below.
 *
 * The mass is a superellipse (n 2.22) rather than a circle, and it runs 2.25
 * below the horizon so the horizon never becomes a separate bar propping the
 * disc up — that reads as a hat at every stroke weight. Above the slot sits
 * exactly 62 % of the diameter, which is the silhouette the brand was chosen on.
 *
 * Colour comes from `currentColor`, so callers set it with text utilities:
 * `text-brand dark:text-brand-bright` keeps the mark on the theme's own accent
 * pair (deep teal on light, bright teal on the dark console) with no new colour.
 *
 * `compact` is the small-size cut: below ~20 px the trail silts up and the slot
 * closes, so it drops the trail and widens the slot. Both cuts share the mass,
 * so swapping one for the other at a size boundary is invisible.
 */
export function BirtaMark({
  variant = "full",
  className,
}: {
  variant?: "full" | "compact";
  className?: string;
}): React.JSX.Element {
  const compact = variant === "compact";
  const hair = markHairHeight(compact);
  // The slot is a second subpath knocked out of the mass by even-odd fill: a real
  // hole, so the mark needs no mask (and no unique id) to sit on any background.
  // The geometry itself lives in lib/brand/mark, shared with the markup a published
  // site carries.
  const slotPath = markSlotPath(compact);

  return (
    <svg
      viewBox="0 0 48 48"
      className={className}
      fill="currentColor"
      role="img"
      aria-hidden
    >
      <path d={`${MARK_MASS}${slotPath}`} fillRule="evenodd" />
      <rect x="1.6" y={30 - hair / 2} width="10.8" height={hair} />
      <rect x="35.6" y={30 - hair / 2} width="10.8" height={hair} />
      {!compact &&
        MARK_TRAIL.map(([w, y, h, opacity]) => (
          <rect
            key={y}
            x={24 - w / 2}
            y={y}
            width={w}
            height={h}
            rx={h / 2}
            opacity={opacity}
          />
        ))}
    </svg>
  );
}
