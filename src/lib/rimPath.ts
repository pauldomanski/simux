


/** Half a point: the centre line of a one point rim. */
export const RIM_INSET = 0.5;

/** A corner is drawn as this many points, the first and the last on the straight sides beside it. */
export const RIM_CORNER_POINTS = 7;

/** Degrees between two points of a corner: a quarter turn in six steps, 15 degrees. */
const RIM_CORNER_STEP = 90 / (RIM_CORNER_POINTS - 1);

export interface RimStop {
  /** The distance along the path from the first stop over the whole length: 0 at the first stop, 1 at the last. */
  offset: number;
  /** Points from the box's left edge to the light's centre. */
  x: number;
  /** Points from the box's top edge to the light's centre. */
  y: number;
}

export interface RimPath {
  /** Clockwise from the top edge just past the top left corner, 29 of them; the last stop is the first again. */
  stops: RimStop[];
  /** The path's length in points, the sum of its straight steps. */
  length: number;
}

/** cos and sin of a whole number of degrees, exact where the answer is 0 or 1, so the quarter points land on the
 *  straight sides and the path closes on its first stop. */
function unit(degrees: number): [number, number] {
  const turn = ((degrees % 360) + 360) % 360;
  if (turn === 0) return [1, 0];
  if (turn === 90) return [0, 1];
  if (turn === 180) return [-1, 0];
  if (turn === 270) return [0, -1];
  const radians = (degrees * Math.PI) / 180;
  return [Math.cos(radians), Math.sin(radians)];
}

/** A coordinate held to a billionth of a point, so arithmetic dust never shows as 257.00000000000006. */
function snap(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

/**
 * The stops of the rim's centre line round a box of this width and height (points) with this corner radius, and the
 * path's length. The radius is the box's own: clamped to half the shorter side, as the browser clamps a corner, and
 * never under the half point, below which the centre line turns a square corner.
 */
export function rimPath(width: number, height: number, radius: number): RimPath {
  const w = Number.isFinite(width) && width > 0 ? width : 0;
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  const asked = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const corner = Math.max(RIM_INSET, Math.min(asked, w / 2, h / 2));
  const bend = corner - RIM_INSET;
  /* Each corner's centre and the angle of its first point: top right, bottom right, bottom left, top left. */
  const corners: Array<[number, number, number]> = [
    [w - corner, corner, -90],
    [w - corner, h - corner, 0],
    [corner, h - corner, 90],
    [corner, corner, 180],
  ];
  const points: Array<[number, number]> = [[snap(corner), RIM_INSET]];
  for (const [cx, cy, from] of corners) {
    for (let k = 0; k < RIM_CORNER_POINTS; k += 1) {
      const [cos, sin] = unit(from + k * RIM_CORNER_STEP);
      points.push([snap(cx + bend * cos), snap(cy + bend * sin)]);
    }
  }
  /* THE PATH CLOSES WHERE IT BEGAN: the top left corner's last point is the first stop, exactly. */
  points[points.length - 1] = [points[0][0], points[0][1]];

  const along: number[] = [0];
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    along.push(length);
  }
  const last = points.length - 1;
  const stops = points.map(([x, y], i): RimStop => ({
    offset: i === 0 ? 0 : i === last ? 1 : length > 0 ? Math.min(1, along[i] / length) : i / last,
    x,
    y,
  }));
  return { stops, length };
}
