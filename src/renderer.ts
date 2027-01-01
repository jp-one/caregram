import type {
  CaregramAST,
  Ecomap,
  EcomapDirection,
  EcomapLine,
  Person,
} from "./types";
import { computeLayout, type LayoutResult, type NodePos } from "./layout";
import {
  buildHouseholdOutline,
  cubicPoint,
  routeEcomapCurve,
  type Point,
  type Rect,
  type RelationSegment,
} from "./geometry";

const PERSON_RADIUS = 22;
const PERSON_ENDPOINT_RADIUS = 28;
const PERSON_SYMBOL_CLEARANCE = 12;
const KINSHIP_BASE_FONT_SIZE = 12.0;
const KINSHIP_DOUBLE_FONT_SIZE = KINSHIP_BASE_FONT_SIZE * 1.2;
const KINSHIP_COMPACT_FONT_SIZE = KINSHIP_BASE_FONT_SIZE * 1.0;
const KINSHIP_FIT_MARGIN = 6;
const HOUSEHOLD_LABEL_FONT_SIZE = 11;
const CONTENT_PADDING = 16;
const META_MARGIN_X = 16;
const META_BOTTOM_BASELINE = 14;
const META_CLEARANCE = 30;

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function roleLabel(role: string): string {
  if (role === "care_main") return "主";
  if (role === "care_sub") return "副";
  return role;
}

function keyPersonMark(roles: readonly string[]): string | null {
  for (const role of roles) {
    const match = /^KP(\d+)?$/.exec(role);
    if (!match) continue;
    return match[1] ? `★${match[1]}` : "★";
  }
  return null;
}

function f(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function intensityWidth(intensity: Ecomap["intensity"]): number {
  if (intensity === "low") return 1.5;
  if (intensity === "high") return 2.6;
  return 2;
}

function arrowAttrs(
  markerId: string,
  direction: EcomapDirection,
): string {
  let attrs = "";
  if (direction === "from_to" || direction === "both") {
    attrs += ` marker-end="url(#${markerId})"`;
  }
  if (direction === "to_from" || direction === "both") {
    attrs += ` marker-start="url(#${markerId})"`;
  }
  return attrs;
}

const ECOMAP_STYLES: Record<EcomapLine, { width: number; dash: string }> = {
  strong: { width: 3.2, dash: "" },
  normal: { width: 1.8, dash: "" },
  weak: { width: 1.5, dash: ' stroke-dasharray="6 4"' },
  stress: { width: 1.5, dash: "" },
  conflict: { width: 2, dash: ' stroke-dasharray="5 4"' },
  abuse: { width: 2, dash: "" },
};

function householdLabelRect(label: string, point: Point): Rect {
  const width = estimateTextWidth(label, HOUSEHOLD_LABEL_FONT_SIZE) + 8;
  const height = 14;
  return {
    minX: point.x - width / 2,
    maxX: point.x + width / 2,
    minY: point.y - height / 2,
    maxY: point.y + height / 2,
  };
}

function householdLabel(id: string, label: string, point: Point): string {
  const rect = householdLabelRect(label, point);
  const width = rect.maxX - rect.minX;
  const height = rect.maxY - rect.minY;
  const baselineY = point.y + HOUSEHOLD_LABEL_FONT_SIZE * 0.38;
  return [
    `<g data-role="household-label" data-id="${esc(id)}">`,
    `<rect x="${f(rect.minX)}" y="${f(rect.minY)}" width="${f(width)}" height="${f(height)}" rx="2" fill="#ffffff" />`,
    `<text x="${f(point.x)}" y="${f(baselineY)}" text-anchor="middle" font-size="${HOUSEHOLD_LABEL_FONT_SIZE}" fill="#57606a" font-weight="600">${esc(label)}</text>`,
    `</g>`,
  ].join("");
}

function ecomapNoteRect(note: string, point: Point): Rect {
  const width = Math.max(24, [...note].length * 11 + 10);
  const height = 16;
  return {
    minX: point.x - width / 2,
    maxX: point.x + width / 2,
    minY: point.y - height / 2,
    maxY: point.y + height / 2,
  };
}

function ecomapNoteLabel(note: string, point: Point): string {
  const rect = ecomapNoteRect(note, point);
  const width = rect.maxX - rect.minX;
  const height = rect.maxY - rect.minY;
  return [
    `<g>`,
    `<rect x="${f(rect.minX)}" y="${f(rect.minY)}" width="${f(width)}" height="${f(height)}" rx="3" fill="#ffffff" fill-opacity="0.92" stroke="#d0d7de" stroke-width="0.6" />`,
    `<text x="${f(point.x)}" y="${f(point.y + 3.5)}" text-anchor="middle" font-size="10.5" fill="#57606a">${esc(note)}</text>`,
    `</g>`,
  ].join("");
}

function showsPersonLabel(person: Person): boolean {
  return (
    person.label.trim() !== "" &&
    !(person.kinship && person.label === person.kinship)
  );
}

function personSubInfo(person: Person): string {
  const subParts: string[] = [];
  if (person.deceased) {
    if (person.diedAge !== undefined) subParts.push(`享年${person.diedAge}`);
  } else if (person.age !== undefined) {
    subParts.push(`${person.age}歳`);
  }
  for (const role of person.roles) {
    if (/^KP(\d+)?$/.test(role)) continue;
    subParts.push(roleLabel(role));
  }
  if (person.condition) subParts.push(person.condition);
  if (person.residence) subParts.push(person.residence);
  if (person.dist) subParts.push(person.dist);
  return subParts.join(" / ");
}

function estimateTextWidth(text: string, fontSize: number): number {
  // Keep the obstacle box slightly generous: exact glyph widths depend on the
  // viewer's fonts, and underestimating would let a curve cross the caption.
  return [...text].length * fontSize;
}

function kinshipFits(text: string, fontSize: number): boolean {
  const halfDiagonal = Math.hypot(
    estimateTextWidth(text, fontSize) / 2,
    fontSize / 2,
  );
  return halfDiagonal <= PERSON_RADIUS - KINSHIP_FIT_MARGIN;
}

function kinshipFontSize(text: string): number {
  return kinshipFits(text, KINSHIP_DOUBLE_FONT_SIZE)
    ? KINSHIP_DOUBLE_FONT_SIZE
    : KINSHIP_COMPACT_FONT_SIZE;
}

function centeredTextRect(
  text: string,
  x: number,
  baselineY: number,
  fontSize: number,
  padding = 5,
): Rect {
  const width = estimateTextWidth(text, fontSize) + padding * 2;
  return {
    minX: x - width / 2,
    maxX: x + width / 2,
    minY: baselineY - fontSize - padding,
    maxY: baselineY + fontSize * 0.3 + padding,
  };
}

function personSupplementaryAreas(
  person: Person,
  pos: NodePos,
  padding = 5,
): Rect[] {
  const areas: Rect[] = [];
  const r = PERSON_RADIUS;
  const keyMark = keyPersonMark(person.roles);
  if (keyMark) {
    areas.push(
      centeredTextRect(keyMark, pos.x + r + 8, pos.y - r - 2, 14, padding),
    );
  }
  const showLabel = showsPersonLabel(person);
  if (showLabel) {
    areas.push(
      centeredTextRect(person.label, pos.x, pos.y + r + 18, 12, padding),
    );
  }
  const subInfo = personSubInfo(person);
  if (subInfo) {
    const baseY = pos.y + r + (showLabel ? 33 : 18);
    areas.push(centeredTextRect(subInfo, pos.x, baseY, 10.5, padding));
  }
  return areas;
}

function renderPerson(person: Person, pos: NodePos): string[] {
  const parts: string[] = [];
  const r = PERSON_RADIUS;
  const isBlack = person.deceased && person.deathMark === "black";
  const fill = isBlack ? "#24292f" : "#ffffff";
  const stroke = "#24292f";

  if (person.sex === "M") {
    parts.push(
      `<rect x="${f(pos.x - r)}" y="${f(pos.y - r)}" width="${r * 2}" height="${r * 2}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`,
    );
    if (person.self) {
      parts.push(
        `<rect x="${f(pos.x - r - 4)}" y="${f(pos.y - r - 4)}" width="${(r + 4) * 2}" height="${(r + 4) * 2}" fill="none" stroke="${stroke}" stroke-width="1.5" />`,
      );
    }
  } else if (person.sex === "F") {
    parts.push(
      `<circle cx="${f(pos.x)}" cy="${f(pos.y)}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`,
    );
    if (person.self) {
      parts.push(
        `<circle cx="${f(pos.x)}" cy="${f(pos.y)}" r="${r + 4}" fill="none" stroke="${stroke}" stroke-width="1.5" />`,
      );
    }
  } else {
    parts.push(
      `<polygon points="${f(pos.x)},${f(pos.y - r)} ${f(pos.x + r)},${f(pos.y + r)} ${f(pos.x - r)},${f(pos.y + r)}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`,
    );
    if (person.self) {
      const outer = r + 5;
      parts.push(
        `<polygon points="${f(pos.x)},${f(pos.y - outer)} ${f(pos.x + outer)},${f(pos.y + outer)} ${f(pos.x - outer)},${f(pos.y + outer)}" fill="none" stroke="${stroke}" stroke-width="1.5" />`,
      );
    }
  }

  if (person.deceased && person.deathMark === "cross") {
    parts.push(
      `<line x1="${f(pos.x - r + 4)}" y1="${f(pos.y - r + 4)}" x2="${f(pos.x + r - 4)}" y2="${f(pos.y + r - 4)}" stroke="#57606a" stroke-width="2" />`,
    );
    parts.push(
      `<line x1="${f(pos.x + r - 4)}" y1="${f(pos.y - r + 4)}" x2="${f(pos.x - r + 4)}" y2="${f(pos.y + r - 4)}" stroke="#57606a" stroke-width="2" />`,
    );
  }

  if (person.kinship && person.kinship.trim() !== "") {
    const size = kinshipFontSize(person.kinship);
    parts.push(
      `<text x="${f(pos.x)}" y="${f(pos.y + size * 0.38)}" text-anchor="middle" font-size="${size.toFixed(2)}" font-weight="600" fill="${isBlack ? "#ffffff" : "#1f2328"}">${esc(person.kinship)}</text>`,
    );
  }

  const keyMark = keyPersonMark(person.roles);
  if (keyMark) {
    parts.push(
      `<text x="${f(pos.x + r + 8)}" y="${f(pos.y - r - 2)}" text-anchor="middle" font-size="14" font-weight="700" fill="#bf8700">${esc(keyMark)}</text>`,
    );
  }

  const showLabel = showsPersonLabel(person);
  if (showLabel) {
    parts.push(
      `<text x="${f(pos.x)}" y="${f(pos.y + r + 18)}" text-anchor="middle" font-size="12" font-weight="600" fill="#1f2328">${esc(person.label)}</text>`,
    );
  }

  const subInfo = personSubInfo(person);
  if (subInfo) {
    const baseY = pos.y + r + (showLabel ? 33 : 18);
    parts.push(
      `<text x="${f(pos.x)}" y="${f(baseY)}" text-anchor="middle" font-size="10.5" fill="#0969da">${esc(subInfo)}</text>`,
    );
  }

  return parts;
}

function renderRelations(
  ast: CaregramAST,
  layout: LayoutResult,
): { parts: string[]; segments: RelationSegment[] } {
  const parts: string[] = [];
  const segments: RelationSegment[] = [];
  const addSegment = (a: Point, b: Point): void => {
    segments.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
  };

  for (const rel of ast.relations) {
    if (
      rel.type === "married" ||
      rel.type === "divorced" ||
      rel.type === "separated"
    ) {
      const a = layout.nodes[rel.from[0]];
      const b = layout.nodes[rel.to[0]];
      if (!a || !b) continue;
      const dash = rel.type === "separated" ? ' stroke-dasharray="5 4"' : "";
      parts.push(
        `<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="#24292f" stroke-width="2"${dash} />`,
      );
      addSegment(a, b);
      if (rel.type === "divorced") {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        parts.push(
          `<line x1="${f(mx - 6)}" y1="${f(my + 8)}" x2="${f(mx + 2)}" y2="${f(my - 8)}" stroke="#24292f" stroke-width="2" />`,
        );
        parts.push(
          `<line x1="${f(mx - 1)}" y1="${f(my + 8)}" x2="${f(mx + 7)}" y2="${f(my - 8)}" stroke="#24292f" stroke-width="2" />`,
        );
      }
    } else if (rel.type === "parent") {
      const parents = rel.from
        .map((id) => layout.nodes[id])
        .filter((node): node is NodePos => Boolean(node));
      const children = rel.to
        .map((id) => layout.nodes[id])
        .filter((node): node is NodePos => Boolean(node));
      if (parents.length === 0 || children.length === 0) continue;

      const anchorX =
        parents.reduce((sum, p) => sum + p.x, 0) / parents.length;
      const anchorY = Math.max(...parents.map((p) => p.y));
      const midY =
        (anchorY + Math.min(...children.map((c) => c.y))) / 2;

      parts.push(
        `<line x1="${f(anchorX)}" y1="${f(anchorY)}" x2="${f(anchorX)}" y2="${f(midY)}" stroke="#24292f" stroke-width="1.8" />`,
      );
      addSegment({ x: anchorX, y: anchorY }, { x: anchorX, y: midY });
      const minX = Math.min(anchorX, ...children.map((c) => c.x));
      const maxX = Math.max(anchorX, ...children.map((c) => c.x));
      if (maxX - minX > 0.5) {
        parts.push(
          `<line x1="${f(minX)}" y1="${f(midY)}" x2="${f(maxX)}" y2="${f(midY)}" stroke="#24292f" stroke-width="1.8" />`,
        );
        addSegment({ x: minX, y: midY }, { x: maxX, y: midY });
      }
      for (const child of children) {
        parts.push(
          `<line x1="${f(child.x)}" y1="${f(midY)}" x2="${f(child.x)}" y2="${f(child.y - 24)}" stroke="#24292f" stroke-width="1.8" />`,
        );
        addSegment({ x: child.x, y: midY }, { x: child.x, y: child.y - 24 });
      }
    }
  }

  return { parts, segments };
}

function renderEcomaps(
  ast: CaregramAST,
  layout: LayoutResult,
  relationSegments: RelationSegment[],
): { lines: string[]; labels: string[]; points: Point[]; noteRects: Rect[] } {
  const lines: string[] = [];
  const labels: string[] = [];
  const points: Point[] = [];
  const noteRects: Rect[] = [];
  const bounds = {
    minX: 8,
    maxX: Math.max(8, layout.width - 8),
    minY: 6,
    maxY: Math.max(6, layout.height - 38),
  };
  const existingRoutes: Point[][] = [];
  const allNodes = Object.entries(layout.nodes);
  const supplementaryAreas = Object.values(ast.persons).flatMap((person) => {
    const pos = layout.nodes[person.id];
    return pos ? personSupplementaryAreas(person, pos) : [];
  });
  const diagramCenter = {
    x: layout.width / 2,
    y: Math.max(1, layout.height) / 2,
  };

  ast.ecomaps.forEach((ec) => {
    const a = layout.nodes[ec.from];
    const b = layout.nodes[ec.to];
    if (!a || !b) return;
    const others = allNodes
      .filter(([id]) => id !== ec.from && id !== ec.to)
      .map(([id, node]) => ({
        id,
        center: { x: node.x, y: node.y },
      }));
    const route = routeEcomapCurve({
      from: { x: a.x, y: a.y },
      to: { x: b.x, y: b.y },
      fromId: ec.from,
      toId: ec.to,
      center: diagramCenter,
      others,
      nodeRadius: PERSON_ENDPOINT_RADIUS,
      nodeClearance: PERSON_SYMBOL_CLEARANCE,
      supplementaryAreas,
      relationSegments,
      bounds,
      existingRoutes,
      wave: ec.line === "stress",
    });
    if (!route) return;
    existingRoutes.push(route.samples);
    points.push(...route.samples);

    const isRed = ec.line === "conflict" || ec.line === "abuse";
    const style = ECOMAP_STYLES[ec.line];
    const stroke = isRed ? "#cf222e" : "#57606a";
    const width = isRed ? intensityWidth(ec.intensity) : style.width;
    const dash =
      ec.line === "conflict"
        ? ' stroke-dasharray="5 4"'
        : ec.line === "weak"
          ? style.dash
          : "";
    const marker = isRed ? "cg-arrow-red" : "cg-arrow-dark";
    lines.push(
      `<path data-role="ecomap" data-line="${ec.line}" d="${route.path}" fill="none" stroke="${stroke}" stroke-width="${f(width)}"${dash} stroke-linecap="round" stroke-linejoin="round"${arrowAttrs(marker, ec.direction)} />`,
    );

    if (ec.note) {
      const noteT = ec.direction === "to_from" ? 2 / 3 : 1 / 3;
      const notePoint = cubicPoint(
        route.p0,
        route.c1,
        route.c2,
        route.p3,
        noteT,
      );
      labels.push(ecomapNoteLabel(ec.note, notePoint));
      noteRects.push(ecomapNoteRect(ec.note, notePoint));
    }
  });

  return { lines, labels, points, noteRects };
}

function emptyBounds(): Rect {
  return {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
  };
}

function expandPoint(bounds: Rect, x: number, y: number, pad = 0): void {
  if (x - pad < bounds.minX) bounds.minX = x - pad;
  if (x + pad > bounds.maxX) bounds.maxX = x + pad;
  if (y - pad < bounds.minY) bounds.minY = y - pad;
  if (y + pad > bounds.maxY) bounds.maxY = y + pad;
}

function expandRect(bounds: Rect, rect: Rect): void {
  if (rect.minX < bounds.minX) bounds.minX = rect.minX;
  if (rect.maxX > bounds.maxX) bounds.maxX = rect.maxX;
  if (rect.minY < bounds.minY) bounds.minY = rect.minY;
  if (rect.maxY > bounds.maxY) bounds.maxY = rect.maxY;
}

function expandCubicPath(bounds: Rect, d: string, pad = 0): void {
  const tokens = d.match(/[MCZ]|-?\d+(?:\.\d+)?/g);
  if (!tokens) return;
  let i = 0;
  let cur: Point | null = null;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === "M") {
      cur = { x: Number(tokens[i + 1]), y: Number(tokens[i + 2]) };
      expandPoint(bounds, cur.x, cur.y, pad);
      i += 3;
    } else if (token === "C" && cur) {
      i += 1;
      while (i + 5 < tokens.length && !/^[MCZ]$/.test(tokens[i])) {
        const c1 = { x: Number(tokens[i]), y: Number(tokens[i + 1]) };
        const c2 = { x: Number(tokens[i + 2]), y: Number(tokens[i + 3]) };
        const p3 = { x: Number(tokens[i + 4]), y: Number(tokens[i + 5]) };
        for (let step = 1; step <= 8; step += 1) {
          const pt = cubicPoint(cur, c1, c2, p3, step / 8);
          expandPoint(bounds, pt.x, pt.y, pad);
        }
        cur = p3;
        i += 6;
      }
    } else {
      i += 1;
    }
  }
}

export function renderCaregramSVG(ast: CaregramAST): string {
  const showMeta = ast.showMeta;
  const layout = computeLayout(ast);
  const body: string[] = [];
  const contentBounds = emptyBounds();

  // 同居枠・世帯枠（アメーバ状の曲線）
  const householdBounds = {
    minX: 50,
    minY: 50,
    maxX: Math.max(50, layout.width - 50),
    maxY: Math.max(50, layout.height - 40),
  };
  for (const box of layout.households) {
    const memberIds = new Set(box.household.members);
    const members = box.household.members
      .map((id) => layout.nodes[id])
      .filter((node): node is NodePos => Boolean(node))
      .map((node) => ({ x: node.x, y: node.y }));
    if (members.length === 0) continue;
    const memberAreas = box.household.members.flatMap((id) => {
      const person = ast.persons[id];
      const pos = layout.nodes[id];
      if (!person || !pos) return [];
      const center = { x: pos.x, y: pos.y };
      return personSupplementaryAreas(person, pos, 0).map((rect) => ({
        center,
        rect,
      }));
    });
    const others = Object.entries(layout.nodes)
      .filter(([id]) => !memberIds.has(id))
      .map(([, node]) => ({ x: node.x, y: node.y }));
    const outline = buildHouseholdOutline(
      members,
      others,
      householdBounds,
      memberAreas,
    );
    if (!outline.path) continue;
    expandCubicPath(contentBounds, outline.path, 1.5);
    const dash =
      box.household.style === "solid" ? "" : ' stroke-dasharray="6 4"';
    body.push(
      `<path data-role="household" data-id="${esc(box.household.id)}" d="${outline.path}" fill="${esc(box.household.fill)}" fill-rule="evenodd" stroke="#57606a" stroke-width="1.5"${dash} />`,
    );
    if (box.household.label) {
      expandRect(
        contentBounds,
        householdLabelRect(box.household.label, outline.labelPoint),
      );
      body.push(
        householdLabel(
          box.household.id,
          box.household.label,
          outline.labelPoint,
        ),
      );
    }
  }

  // ジェノグラム関係線
  const relations = renderRelations(ast, layout);
  body.push(...relations.parts);
  for (const seg of relations.segments) {
    expandPoint(contentBounds, seg.a.x, seg.a.y, 2);
    expandPoint(contentBounds, seg.b.x, seg.b.y, 2);
  }

  // エコマップ関係線（人物ノードの下に敷く）
  const ecomaps = renderEcomaps(ast, layout, relations.segments);
  body.push(...ecomaps.lines);
  for (const pt of ecomaps.points) {
    expandPoint(contentBounds, pt.x, pt.y, 4);
  }

  // 人物ノード
  for (const person of Object.values(ast.persons)) {
    const pos = layout.nodes[person.id];
    if (!pos) continue;
    body.push(...renderPerson(person, pos));
    const symbolRadius = person.self ? PERSON_RADIUS + 6 : PERSON_RADIUS + 2;
    expandPoint(contentBounds, pos.x - symbolRadius, pos.y - symbolRadius);
    expandPoint(contentBounds, pos.x + symbolRadius, pos.y + symbolRadius);
    const keyMark = keyPersonMark(person.roles);
    if (keyMark) {
      expandRect(
        contentBounds,
        centeredTextRect(
          keyMark,
          pos.x + PERSON_RADIUS + 8,
          pos.y - PERSON_RADIUS - 2,
          14,
          0,
        ),
      );
    }
    const showLabel = showsPersonLabel(person);
    if (showLabel) {
      expandRect(
        contentBounds,
        centeredTextRect(person.label, pos.x, pos.y + PERSON_RADIUS + 18, 12, 0),
      );
    }
    const subInfo = personSubInfo(person);
    if (subInfo) {
      const baseY = pos.y + PERSON_RADIUS + (showLabel ? 33 : 18);
      expandRect(contentBounds, centeredTextRect(subInfo, pos.x, baseY, 10.5, 0));
    }
  }

  // エコマップの線沿い説明文
  body.push(...ecomaps.labels);
  for (const rect of ecomaps.noteRects) {
    expandRect(contentBounds, rect);
  }

  // メタ情報フッタ（左下）
  const metaParts: string[] = [];
  if (showMeta) {
    if (ast.meta.case_id) metaParts.push(`ID: ${ast.meta.case_id}`);
    if (ast.meta.as_of) metaParts.push(`作成日: ${ast.meta.as_of}`);
  }
  const metaText = metaParts.join("  |  ");
  const metaWidth = metaText ? estimateTextWidth(metaText, 12) : 0;

  let viewBoxX = 0;
  let viewBoxY = 0;
  let side = Math.max(layout.width, layout.height);
  if (Number.isFinite(contentBounds.minX)) {
    const contentW = contentBounds.maxX - contentBounds.minX;
    const contentH = contentBounds.maxY - contentBounds.minY;
    side = Math.ceil(
      Math.max(
        contentW + CONTENT_PADDING * 2,
        contentH + CONTENT_PADDING * 2,
        metaText ? contentH + META_CLEARANCE * 2 : 0,
        metaText ? metaWidth + META_MARGIN_X * 2 : 0,
      ),
    );
    viewBoxX = (contentBounds.minX + contentBounds.maxX) / 2 - side / 2;
    viewBoxY = (contentBounds.minY + contentBounds.maxY) / 2 - side / 2;
  }

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="${f(viewBoxX)} ${f(viewBoxY)} ${side} ${side}" font-family="-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif">`,
  );
  parts.push(
    `<defs>`,
    `<marker id="cg-arrow-dark" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#24292f" /></marker>`,
    `<marker id="cg-arrow-red" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#cf222e" /></marker>`,
    `</defs>`,
  );
  parts.push(
    `<rect x="${f(viewBoxX)}" y="${f(viewBoxY)}" width="${side}" height="${side}" fill="#ffffff" />`,
  );
  parts.push(...body);

  if (metaText) {
    parts.push(
      `<text x="${f(viewBoxX + META_MARGIN_X)}" y="${f(viewBoxY + side - META_BOTTOM_BASELINE)}" font-size="12" fill="#57606a">${esc(metaText)}</text>`,
    );
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}
