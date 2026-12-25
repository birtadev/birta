/**
 * Birta's mark as geometry rather than as a component: the panel draws it with React
 * (components/birta-mark.tsx), and a published site carries it as a string of markup
 * built on the server (lib/site/badge.ts), where a React renderer must not be loaded
 * at all — Next refuses `react-dom/server` inside a route. Both read the same numbers
 * from here, so the brand has one shape and one place to change it.
 *
 * What the shape is and why it is cut this way is documented with the component.
 */

/** The mass: a superellipse running below the horizon, as one path. */
export const MARK_MASS =
  "M12 27.12C12.05 26.57 12.11 24.81 12.31 23.81C12.52 22.81 12.84 21.93 13.25 21.1" +
  "C13.65 20.27 14.17 19.51 14.76 18.83C15.35 18.16 16.04 17.55 16.79 17.05" +
  "C17.54 16.55 18.38 16.13 19.28 15.82C20.19 15.52 21.13 15.3 22.22 15.2" +
  "C23.3 15.09 24.7 15.09 25.78 15.2C26.87 15.3 27.81 15.52 28.72 15.82" +
  "C29.62 16.13 30.46 16.55 31.21 17.05C31.96 17.55 32.65 18.16 33.24 18.83" +
  "C33.83 19.51 34.35 20.27 34.75 21.1C35.16 21.93 35.48 22.81 35.69 23.81" +
  "C35.89 24.81 35.95 26.57 36 27.12L36 30.65Q36 32.25 34.4 32.25L13.6 32.25" +
  "Q12 32.25 12 30.65Z";

/** Reflection trail: width, y, height, opacity — the ramp the slot starts. */
export const MARK_TRAIL: readonly [number, number, number, number][] = [
  [15, 33.7, 1.4, 0.6],
  [10.2, 36.2, 1.2, 0.38],
  [6, 38.5, 1, 0.22],
];

/** The compact cut widens the slot: below ~20px the narrow one closes up. */
export function markSlotHeight(compact: boolean): number {
  return compact ? 1.95 : 1.55;
}

/** The hair continuing the horizon outward, thicker on the compact cut. */
export function markHairHeight(compact: boolean): number {
  return compact ? 1.1 : 0.95;
}

/** The horizon, as a second subpath knocked out of the mass by even-odd fill. */
export function markSlotPath(compact: boolean): string {
  const slot = markSlotHeight(compact);
  return `M10 ${30 - slot / 2}H38V${30 + slot / 2}H10Z`;
}

/**
 * The compact cut as bare markup, sized on the element itself: a published page
 * carries none of our CSS, so width and height cannot come from a class, and
 * `currentColor` leaves the colour to whatever the mark is put on.
 */
export function markSvgString(size: number): string {
  const hair = markHairHeight(true);
  const y = 30 - hair / 2;
  return (
    `<svg viewBox="0 0 48 48" width="${size}" height="${size}" fill="currentColor"` +
    ` aria-hidden="true" style="display:block;flex:none;width:${size}px;height:${size}px">` +
    `<path d="${MARK_MASS}${markSlotPath(true)}" fill-rule="evenodd"/>` +
    `<rect x="1.6" y="${y}" width="10.8" height="${hair}"/>` +
    `<rect x="35.6" y="${y}" width="10.8" height="${hair}"/>` +
    `</svg>`
  );
}
