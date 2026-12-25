// The dashboard sparkline's geometry: a bucketed visitor series turned into the
// two SVG paths a project card draws. It lives here rather than inside the card so
// the curve can be unit-tested — its shape has to keep matching the project
// chart's, and nothing on screen tells you when it quietly drifts.

export interface SparkBox {
  width: number;
  height: number;
  /** Room kept above the peak and below the floor so the stroke is not clipped. */
  pad: number;
}

export interface SparkPaths {
  /** The stroked line through the values; empty for an empty series. */
  line: string;
  /** The same line closed down to the baseline, for the tint underneath. */
  area: string;
}

/** Zero counts as positive, the way d3 signs it: a flat run then gets a tangent of 0. */
function sign(x: number): number {
  return x < 0 ? -1 : 1;
}

/** A tenth of a pixel is finer than the screen resolves; more only bloats the markup. */
function fmt(n: number): string {
  return n.toFixed(1);
}

/**
 * Monotone cubic tangents (Fritsch–Carlson) — the ones d3's `curveMonotoneX`, and
 * so recharts' `type="monotone"`, computes for evenly spaced points. Monotone
 * rather than a plain spline: a Catmull-Rom curve overshoots after a spike and
 * would swing the line below the baseline its fill sits on.
 */
function tangents(ys: number[], step: number): number[] {
  const secant = ys.slice(1).map((y, i) => (y - ys[i]) / step);
  const m: number[] = [];
  for (let i = 1; i < ys.length - 1; i++) {
    const a = secant[i - 1];
    const b = secant[i];
    // A sign change means a local peak or trough: the limit collapses to zero
    // there, which is what stops the curve from sailing past it.
    m[i] = (sign(a) + sign(b)) * Math.min(Math.abs(a), Math.abs(b), Math.abs(a + b) / 4);
  }
  // The two ends have one neighbour each, so their tangent is the one-sided slope:
  // the outer secant corrected by the tangent just inside it.
  m[0] = (3 * secant[0] - m[1]) / 2;
  m[ys.length - 1] = (3 * secant[secant.length - 1] - m[ys.length - 2]) / 2;
  return m;
}

/**
 * The line through `values` and the area under it, scaled to `box`. Drawn by hand
 * instead of mounting a chart per card: a sparkline needs no axes, no tooltip and
 * no chart runtime, and a grid of projects would otherwise pull one in per site.
 */
export function sparkPath(values: number[], box: SparkBox): SparkPaths {
  const { width, height, pad } = box;
  if (values.length === 0) return { line: "", area: "" };

  // A flat series would divide by zero; a max of at least 1 keeps it on the floor.
  const max = Math.max(1, ...values);
  const y = (v: number): number => height - pad - (v / max) * (height - pad * 2);
  // A single bucket has no slope to draw, so it reads as a level line across the box.
  const ys = values.length === 1 ? [y(values[0]), y(values[0])] : values.map(y);
  const step = width / (ys.length - 1);
  const xs = ys.map((_, i) => i * step);

  let line = `M0,${fmt(ys[0])}`;
  if (ys.length === 2) {
    line += ` L${fmt(width)},${fmt(ys[1])}`;
  } else {
    const m = tangents(ys, step);
    // A cubic per segment, its control points a third of the way in along each
    // endpoint's tangent — the standard Hermite-to-Bezier conversion.
    const dx = step / 3;
    for (let i = 0; i < ys.length - 1; i++) {
      line +=
        ` C${fmt(xs[i] + dx)},${fmt(ys[i] + dx * m[i])}` +
        ` ${fmt(xs[i + 1] - dx)},${fmt(ys[i + 1] - dx * m[i + 1])}` +
        ` ${fmt(xs[i + 1])},${fmt(ys[i + 1])}`;
    }
  }

  return { line, area: `${line} L${fmt(width)},${fmt(height)} L0,${fmt(height)} Z` };
}
