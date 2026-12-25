// The sparkline geometry: the card's line is smoothed the same way the
// project chart's area is, and smoothing must not invent values the series never
// had — a curve that swings past a peak or under the baseline reads as traffic
// that never happened.

import { expect, test } from "bun:test";

import { sparkPath, type SparkBox } from "@/lib/analytics/spark-path";

// The box the project card draws in.
const BOX: SparkBox = { width: 300, height: 44, pad: 2 };

/** Every coordinate pair in the path, in order: anchor, then two controls and an anchor per cubic. */
function coords(path: string): Array<{ x: number; y: number }> {
  return [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
}

test("the curve never leaves the range of the values it connects", () => {
  // Spikes and troughs in both directions: every sign change is a place a plain
  // spline would overshoot.
  const { line } = sparkPath([0, 1, 0, 20, 3, 3, 12, 0], BOX);
  const points = coords(line);

  // A cubic sits inside the hull of its four points, so containing the controls in
  // the segment's own range proves the drawn curve is contained too.
  for (let i = 0; i + 3 < points.length; i += 3) {
    const top = Math.min(points[i].y, points[i + 3].y);
    const bottom = Math.max(points[i].y, points[i + 3].y);
    for (const c of [points[i + 1], points[i + 2]]) {
      expect(c.y).toBeGreaterThanOrEqual(top - 0.05);
      expect(c.y).toBeLessThanOrEqual(bottom + 0.05);
    }
  }
  // And the whole line stays in the padded box, clear of the stroke's own width.
  expect(Math.min(...points.map((p) => p.y))).toBeGreaterThanOrEqual(BOX.pad - 0.05);
  expect(Math.max(...points.map((p) => p.y))).toBeLessThanOrEqual(BOX.height - BOX.pad + 0.05);
});

test("the anchors land on the values, spanning the full width", () => {
  const values = [0, 5, 10];
  const { line } = sparkPath(values, BOX);
  const anchors = coords(line).filter((_, i) => i % 3 === 0);

  expect(anchors.map((a) => a.x)).toEqual([0, 150, 300]);
  // 10 is the peak, so it sits on the top padding; 0 sits on the floor.
  expect(anchors.map((a) => a.y)).toEqual([42, 22, 2]);
});

test("a period without visits draws a flat line on the floor", () => {
  const { line } = sparkPath([0, 0, 0, 0, 0], BOX);

  expect(coords(line).every((p) => p.y === BOX.height - BOX.pad)).toBe(true);
});

test("fewer than three buckets need no curve", () => {
  // Nothing to smooth between two points, and a lone bucket has no slope at all:
  // both draw a straight segment across the box.
  expect(sparkPath([0, 7], BOX).line).toBe("M0,42.0 L300.0,2.0");
  expect(sparkPath([4], BOX).line).toBe("M0,2.0 L300.0,2.0");
});

test("the area closes down to the baseline", () => {
  const { line, area } = sparkPath([1, 4, 2], BOX);

  expect(area.startsWith(line)).toBe(true);
  expect(area.endsWith(" L300.0,44.0 L0,44.0 Z")).toBe(true);
});

test("an empty series draws nothing", () => {
  expect(sparkPath([], BOX)).toEqual({ line: "", area: "" });
});
