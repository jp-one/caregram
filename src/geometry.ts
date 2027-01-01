export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface RelationSegment {
  a: Point;
  b: Point;
}

export interface MemberArea {
  center: Point;
  rect: Rect;
}

export interface HouseholdOutline {
  path: string;
  loops: Point[][];
  labelPoint: Point;
}

export interface CurveRoute {
  p0: Point;
  c1: Point;
  c2: Point;
  p3: Point;
  samples: Point[];
  mid: Point;
  path: string;
}

export interface EcomapRouteOptions {
  from: Point;
  to: Point;
  fromId: string;
  toId: string;
  center: Point;
  others: Array<{ id: string; center: Point }>;
  nodeRadius: number;
  /** Extra clearance kept outside each other person's symbol. */
  nodeClearance?: number;
  /** Bounding boxes of text and marks outside person symbols. */
  supplementaryAreas?: Rect[];
  relationSegments: RelationSegment[];
  bounds: Rect;
  existingRoutes?: Point[][];
  wave?: boolean;
}

// The outline is built by morphological opening: erode the member envelope,
// then dilate it. Convex corners inherit HOUSEHOLD_OPENING_RADIUS, leaving a
// margin above the 24px minimum curve radius after smoothing and spline output.
const HOUSEHOLD_ENVELOPE_RADIUS = 42;
const HOUSEHOLD_OPENING_RADIUS = 30;
const HOUSEHOLD_EXCLUDE_RADIUS = 66;
const HOUSEHOLD_TEXT_MARGIN = 6;
const HOUSEHOLD_EDGE_BULGE_MAX = 28;
const HOUSEHOLD_ENDPAD_MAX = 14;
const HOUSEHOLD_SPLINE_SAMPLES = 8;
const HOUSEHOLD_GRID_STEP = 6;
const HOUSEHOLD_DENSE_STEP = 2;
const HOUSEHOLD_SMOOTH_WIDTH = 6;
const HOUSEHOLD_OUTPUT_SPACING = 4;

function fmt(value: number, precision = 1): string {
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distancePointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distance(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function distancePointToPolyline(p: Point, points: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    best = Math.min(best, distancePointToSegment(p, points[i], points[i + 1]));
  }
  if (points.length === 1) best = distance(p, points[0]);
  return best;
}

function segmentsCross(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): boolean {
  const cross = (p: Point, q: Point, r: Point): number =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);
  return (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  );
}

export function cubicPoint(
  p0: Point,
  c1: Point,
  c2: Point,
  p3: Point,
  t: number,
): Point {
  const mt = 1 - t;
  return {
    x:
      mt ** 3 * p0.x +
      3 * mt * mt * t * c1.x +
      3 * mt * t * t * c2.x +
      t ** 3 * p3.x,
    y:
      mt ** 3 * p0.y +
      3 * mt * mt * t * c1.y +
      3 * mt * t * t * c2.y +
      t ** 3 * p3.y,
  };
}

function sampleCubic(
  p0: Point,
  c1: Point,
  c2: Point,
  p3: Point,
  steps: number,
): Point[] {
  const points: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    points.push(cubicPoint(p0, c1, c2, p3, i / steps));
  }
  return points;
}

export function catmullRomPath(
  points: Point[],
  closed: boolean,
  endpoints?: { start: Point; end: Point },
  precision = 1,
): string {
  const f = (value: number): string => fmt(value, precision);
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${f(points[0].x)} ${f(points[0].y)}`;
  if (n === 2) {
    return `M ${f(points[0].x)} ${f(points[0].y)} Q ${f(
      (points[0].x + points[1].x) / 2,
    )} ${f((points[0].y + points[1].y) / 2)} ${f(points[1].x)} ${f(
      points[1].y,
    )}`;
  }

  const parts: string[] = [`M ${f(points[0].x)} ${f(points[0].y)}`];
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i += 1) {
    const p0 = closed
      ? points[(i - 1 + n) % n]
      : points[Math.max(0, i - 1)];
    const p1 = points[i % n];
    const p2 = points[(i + 1) % n];
    const p3 = closed
      ? points[(i + 2) % n]
      : points[Math.min(n - 1, i + 2)];
    let c1 = {
      x: p1.x + (p2.x - p0.x) / 6,
      y: p1.y + (p2.y - p0.y) / 6,
    };
    let c2 = {
      x: p2.x - (p3.x - p1.x) / 6,
      y: p2.y - (p3.y - p1.y) / 6,
    };
    if (!closed && endpoints) {
      const segmentLength = distance(p1, p2);
      if (i === 0) {
        c1 = {
          x: p1.x + endpoints.start.x * (segmentLength / 6),
          y: p1.y + endpoints.start.y * (segmentLength / 6),
        };
      }
      if (i === segments - 1) {
        c2 = {
          x: p2.x - endpoints.end.x * (segmentLength / 6),
          y: p2.y - endpoints.end.y * (segmentLength / 6),
        };
      }
    }
    parts.push(
      `C ${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(
        p2.x,
      )} ${f(p2.y)}`,
    );
  }
  if (closed) parts.push("Z");
  return parts.join(" ");
}

function resampleClosedLoop(points: Point[], spacing: number): Point[] {
  if (points.length < 3) return points;
  const segmentLengths: number[] = [];
  let perimeter = 0;
  for (let i = 0; i < points.length; i += 1) {
    const next = points[(i + 1) % points.length];
    const segmentLength = distance(points[i], next);
    segmentLengths.push(segmentLength);
    perimeter += segmentLength;
  }
  if (perimeter < 1) return points;
  const count = Math.max(8, Math.round(perimeter / spacing));
  const result: Point[] = [];
  let segmentIndex = 0;
  let segmentStart = 0;
  for (let k = 0; k < count; k += 1) {
    const target = (perimeter * k) / count;
    while (
      segmentIndex < segmentLengths.length - 1 &&
      segmentStart + segmentLengths[segmentIndex] < target
    ) {
      segmentStart += segmentLengths[segmentIndex];
      segmentIndex += 1;
    }
    const segmentLength = segmentLengths[segmentIndex];
    const t = segmentLength > 0 ? (target - segmentStart) / segmentLength : 0;
    const from = points[segmentIndex];
    const to = points[(segmentIndex + 1) % points.length];
    result.push({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
    });
  }
  return result;
}

function smoothClosedLoop(points: Point[], sigma: number): Point[] {
  if (points.length < 3 || sigma <= 0) return points;
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const weights: number[] = [];
  let weightSum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    weights.push(w);
    weightSum += w;
  }
  const n = points.length;
  const result: Point[] = [];
  for (let i = 0; i < n; i += 1) {
    let x = 0;
    let y = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const point = points[(i + k + n) % n];
      const w = weights[k + radius] / weightSum;
      x += point.x * w;
      y += point.y * w;
    }
    result.push({ x, y });
  }
  return result;
}

function convexHull(points: Point[]): Point[] {
  const unique: Point[] = [];
  for (const point of points) {
    if (!unique.some((p) => p.x === point.x && p.y === point.y)) {
      unique.push(point);
    }
  }
  if (unique.length <= 2) return unique;
  const sorted = [...unique].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const point of sorted) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const point = sorted[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function sampleClosedCatmullRom(
  points: Point[],
  samplesPerSegment: number,
): Point[] {
  const n = points.length;
  if (n < 3) return points;
  const result: Point[] = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1 = {
      x: p1.x + (p2.x - p0.x) / 6,
      y: p1.y + (p2.y - p0.y) / 6,
    };
    const c2 = {
      x: p2.x - (p3.x - p1.x) / 6,
      y: p2.y - (p3.y - p1.y) / 6,
    };
    for (let s = 0; s < samplesPerSegment; s += 1) {
      result.push(cubicPoint(p1, c1, c2, p2, s / samplesPerSegment));
    }
  }
  return result;
}

function buildEnvelopeSkeleton(hull: Point[]): Point[] {
  if (hull.length < 2) return hull;
  if (hull.length === 2) {
    const [a, b] = hull;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const bulge = Math.min(HOUSEHOLD_EDGE_BULGE_MAX, len * 0.16);
    const endPad = Math.min(HOUSEHOLD_ENDPAD_MAX, len * 0.08);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const control: Point[] = [
      { x: a.x - ux * endPad, y: a.y - uy * endPad },
      { x: mid.x + nx * bulge, y: mid.y + ny * bulge },
      { x: b.x + ux * endPad, y: b.y + uy * endPad },
      { x: mid.x - nx * bulge, y: mid.y - ny * bulge },
    ];
    return sampleClosedCatmullRom(control, HOUSEHOLD_SPLINE_SAMPLES);
  }
  const control: Point[] = [];
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const bulge = Math.min(HOUSEHOLD_EDGE_BULGE_MAX, len * 0.16);
    const nx = dy / len;
    const ny = -dx / len;
    control.push(a);
    control.push({
      x: (a.x + b.x) / 2 + nx * bulge,
      y: (a.y + b.y) / 2 + ny * bulge,
    });
  }
  return sampleClosedCatmullRom(control, HOUSEHOLD_SPLINE_SAMPLES);
}

function pointInPolygon(p: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function signedDistanceToClosedLoop(p: Point, loop: Point[]): number {
  let minDistance = Infinity;
  for (let i = 0; i < loop.length; i += 1) {
    minDistance = Math.min(
      minDistance,
      distancePointToSegment(p, loop[i], loop[(i + 1) % loop.length]),
    );
  }
  return pointInPolygon(p, loop) ? -minDistance : minDistance;
}

function signedDistanceToLoops(p: Point, loops: Point[][]): number {
  let minDistance = Infinity;
  let inside = false;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i += 1) {
      minDistance = Math.min(
        minDistance,
        distancePointToSegment(p, loop[i], loop[(i + 1) % loop.length]),
      );
    }
    if (pointInPolygon(p, loop)) inside = !inside;
  }
  if (!isFinite(minDistance)) return minDistance;
  return inside ? -minDistance : minDistance;
}

interface FieldSample {
  inside: (x: number, y: number) => number;
}

function expandMemberHullPoints(
  members: Point[],
  memberAreas: MemberArea[],
  envelopeRadius: number,
  margin: number,
): Point[] {
  const result = [...members];
  const target = Math.max(0, envelopeRadius - margin);
  for (const { center, rect } of memberAreas) {
    const corners: Point[] = [
      { x: rect.minX, y: rect.minY },
      { x: rect.maxX, y: rect.minY },
      { x: rect.minX, y: rect.maxY },
      { x: rect.maxX, y: rect.maxY },
    ];
    for (const corner of corners) {
      const dx = center.x - corner.x;
      const dy = center.y - corner.y;
      const dist = Math.hypot(dx, dy);
      if (dist > target && dist > 0) {
        result.push({
          x: corner.x + (dx / dist) * target,
          y: corner.y + (dy / dist) * target,
        });
      }
    }
  }
  return result;
}

function buildErodedHouseholdField(
  hull: Point[],
  others: Point[],
  erosionRadius: number,
): FieldSample {
  const skeleton = buildEnvelopeSkeleton(hull);
  const inwardOffset = erosionRadius - HOUSEHOLD_ENVELOPE_RADIUS;
  return {
    inside: (x: number, y: number): number => {
      const p = { x, y };
      let signed =
        skeleton.length >= 3
          ? signedDistanceToClosedLoop(p, skeleton) + inwardOffset
          : Infinity;
      for (const other of others) {
        signed = Math.max(
          signed,
          HOUSEHOLD_EXCLUDE_RADIUS + erosionRadius - distance(p, other),
        );
      }
      return signed;
    },
  };
}

function buildDilatedHouseholdField(
  erodedLoops: Point[][],
  dilationRadius: number,
): FieldSample {
  return {
    inside: (x: number, y: number): number => {
      return (
        signedDistanceToLoops({ x, y }, erodedLoops) - dilationRadius
      );
    },
  };
}

function buildSingleMemberField(
  center: Point,
  others: Point[],
): FieldSample {
  return {
    inside: (x: number, y: number): number => {
      const p = { x, y };
      let signed = distance(p, center) - HOUSEHOLD_OPENING_RADIUS;
      for (const other of others) {
        signed = Math.max(
          signed,
          HOUSEHOLD_EXCLUDE_RADIUS - distance(p, other),
        );
      }
      return signed;
    },
  };
}

function marchingSquares(
  field: FieldSample,
  bounds: Rect,
  step: number,
): Point[][] {
  const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / step));
  const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / step));
  const values: number[][] = [];
  for (let j = 0; j <= rows; j += 1) {
    const row: number[] = [];
    const y = bounds.minY + j * step;
    for (let i = 0; i <= cols; i += 1) {
      const x = bounds.minX + i * step;
      row.push(field.inside(x, y));
    }
    values.push(row);
  }

  const pointCache = new Map<string, Point>();
  const edgePoint = (
    key: string,
    ax: number,
    ay: number,
    av: number,
    bx: number,
    by: number,
    bv: number,
  ): Point => {
    const cached = pointCache.get(key);
    if (cached) return cached;
    const denominator = av - bv;
    let t = 0.5;
    if (Math.abs(denominator) > 1e-9) {
      t = Math.max(0, Math.min(1, av / denominator));
    }
    const point = { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
    pointCache.set(key, point);
    return point;
  };

  const segments: Array<[string, string]> = [];
  for (let j = 0; j < rows; j += 1) {
    const y0 = bounds.minY + j * step;
    const y1 = y0 + step;
    for (let i = 0; i < cols; i += 1) {
      const x0 = bounds.minX + i * step;
      const x1 = x0 + step;
      const vTL = values[j][i];
      const vTR = values[j][i + 1];
      const vBR = values[j + 1][i + 1];
      const vBL = values[j + 1][i];
      let mask = 0;
      if (vTL < 0) mask |= 1;
      if (vTR < 0) mask |= 2;
      if (vBR < 0) mask |= 4;
      if (vBL < 0) mask |= 8;
      if (mask === 0 || mask === 15) continue;

      const edgeId = (edge: 0 | 1 | 2 | 3): string => {
        if (edge === 0) return `h:${i}:${j}`;
        if (edge === 1) return `v:${i + 1}:${j}`;
        if (edge === 2) return `h:${i}:${j + 1}`;
        return `v:${i}:${j}`;
      };
      const getPoint = (edge: 0 | 1 | 2 | 3): Point => {
        if (edge === 0) {
          return edgePoint(
            edgeId(edge),
            x0,
            y0,
            vTL,
            x1,
            y0,
            vTR,
          );
        }
        if (edge === 1) {
          return edgePoint(
            edgeId(edge),
            x1,
            y0,
            vTR,
            x1,
            y1,
            vBR,
          );
        }
        if (edge === 2) {
          return edgePoint(
            edgeId(edge),
            x0,
            y1,
            vBL,
            x1,
            y1,
            vBR,
          );
        }
        return edgePoint(edgeId(edge), x0, y0, vTL, x0, y1, vBL);
      };
      const add = (e1: 0 | 1 | 2 | 3, e2: 0 | 1 | 2 | 3): void => {
        const id1 = edgeId(e1);
        const id2 = edgeId(e2);
        getPoint(e1);
        getPoint(e2);
        segments.push([id1, id2]);
      };
      const center = (vTL + vTR + vBR + vBL) / 4;

      switch (mask) {
        case 1:
        case 14:
          add(3, 0);
          break;
        case 2:
        case 13:
          add(0, 1);
          break;
        case 3:
        case 12:
          add(3, 1);
          break;
        case 4:
        case 11:
          add(1, 2);
          break;
        case 5:
          if (center < 0) {
            add(0, 1);
            add(3, 2);
          } else {
            add(3, 0);
            add(1, 2);
          }
          break;
        case 6:
        case 9:
          add(0, 2);
          break;
        case 7:
        case 8:
          add(3, 2);
          break;
        case 10:
          if (center < 0) {
            add(0, 3);
            add(1, 2);
          } else {
            add(0, 1);
            add(3, 2);
          }
          break;
        default:
          break;
      }
    }
  }

  const adjacency = new Map<string, string[]>();
  for (const [a, b] of segments) {
    if (!adjacency.has(a)) adjacency.set(a, []);
    if (!adjacency.has(b)) adjacency.set(b, []);
    adjacency.get(a)!.push(b);
    adjacency.get(b)!.push(a);
  }
  const edgeKey = (a: string, b: string): string =>
    a < b ? `${a}|${b}` : `${b}|${a}`;
  const visited = new Set<string>();
  const loops: Point[][] = [];

  for (const [start, neighbors] of adjacency) {
    for (const first of neighbors) {
      if (visited.has(edgeKey(start, first))) continue;
      const loop: Point[] = [pointCache.get(start)!];
      visited.add(edgeKey(start, first));
      let previous = start;
      let current = first;
      while (current !== start) {
        loop.push(pointCache.get(current)!);
        const nextCandidates = adjacency.get(current) ?? [];
        let next = nextCandidates.find(
          (candidate) =>
            candidate !== previous &&
            !visited.has(edgeKey(current, candidate)),
        );
        if (next === undefined) {
          next = nextCandidates.find(
            (candidate) => !visited.has(edgeKey(current, candidate)),
          );
        }
        if (next === undefined) break;
        visited.add(edgeKey(current, next));
        previous = current;
        current = next;
      }
      if (loop.length >= 3) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const point of loop) {
          minX = Math.min(minX, point.x);
          maxX = Math.max(maxX, point.x);
          minY = Math.min(minY, point.y);
          maxY = Math.max(maxY, point.y);
        }
        if (maxX - minX > 2 && maxY - minY > 2) loops.push(loop);
      }
    }
  }

  return loops;
}

export function buildHouseholdOutline(
  members: Point[],
  others: Point[],
  _bounds: Rect,
  memberAreas: MemberArea[] = [],
): HouseholdOutline {
  if (members.length === 0) {
    return { path: "", loops: [], labelPoint: { x: 0, y: 0 } };
  }

  const hullInput = expandMemberHullPoints(
    members,
    memberAreas,
    HOUSEHOLD_ENVELOPE_RADIUS,
    HOUSEHOLD_TEXT_MARGIN,
  );
  let minX = Math.min(...hullInput.map((p) => p.x));
  let maxX = Math.max(...hullInput.map((p) => p.x));
  let minY = Math.min(...hullInput.map((p) => p.y));
  let maxY = Math.max(...hullInput.map((p) => p.y));
  const padding =
    HOUSEHOLD_ENVELOPE_RADIUS + HOUSEHOLD_EDGE_BULGE_MAX + 16;
  minX -= padding;
  maxX += padding;
  minY -= padding;
  maxY += padding;
  minX = Math.floor(minX / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;
  minY = Math.floor(minY / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;
  maxX = Math.ceil(maxX / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;
  maxY = Math.ceil(maxY / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;

  const hull = convexHull(hullInput);
  const fieldBounds = { minX, minY, maxX, maxY };
  let field: FieldSample;
  if (hull.length === 1) {
    field = buildSingleMemberField(hull[0], others);
  } else {
    const erodedField = buildErodedHouseholdField(
      hull,
      others,
      HOUSEHOLD_OPENING_RADIUS,
    );
    const erodedLoops = marchingSquares(
      erodedField,
      fieldBounds,
      HOUSEHOLD_GRID_STEP,
    );
    field = buildDilatedHouseholdField(
      erodedLoops,
      HOUSEHOLD_OPENING_RADIUS,
    );
  }
  const rawLoops = marchingSquares(
    field,
    fieldBounds,
    HOUSEHOLD_GRID_STEP,
  );
  const loops = rawLoops.map((loop) => {
    const dense = resampleClosedLoop(loop, HOUSEHOLD_DENSE_STEP);
    const smoothed = smoothClosedLoop(
      dense,
      HOUSEHOLD_SMOOTH_WIDTH / HOUSEHOLD_DENSE_STEP,
    );
    return resampleClosedLoop(smoothed, HOUSEHOLD_OUTPUT_SPACING);
  });
  loops.sort((a, b) => {
    const ay = Math.min(...a.map((p) => p.y));
    const by = Math.min(...b.map((p) => p.y));
    return ay - by;
  });

  if (loops.length === 0) {
    const cx = members.reduce((sum, p) => sum + p.x, 0) / members.length;
    const cy = members.reduce((sum, p) => sum + p.y, 0) / members.length;
    const fallback = `M ${fmt(cx - 60)} ${fmt(cy)} C ${fmt(cx - 60)} ${fmt(
      cy - 55,
    )} ${fmt(cx + 60)} ${fmt(cy - 55)} ${fmt(cx + 60)} ${fmt(
      cy,
    )} C ${fmt(cx + 60)} ${fmt(cy + 55)} ${fmt(cx - 60)} ${fmt(
      cy + 55,
    )} ${fmt(cx - 60)} ${fmt(cy)} Z`;
    return { path: fallback, loops: [], labelPoint: { x: cx, y: cy - 41.25 } };
  }

  let topPoint = loops[0][0];
  for (const loop of loops) {
    for (const point of loop) {
      if (point.y < topPoint.y) topPoint = point;
    }
  }

  return {
    path: loops
      .map((loop) => catmullRomPath(loop, true, undefined, 5))
      .join(" "),
    loops,
    labelPoint: { x: topPoint.x, y: topPoint.y },
  };
}

function routeSamples(
  p0: Point,
  c1: Point,
  c2: Point,
  p3: Point,
  wave: boolean,
): { samples: Point[]; path: string } {
  if (!wave) {
    return {
      samples: sampleCubic(p0, c1, c2, p3, 60),
      path: `M ${fmt(p0.x)} ${fmt(p0.y)} C ${fmt(c1.x)} ${fmt(
        c1.y,
      )} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(p3.x)} ${fmt(p3.y)}`,
    };
  }

  const base = sampleCubic(p0, c1, c2, p3, 64);
  let length = 0;
  for (let i = 0; i < base.length - 1; i += 1) {
    length += distance(base[i], base[i + 1]);
  }
  const cycles = Math.max(2, Math.round(length / 22));
  const sampleCount = cycles * 8;
  const amplitude = 5;
  const points: Point[] = [];
  for (let i = 0; i <= sampleCount; i += 1) {
    const t = i / sampleCount;
    const p = cubicPoint(p0, c1, c2, p3, t);
    const mt = 1 - t;
    const tx =
      3 * mt * mt * (c1.x - p0.x) +
      6 * mt * t * (c2.x - c1.x) +
      3 * t * t * (p3.x - c2.x);
    const ty =
      3 * mt * mt * (c1.y - p0.y) +
      6 * mt * t * (c2.y - c1.y) +
      3 * t * t * (p3.y - c2.y);
    const tangentLength = Math.hypot(tx, ty);
    let nx = 0;
    let ny = 0;
    if (tangentLength > 1e-6) {
      nx = -ty / tangentLength;
      ny = tx / tangentLength;
    }
    const envelope = Math.min(1, Math.sin(Math.PI * t) ** 4 * 10);
    const offset =
      amplitude * Math.sin(2 * Math.PI * cycles * t) * envelope;
    points.push({ x: p.x + nx * offset, y: p.y + ny * offset });
  }
  const startDirection = {
    x: c1.x - p0.x,
    y: c1.y - p0.y,
  };
  const startLength = Math.hypot(startDirection.x, startDirection.y) || 1;
  const endDirection = {
    x: p3.x - c2.x,
    y: p3.y - c2.y,
  };
  const endLength = Math.hypot(endDirection.x, endDirection.y) || 1;
  return {
    samples: points,
    path: catmullRomPath(points, false, {
      start: {
        x: startDirection.x / startLength,
        y: startDirection.y / startLength,
      },
      end: {
        x: endDirection.x / endLength,
        y: endDirection.y / endLength,
      },
    }),
  };
}



function segmentRectOverlapLength(a: Point, b: Point, rect: Rect): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!clip(-dx, a.x - rect.minX)) return 0;
  if (!clip(dx, rect.maxX - a.x)) return 0;
  if (!clip(-dy, a.y - rect.minY)) return 0;
  if (!clip(dy, rect.maxY - a.y)) return 0;
  if (t1 < t0) return 0;
  return (t1 - t0) * Math.hypot(dx, dy);
}

function relationOverlapLength(
  samples: Point[],
  relation: RelationSegment,
): number {
  const horizontal = Math.abs(relation.a.y - relation.b.y) < 0.75;
  const vertical = Math.abs(relation.a.x - relation.b.x) < 0.75;
  if (!horizontal && !vertical) return 0;
  const tolerance = 1.5;
  let overlap = 0;
  for (let i = 0; i < samples.length - 1; i += 1) {
    const s1 = samples[i];
    const s2 = samples[i + 1];
    if (horizontal) {
      const y = relation.a.y;
      if (Math.abs(s1.y - y) <= tolerance && Math.abs(s2.y - y) <= tolerance) {
        const lo = Math.min(relation.a.x, relation.b.x);
        const hi = Math.max(relation.a.x, relation.b.x);
        const segLo = Math.min(s1.x, s2.x);
        const segHi = Math.max(s1.x, s2.x);
        overlap += Math.max(0, Math.min(hi, segHi) - Math.max(lo, segLo));
      }
    } else {
      const x = relation.a.x;
      if (Math.abs(s1.x - x) <= tolerance && Math.abs(s2.x - x) <= tolerance) {
        const lo = Math.min(relation.a.y, relation.b.y);
        const hi = Math.max(relation.a.y, relation.b.y);
        const segLo = Math.min(s1.y, s2.y);
        const segHi = Math.max(s1.y, s2.y);
        overlap += Math.max(0, Math.min(hi, segHi) - Math.max(lo, segLo));
      }
    }
  }
  return overlap;
}

export function routeEcomapCurve(options: EcomapRouteOptions): CurveRoute | null {
  const {
    from,
    to,
    center,
    others,
    nodeRadius,
    nodeClearance = 12,
    supplementaryAreas = [],
    relationSegments,
    bounds,
    existingRoutes = [],
    wave = false,
  } = options;
  const chordX = to.x - from.x;
  const chordY = to.y - from.y;
  const chordLength = Math.hypot(chordX, chordY);
  if (chordLength <= nodeRadius * 2 + 2) return null;
  const ux = chordX / chordLength;
  const uy = chordY / chordLength;
  const nx = -uy;
  const ny = ux;
  const centerSide =
    (center.x - from.x) * nx + (center.y - from.y) * ny;
  const outwardNormals: Point[] =
    Math.abs(centerSide) < 0.5
      ? [
          { x: nx, y: ny },
          { x: -nx, y: -ny },
        ]
      : centerSide > 0
        ? [{ x: -nx, y: -ny }]
        : [{ x: nx, y: ny }];

  const handleFactorPairs: Array<[number, number]> = [
    [1, 1],
    [0.8, 0.8],
    [1.25, 1.25],
    [0.65, 1.25],
    [1.25, 0.65],
    [1.6, 1.6],
    [0.55, 0.55],
    [1.9, 1.9],
    [0.6, 1.7],
    [1.7, 0.6],
    [2.3, 2.3],
    [0.5, 2.1],
    [2.1, 0.5],
  ];

  let best: CurveRoute | null = null;
  let bestCost = Infinity;

  const evaluate = (
    samples: Point[],
    handleDeviation: number,
  ): number => {
    let cost = 0;
    let polylineLength = 0;
    for (let i = 0; i < samples.length - 1; i += 1) {
      polylineLength += distance(samples[i], samples[i + 1]);
    }
    cost += polylineLength * 0.15 + handleDeviation * 14;

    for (const sample of samples) {
      if (
        sample.x < bounds.minX ||
        sample.x > bounds.maxX ||
        sample.y < bounds.minY ||
        sample.y > bounds.maxY
      ) {
        cost += 500_000;
      }
    }

    // Person symbols take priority over every other obstacle. Keep a wider
    // clearance than the symbol outline so the curve does not graze it.
    const avoidRadius = nodeRadius + nodeClearance;
    const softRadius = avoidRadius + 10;
    for (const other of others) {
      let minDistance = Infinity;
      for (let i = 0; i < samples.length - 1; i += 1) {
        minDistance = Math.min(
          minDistance,
          distancePointToSegment(other.center, samples[i], samples[i + 1]),
        );
      }
      if (samples.length === 1) {
        minDistance = distance(samples[0], other.center);
      }
      if (minDistance < avoidRadius) {
        cost += 20_000_000 + (avoidRadius - minDistance) * 200_000;
      } else if (minDistance < softRadius) {
        cost += (softRadius - minDistance) * 250;
      }
    }

    // Outside captions are avoided when possible, but a small overlap is
    // acceptable if avoiding it would compromise the person-symbol clearance
    // or a relation line.
    if (supplementaryAreas.length > 0) {
      for (const area of supplementaryAreas) {
        let overlap = 0;
        for (let i = 0; i < samples.length - 1; i += 1) {
          overlap += segmentRectOverlapLength(
            samples[i],
            samples[i + 1],
            area,
          );
        }
        if (overlap > 0) {
          cost += 200_000 + overlap * 3_000;
        }
      }
    }

    for (const relation of relationSegments) {
      const overlap = relationOverlapLength(samples, relation);
      if (overlap > 1.5) {
        cost += 2_000_000 + overlap * 10_000;
      }
      for (let i = 0; i < samples.length - 1; i += 4) {
        if (segmentsCross(samples[i], samples[i + 1], relation.a, relation.b)) {
          cost += 18;
        }
      }
    }

    if (existingRoutes.length > 0) {
      let nearCount = 0;
      for (let i = 0; i < samples.length; i += 4) {
        for (const existing of existingRoutes) {
          if (distancePointToPolyline(samples[i], existing) < 6) {
            nearCount += 1;
          }
        }
      }
      cost += nearCount * 800;
    }

    return cost;
  };

  const preferredAngle = 0.68;
  const curveAngles = [
    0.35,
    0.45,
    0.55,
    preferredAngle,
    0.82,
    0.95,
    1.08,
    1.2,
    1.35,
    1.5,
    1.65,
  ];

  for (const outward of outwardNormals) {
    for (const angle of curveAngles) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const startU = {
        x: cos * ux + sin * outward.x,
        y: cos * uy + sin * outward.y,
      };
      const endU = {
        x: -cos * ux + sin * outward.x,
        y: -cos * uy + sin * outward.y,
      };
      const startLength = Math.hypot(startU.x, startU.y);
      const endLength = Math.hypot(endU.x, endU.y);
      startU.x /= startLength;
      startU.y /= startLength;
      endU.x /= endLength;
      endU.y /= endLength;

      const p0 = {
        x: from.x + startU.x * nodeRadius,
        y: from.y + startU.y * nodeRadius,
      };
      const p3 = {
        x: to.x + endU.x * nodeRadius,
        y: to.y + endU.y * nodeRadius,
      };
      const anchorChord = distance(p0, p3);
      const halfAngleCos = Math.cos(angle / 2);
      const baseHandle = Math.max(
        anchorChord / (3 * halfAngleCos * halfAngleCos),
        12,
      );

      for (const [factor0, factor1] of handleFactorPairs) {
        const c1 = {
          x: p0.x + startU.x * baseHandle * factor0,
          y: p0.y + startU.y * baseHandle * factor0,
        };
        const c2 = {
          x: p3.x + endU.x * baseHandle * factor1,
          y: p3.y + endU.y * baseHandle * factor1,
        };
        const { samples, path } = routeSamples(p0, c1, c2, p3, wave);
        const deviation =
          Math.abs(angle - preferredAngle) * 1.4 +
          Math.abs(factor0 - 1) +
          Math.abs(factor1 - 1);
        const cost = evaluate(samples, deviation);
        if (cost < bestCost) {
          bestCost = cost;
          best = {
            p0,
            c1,
            c2,
            p3,
            samples,
            mid: cubicPoint(p0, c1, c2, p3, 0.5),
            path,
          };
        }
      }
    }
  }

  return best;
}
