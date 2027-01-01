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
  catmullRomPath,
  cubicPoint,
  routeEcomapCurve,
  type Point,
  type Rect,
  type RelationSegment,
} from "./geometry";

const PERSON_RADIUS = 22;
const PERSON_ENDPOINT_RADIUS = 28;
const PERSON_SYMBOL_CLEARANCE = 12;
const LEGEND_HEIGHT = 118;
const KINSHIP_BASE_FONT_SIZE = 12.0;
const KINSHIP_DOUBLE_FONT_SIZE = KINSHIP_BASE_FONT_SIZE * 1.2;
const KINSHIP_COMPACT_FONT_SIZE = KINSHIP_BASE_FONT_SIZE * 1.0;
const KINSHIP_FIT_MARGIN = 2;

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

function ecomapNoteLabel(note: string, point: Point): string {
  const width = Math.max(24, [...note].length * 11 + 10);
  const height = 16;
  return [
    `<g>`,
    `<rect x="${f(point.x - width / 2)}" y="${f(point.y - height / 2)}" width="${f(width)}" height="${f(height)}" rx="3" fill="#ffffff" fill-opacity="0.92" stroke="#d0d7de" stroke-width="0.6" />`,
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

function personSupplementaryAreas(person: Person, pos: NodePos): Rect[] {
  const areas: Rect[] = [];
  const r = PERSON_RADIUS;
  const keyMark = keyPersonMark(person.roles);
  if (keyMark) {
    areas.push(
      centeredTextRect(keyMark, pos.x + r + 8, pos.y - r - 2, 14),
    );
  }
  const showLabel = showsPersonLabel(person);
  if (showLabel) {
    areas.push(
      centeredTextRect(person.label, pos.x, pos.y + r + 18, 12),
    );
  }
  const subInfo = personSubInfo(person);
  if (subInfo) {
    const baseY = pos.y + r + (showLabel ? 33 : 18);
    areas.push(centeredTextRect(subInfo, pos.x, baseY, 10.5));
  }
  return areas;
}

function renderPerson(person: Person, pos: NodePos): string[] {
  const parts: string[] = [];
  const r = PERSON_RADIUS;
  const isBlack = person.deceased && person.deathMark === "black";
  const fill = isBlack ? "#24292f" : person.self ? "#e6f2ff" : "#ffffff";
  const stroke = person.self ? "#0969da" : "#24292f";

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
      `<text x="${f(pos.x)}" y="${f(pos.y + size * 0.38)}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${isBlack ? "#ffffff" : "#1f2328"}">${esc(person.kinship)}</text>`,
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
): { lines: string[]; labels: string[] } {
  const lines: string[] = [];
  const labels: string[] = [];
  const legendHeight = ast.ecomaps.length > 0 ? LEGEND_HEIGHT : 0;
  const bounds = {
    minX: 8,
    maxX: Math.max(8, layout.width - 8),
    minY: 38,
    maxY: Math.max(38, layout.height - legendHeight - 6),
  };
  const existingRoutes: Point[][] = [];
  const allNodes = Object.entries(layout.nodes);
  const supplementaryAreas = Object.values(ast.persons).flatMap((person) => {
    const pos = layout.nodes[person.id];
    return pos ? personSupplementaryAreas(person, pos) : [];
  });
  const diagramCenter = {
    x: layout.width / 2,
    y: Math.max(1, layout.height - legendHeight) / 2,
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
    }
  });

  return { lines, labels };
}

function legendCurvePath(x: number, baseY: number, stress: boolean): string {
  if (!stress) {
    return `M ${f(x)} ${f(baseY)} Q ${f(x + 18)} ${f(baseY - 16)} ${f(x + 36)} ${f(baseY)}`;
  }
  const points: Point[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push({
      x: x + 36 * t,
      y:
        baseY +
        4 *
          Math.sin(2 * Math.PI * 3 * t) *
          Math.min(1, Math.sin(Math.PI * t) * 4),
    });
  }
  return catmullRomPath(points, false);
}

function renderLegend(ast: CaregramAST, layout: LayoutResult): string[] {
  if (ast.ecomaps.length === 0) return [];
  const parts: string[] = [];
  const titleY = layout.height - 92;

  parts.push(
    `<text x="20" y="${titleY}" font-size="11" font-weight="600" fill="#57606a">凡例（エコマップ）</text>`,
  );
  if (ast.meta.as_of) {
    parts.push(
      `<text x="${layout.width - 20}" y="${titleY}" text-anchor="end" font-size="11" fill="#57606a">基準日: ${esc(ast.meta.as_of)}</text>`,
    );
  }

  const items: Array<{ line: EcomapLine; label: string }> = [
    { line: "strong", label: "強い関係" },
    { line: "normal", label: "通常の関係" },
    { line: "weak", label: "弱い関係" },
    { line: "stress", label: "ストレス・対立" },
    { line: "conflict", label: "葛藤" },
    { line: "abuse", label: "虐待" },
  ];

  items.forEach((item, index) => {
    const row = Math.floor(index / 3);
    const col = index % 3;
    const x = 20 + col * 200;
    const baseY = layout.height - 66 + row * 26;
    const isRed = item.line === "conflict" || item.line === "abuse";
    const style = ECOMAP_STYLES[item.line];
    const dash =
      item.line === "conflict"
        ? ' stroke-dasharray="5 4"'
        : item.line === "weak"
          ? style.dash
          : "";
    const stroke = isRed ? "#cf222e" : "#57606a";
    const width = isRed ? 2 : style.width;
    const d = legendCurvePath(x, baseY, item.line === "stress");
    parts.push(
      `<path data-role="ecomap-legend" d="${d}" fill="none" stroke="${stroke}" stroke-width="${f(width)}"${dash} stroke-linecap="round" stroke-linejoin="round" />`,
    );
    parts.push(
      `<text x="${x + 44}" y="${baseY + 4}" font-size="10.5" fill="#57606a">${esc(item.label)}</text>`,
    );
  });

  return parts;
}

export function renderCaregramSVG(ast: CaregramAST): string {
  const layout = computeLayout(ast);
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif">`,
  );
  parts.push(
    `<defs>`,
    `<marker id="cg-arrow-dark" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#24292f" /></marker>`,
    `<marker id="cg-arrow-red" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#cf222e" /></marker>`,
    `</defs>`,
  );
  parts.push(`<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#ffffff" />`);

  // メタ情報ヘッダ
  const metaParts: string[] = [];
  if (ast.meta.case_id) metaParts.push(`ID: ${ast.meta.case_id}`);
  if (ast.meta.as_of) metaParts.push(`作成日: ${ast.meta.as_of}`);
  if (metaParts.length > 0) {
    parts.push(
      `<text x="20" y="26" font-size="12" fill="#57606a">${esc(metaParts.join("  |  "))}</text>`,
    );
  }

  // 同居枠・世帯枠（アメーバ状の曲線）
  const legendHeight = ast.ecomaps.length > 0 ? LEGEND_HEIGHT : 0;
  const householdBounds = {
    minX: 50,
    minY: 50,
    maxX: Math.max(50, layout.width - 50),
    maxY: Math.max(50, layout.height - legendHeight - 40),
  };
  for (const box of layout.households) {
    const memberIds = new Set(box.household.members);
    const members = box.household.members
      .map((id) => layout.nodes[id])
      .filter((node): node is NodePos => Boolean(node))
      .map((node) => ({ x: node.x, y: node.y }));
    if (members.length === 0) continue;
    const others = Object.entries(layout.nodes)
      .filter(([id]) => !memberIds.has(id))
      .map(([, node]) => ({ x: node.x, y: node.y }));
    const outline = buildHouseholdOutline(members, others, householdBounds);
    if (!outline.path) continue;
    const dash =
      box.household.style === "solid" ? "" : ' stroke-dasharray="6 4"';
    parts.push(
      `<path data-role="household" data-id="${esc(box.household.id)}" d="${outline.path}" fill="${esc(box.household.fill)}" fill-rule="evenodd" stroke="#57606a" stroke-width="1.5"${dash} />`,
    );
    if (box.household.label) {
      parts.push(
        `<text x="${f(outline.labelPoint.x)}" y="${f(outline.labelPoint.y)}" text-anchor="middle" font-size="11" fill="#57606a" font-weight="600">${esc(box.household.label)}</text>`,
      );
    }
  }

  // ジェノグラム関係線
  const relations = renderRelations(ast, layout);
  parts.push(...relations.parts);

  // エコマップ関係線（人物ノードの下に敷く）
  const ecomaps = renderEcomaps(ast, layout, relations.segments);
  parts.push(...ecomaps.lines);

  // 人物ノード
  for (const person of Object.values(ast.persons)) {
    const pos = layout.nodes[person.id];
    if (!pos) continue;
    parts.push(...renderPerson(person, pos));
  }

  // エコマップの線沿い説明文
  parts.push(...ecomaps.labels);

  // 凡例
  parts.push(...renderLegend(ast, layout));

  parts.push(`</svg>`);
  return parts.join("\n");
}
