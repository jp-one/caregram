import type {
  CaregramAST,
  Ecomap,
  EcomapDirection,
  EcomapLine,
  Person,
} from "./types";
import { computeLayout, type LayoutResult, type NodePos } from "./layout";

interface Point {
  x: number;
  y: number;
}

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

interface Segment {
  start: Point;
  end: Point;
  ux: number;
  uy: number;
  len: number;
}

function trimmedSegment(a: NodePos, b: NodePos, radius: number): Segment | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= radius * 2 + 1) return null;
  const ux = dx / len;
  const uy = dy / len;
  return {
    start: { x: a.x + ux * radius, y: a.y + uy * radius },
    end: { x: b.x - ux * radius, y: b.y - uy * radius },
    ux,
    uy,
    len: len - radius * 2,
  };
}

const ECOMAP_STYLES: Record<EcomapLine, { width: number; dash: string }> = {
  strong: { width: 3.2, dash: "" },
  normal: { width: 1.8, dash: "" },
  weak: { width: 1.5, dash: ' stroke-dasharray="6 4"' },
  stress: { width: 1.5, dash: "" },
  conflict: { width: 2, dash: ' stroke-dasharray="5 4"' },
  abuse: { width: 2, dash: "" },
};

function zigzagPath(start: Point, end: Point): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return `M ${f(start.x)} ${f(start.y)} L ${f(end.x)} ${f(end.y)}`;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const amplitude = 5;
  const step = 12;
  const segments = Math.max(1, Math.round(len / step));
  const points: Point[] = [{ ...start }];
  for (let i = 1; i < segments; i += 1) {
    const t = i / segments;
    const offset = i % 2 === 0 ? -amplitude : amplitude;
    points.push({
      x: start.x + dx * t + px * offset,
      y: start.y + dy * t + py * offset,
    });
  }
  points.push({ ...end });
  return `M ${points.map((p) => `${f(p.x)} ${f(p.y)}`).join(" L ")}`;
}

function ecomapNoteLabel(note: string, mid: Point): string {
  const width = Math.max(24, [...note].length * 11 + 10);
  const height = 16;
  return [
    `<g>`,
    `<rect x="${f(mid.x - width / 2)}" y="${f(mid.y - height / 2)}" width="${f(width)}" height="${f(height)}" rx="3" fill="#ffffff" fill-opacity="0.92" stroke="#d0d7de" stroke-width="0.6" />`,
    `<text x="${f(mid.x)}" y="${f(mid.y + 3.5)}" text-anchor="middle" font-size="10.5" fill="#57606a">${esc(note)}</text>`,
    `</g>`,
  ].join("");
}

function renderPerson(person: Person, pos: NodePos): string[] {
  const parts: string[] = [];
  const r = 22;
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
    parts.push(
      `<text x="${f(pos.x)}" y="${f(pos.y + 4)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${isBlack ? "#ffffff" : "#1f2328"}">${esc(person.kinship)}</text>`,
    );
  }

  const keyMark = keyPersonMark(person.roles);
  if (keyMark) {
    parts.push(
      `<text x="${f(pos.x + r + 8)}" y="${f(pos.y - r - 2)}" text-anchor="middle" font-size="14" font-weight="700" fill="#bf8700">${esc(keyMark)}</text>`,
    );
  }

  const showLabel =
    person.label.trim() !== "" &&
    !(person.kinship && person.label === person.kinship);
  if (showLabel) {
    parts.push(
      `<text x="${f(pos.x)}" y="${f(pos.y + r + 18)}" text-anchor="middle" font-size="12" font-weight="600" fill="#1f2328">${esc(person.label)}</text>`,
    );
  }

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
  const subInfo = subParts.join(" / ");
  if (subInfo) {
    const baseY = pos.y + r + (showLabel ? 33 : 18);
    parts.push(
      `<text x="${f(pos.x)}" y="${f(baseY)}" text-anchor="middle" font-size="10.5" fill="#0969da">${esc(subInfo)}</text>`,
    );
  }

  return parts;
}

function renderRelations(ast: CaregramAST, layout: LayoutResult): string[] {
  const parts: string[] = [];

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
      if (children.length > 1) {
        const minX = Math.min(...children.map((c) => c.x));
        const maxX = Math.max(...children.map((c) => c.x));
        parts.push(
          `<line x1="${f(minX)}" y1="${f(midY)}" x2="${f(maxX)}" y2="${f(midY)}" stroke="#24292f" stroke-width="1.8" />`,
        );
      }
      for (const child of children) {
        parts.push(
          `<line x1="${f(child.x)}" y1="${f(midY)}" x2="${f(child.x)}" y2="${f(child.y - 24)}" stroke="#24292f" stroke-width="1.8" />`,
        );
      }
    }
  }

  return parts;
}

function renderEcomaps(
  ast: CaregramAST,
  layout: LayoutResult,
): { lines: string[]; labels: string[] } {
  const lines: string[] = [];
  const labels: string[] = [];

  ast.ecomaps.forEach((ec, index) => {
    const a = layout.nodes[ec.from];
    const b = layout.nodes[ec.to];
    if (!a || !b) return;
    const seg = trimmedSegment(a, b, 25);
    if (!seg) return;

    const baseMid: Point = {
      x: (seg.start.x + seg.end.x) / 2,
      y: (seg.start.y + seg.end.y) / 2,
    };

    if (ec.line === "conflict" || ec.line === "abuse") {
      const width = intensityWidth(ec.intensity);
      const dash = ec.line === "conflict" ? ' stroke-dasharray="5 4"' : "";
      lines.push(
        `<line x1="${f(seg.start.x)}" y1="${f(seg.start.y)}" x2="${f(seg.end.x)}" y2="${f(seg.end.y)}" stroke="#cf222e" stroke-width="${f(width)}"${dash}${arrowAttrs("cg-arrow-red", ec.direction)} />`,
      );
      if (ec.note) {
        labels.push(ecomapNoteLabel(ec.note, baseMid));
      }
      return;
    }

    let path: string;
    let mid = baseMid;

    if (ec.line === "stress") {
      path = zigzagPath(seg.start, seg.end);
    } else {
      const offset = Math.min(48, seg.len * 0.18) * (index % 2 === 0 ? 1 : -1);
      const cx = baseMid.x + -seg.uy * offset * 2;
      const cy = baseMid.y + seg.ux * offset * 2;
      path = `M ${f(seg.start.x)} ${f(seg.start.y)} Q ${f(cx)} ${f(cy)} ${f(seg.end.x)} ${f(seg.end.y)}`;
      mid = {
        x: 0.25 * seg.start.x + 0.5 * cx + 0.25 * seg.end.x,
        y: 0.25 * seg.start.y + 0.5 * cy + 0.25 * seg.end.y,
      };
    }

    const style = ECOMAP_STYLES[ec.line];
    lines.push(
      `<path d="${path}" fill="none" stroke="#57606a" stroke-width="${f(style.width)}"${style.dash} stroke-linecap="round" stroke-linejoin="round"${arrowAttrs("cg-arrow-dark", ec.direction)} />`,
    );

    if (ec.note) {
      labels.push(ecomapNoteLabel(ec.note, mid));
    }
  });

  return { lines, labels };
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
    if (item.line === "conflict" || item.line === "abuse") {
      const dash = item.line === "conflict" ? ' stroke-dasharray="5 4"' : "";
      parts.push(
        `<line x1="${x}" y1="${baseY}" x2="${x + 36}" y2="${baseY}" stroke="#cf222e" stroke-width="2"${dash} />`,
      );
    } else if (item.line === "stress") {
      const style = ECOMAP_STYLES[item.line];
      const d = zigzagPath({ x, y: baseY }, { x: x + 36, y: baseY });
      parts.push(
        `<path d="${d}" fill="none" stroke="#57606a" stroke-width="${f(style.width)}" stroke-linecap="round" stroke-linejoin="round" />`,
      );
    } else {
      const style = ECOMAP_STYLES[item.line];
      parts.push(
        `<line x1="${x}" y1="${baseY}" x2="${x + 36}" y2="${baseY}" stroke="#57606a" stroke-width="${f(style.width)}"${style.dash} stroke-linecap="round" />`,
      );
    }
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

  // 同居枠・世帯枠
  for (const box of layout.households) {
    const dash = box.household.style === "solid" ? "" : ' stroke-dasharray="6 4"';
    parts.push(
      `<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.width)}" height="${f(box.height)}" rx="12" fill="rgba(9,105,218,0.03)" stroke="#57606a" stroke-width="1.5"${dash} />`,
    );
    if (box.household.label) {
      parts.push(
        `<text x="${f(box.x + 10)}" y="${f(box.y - 6)}" font-size="11" fill="#57606a" font-weight="600">${esc(box.household.label)}</text>`,
      );
    }
  }

  // ジェノグラム関係線
  parts.push(...renderRelations(ast, layout));

  // エコマップ関係線（人物ノードの下に敷く）
  const ecomaps = renderEcomaps(ast, layout);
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
