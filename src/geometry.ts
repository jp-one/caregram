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
  relationSegments: RelationSegment[];
  bounds: Rect;
  existingRoutes?: Point[][];
  wave?: boolean;
}

const HOUSEHOLD_MEMBER_RADIUS = 58;
const HOUSEHOLD_CONNECTOR_RADIUS = 26;
const HOUSEHOLD_EXCLUDE_RADIUS = 42;
const HOUSEHOLD_GRID_STEP = 6;

function fmt(value: number): string {
  const rounded = Math.round(value * 10) / 10;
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

function cubicPoint(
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
): string {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  if (n === 2) {
    return `M ${fmt(points[0].x)} ${fmt(points[0].y)} Q ${fmt(
      (points[0].x + points[1].x) / 2,
    )} ${fmt((points[0].y + points[1].y) / 2)} ${fmt(points[1].x)} ${fmt(
      points[1].y,
    )}`;
  }

  const parts: string[] = [`M ${fmt(points[0].x)} ${fmt(points[0].y)}`];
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
      `C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(
        p2.x,
      )} ${fmt(p2.y)}`,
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

function minimumSpanningTree(
  points: Point[],
): Array<[number, number]> {
  const edges: Array<[number, number]> = [];
  if (points.length <= 1) return edges;
  const used = new Array(points.length).fill(false);
  const best = new Array<number>(points.length).fill(Infinity);
  const parent = new Array<number>(points.length).fill(-1);
  best[0] = 0;
  for (let step = 0; step < points.length; step += 1) {
    let current = -1;
    for (let i = 0; i < points.length; i += 1) {
      if (!used[i] && (current === -1 || best[i] < best[current])) current = i;
    }
    if (current === -1) break;
    used[current] = true;
    if (parent[current] !== -1) edges.push([parent[current], current]);
    for (let i = 0; i < points.length; i += 1) {
      if (used[i]) continue;
      const d = distance(points[current], points[i]);
      if (d < best[i]) {
        best[i] = d;
        parent[i] = current;
      }
    }
  }
  return edges;
}

function routeConnector(
  a: Point,
  b: Point,
  others: Point[],
  bounds: Rect,
): Point[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return [a, b];
  const nx = -dy / len;
  const ny = dx / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;

  const candidates: Point[][] = [[a, b]];
  const offsets = [85, 115, 150, 190, 235];
  for (const side of [1, -1]) {
    for (const offset of offsets) {
      candidates.push([
        a,
        { x: mx + nx * side * offset, y: my + ny * side * offset },
        b,
      ]);
    }
  }

  const requiredClearance =
    HOUSEHOLD_CONNECTOR_RADIUS + HOUSEHOLD_EXCLUDE_RADIUS + 4;

  const score = (polyline: Point[]): number => {
    let total = 0;
    for (let i = 0; i < polyline.length - 1; i += 1) {
      total += distance(polyline[i], polyline[i + 1]);
      for (const other of others) {
        const d = distancePointToSegment(other, polyline[i], polyline[i + 1]);
        if (d < requiredClearance) {
          total += (requiredClearance - d) * 2000;
        }
      }
    }
    for (const point of polyline) {
      if (
        point.x < bounds.minX ||
        point.x > bounds.maxX ||
        point.y < bounds.minY ||
        point.y > bounds.maxY
      ) {
        total += 1_000_000;
      }
    }
    return total;
  };

  let best = candidates[0];
  let bestScore = score(best);
  for (let i = 1; i < candidates.length; i += 1) {
    const candidateScore = score(candidates[i]);
    if (candidateScore < bestScore) {
      best = candidates[i];
      bestScore = candidateScore;
    }
  }
  return best;
}

interface FieldSample {
  inside: (x: number, y: number) => number;
}

function buildHouseholdField(
  members: Point[],
  others: Point[],
  connectors: Point[][],
): FieldSample {
  const segments: Array<[Point, Point]> = [];
  for (const connector of connectors) {
    for (let i = 0; i < connector.length - 1; i += 1) {
      segments.push([connector[i], connector[i + 1]]);
    }
  }

  return {
    inside: (x: number, y: number): number => {
      const p = { x, y };
      let signed = Infinity;
      for (const member of members) {
        signed = Math.min(signed, distance(p, member) - HOUSEHOLD_MEMBER_RADIUS);
      }
      for (const [a, b] of segments) {
        signed = Math.min(
          signed,
          distancePointToSegment(p, a, b) - HOUSEHOLD_CONNECTOR_RADIUS,
        );
      }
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
  bounds: Rect,
): HouseholdOutline {
  if (members.length === 0) {
    return { path: "", loops: [], labelPoint: { x: 0, y: 0 } };
  }

  const edges = minimumSpanningTree(members);
  const connectors: Point[][] = edges.map(([a, b]) =>
    routeConnector(members[a], members[b], others, bounds),
  );

  const rawPoints: Point[] = [...members];
  for (const connector of connectors) rawPoints.push(...connector);
  let minX = Math.min(...rawPoints.map((p) => p.x));
  let maxX = Math.max(...rawPoints.map((p) => p.x));
  let minY = Math.min(...rawPoints.map((p) => p.y));
  let maxY = Math.max(...rawPoints.map((p) => p.y));
  const padding = HOUSEHOLD_MEMBER_RADIUS + 16;
  minX -= padding;
  maxX += padding;
  minY -= padding;
  maxY += padding;
  minX = Math.floor(minX / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;
  minY = Math.floor(minY / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;
  maxX = Math.ceil(maxX / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;
  maxY = Math.ceil(maxY / HOUSEHOLD_GRID_STEP) * HOUSEHOLD_GRID_STEP;

  const field = buildHouseholdField(members, others, connectors);
  const rawLoops = marchingSquares(
    field,
    { minX, minY, maxX, maxY },
    HOUSEHOLD_GRID_STEP,
  );
  const loops = rawLoops.map((loop) => resampleClosedLoop(loop, 10));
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
    return { path: fallback, loops: [], labelPoint: { x: cx, y: cy - 60 } };
  }

  let topPoint = loops[0][0];
  for (const loop of loops) {
    for (const point of loop) {
      if (point.y < topPoint.y) topPoint = point;
    }
  }

  return {
    path: loops.map((loop) => catmullRomPath(loop, true)).join(" "),
    loops,
    labelPoint: { x: topPoint.x, y: topPoint.y - 6 },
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

    for (const other of others) {
      let minDistance = Infinity;
      for (const sample of samples) {
        minDistance = Math.min(minDistance, distance(sample, other.center));
      }
      if (minDistance < nodeRadius + 1.5) {
        cost += 2_000_000 + (nodeRadius + 1.5 - minDistance) * 50_000;
      } else if (minDistance < nodeRadius + 8) {
        cost += (nodeRadius + 8 - minDistance) * 200;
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
  const curveAngles = [0.45, preferredAngle, 0.95, 1.2];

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
