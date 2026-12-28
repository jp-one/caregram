import type { CaregramAST } from "./types";
import { computeLayout } from "./layout";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function roleLabel(role: string): string {
  if (role === "care_main") return "主介護";
  if (role === "care_sub") return "副介護";
  return role;
}

export function renderCaregramSVG(ast: CaregramAST): string {
  const layout = computeLayout(ast);
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif">`
  );
  parts.push(`<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#ffffff" />`);

  // メタ情報ヘッダ
  const metaParts: string[] = [];
  if (ast.meta.case_id) metaParts.push(`ID: ${ast.meta.case_id}`);
  if (ast.meta.as_of) metaParts.push(`作成日: ${ast.meta.as_of}`);
  if (metaParts.length > 0) {
    parts.push(
      `<text x="20" y="26" font-size="12" fill="#57606a">${esc(metaParts.join("  |  "))}</text>`
    );
  }

  // 同居枠（households）
  for (const box of layout.households) {
    const dash = box.household.style === "solid" ? "" : ' stroke-dasharray="6 4"';
    parts.push(
      `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="12" fill="rgba(9,105,218,0.03)" stroke="#57606a" stroke-width="1.5"${dash} />`
    );
    if (box.household.label) {
      parts.push(
        `<text x="${box.x + 10}" y="${box.y - 6}" font-size="11" fill="#57606a" font-weight="600">${esc(box.household.label)}</text>`
      );
    }
  }

  // 関係線
  for (const rel of ast.relations) {
    if (rel.type === "married" || rel.type === "divorced" || rel.type === "separated") {
      const a = layout.nodes[rel.from[0]];
      const b = layout.nodes[rel.to[0]];
      if (!a || !b) continue;
      const dash = rel.type === "separated" ? ' stroke-dasharray="5 4"' : "";
      parts.push(
        `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#24292f" stroke-width="2"${dash} />`
      );
      if (rel.type === "divorced") {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        parts.push(`<line x1="${mx - 6}" y1="${my + 8}" x2="${mx + 2}" y2="${my - 8}" stroke="#24292f" stroke-width="2" />`);
        parts.push(`<line x1="${mx - 1}" y1="${my + 8}" x2="${mx + 7}" y2="${my - 8}" stroke="#24292f" stroke-width="2" />`);
      }
    } else if (rel.type === "conflict") {
      const a = layout.nodes[rel.from[0]];
      const b = layout.nodes[rel.to[0]];
      if (!a || !b) continue;
      parts.push(
        `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#cf222e" stroke-width="1.6" stroke-dasharray="4 4" />`
      );
    } else if (rel.type === "parent") {
      const parents = rel.from.map((id) => layout.nodes[id]).filter(Boolean);
      const children = rel.to.map((id) => layout.nodes[id]).filter(Boolean);
      if (parents.length === 0 || children.length === 0) continue;

      const anchorX = parents.reduce((sum, p) => sum + p.x, 0) / parents.length;
      const anchorY = Math.max(...parents.map((p) => p.y));
      const midY = (anchorY + Math.min(...children.map((c) => c.y))) / 2;

      parts.push(
        `<line x1="${anchorX}" y1="${anchorY}" x2="${anchorX}" y2="${midY}" stroke="#24292f" stroke-width="1.8" />`
      );
      if (children.length > 1) {
        const minX = Math.min(...children.map((c) => c.x));
        const maxX = Math.max(...children.map((c) => c.x));
        parts.push(
          `<line x1="${minX}" y1="${midY}" x2="${maxX}" y2="${midY}" stroke="#24292f" stroke-width="1.8" />`
        );
      }
      for (const child of children) {
        parts.push(
          `<line x1="${child.x}" y1="${midY}" x2="${child.x}" y2="${child.y - 24}" stroke="#24292f" stroke-width="1.8" />`
        );
      }
    }
  }

  // 人物ノード
  for (const person of Object.values(ast.persons)) {
    const pos = layout.nodes[person.id];
    if (!pos) continue;
    const r = 22;
    const fill = person.self ? "#e6f2ff" : "#ffffff";
    const stroke = person.self ? "#0969da" : "#24292f";

    if (person.sex === "M") {
      parts.push(
        `<rect x="${pos.x - r}" y="${pos.y - r}" width="${r * 2}" height="${r * 2}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
      );
      if (person.self) {
        parts.push(
          `<rect x="${pos.x - r - 4}" y="${pos.y - r - 4}" width="${(r + 4) * 2}" height="${(r + 4) * 2}" fill="none" stroke="${stroke}" stroke-width="1.5" />`
        );
      }
    } else if (person.sex === "F") {
      parts.push(
        `<circle cx="${pos.x}" cy="${pos.y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
      );
      if (person.self) {
        parts.push(
          `<circle cx="${pos.x}" cy="${pos.y}" r="${r + 4}" fill="none" stroke="${stroke}" stroke-width="1.5" />`
        );
      }
    } else {
      parts.push(
        `<polygon points="${pos.x},${pos.y - r} ${pos.x + r},${pos.y + r} ${pos.x - r},${pos.y + r}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
      );
    }

    if (person.deceased) {
      parts.push(
        `<line x1="${pos.x - r + 4}" y1="${pos.y - r + 4}" x2="${pos.x + r - 4}" y2="${pos.y + r - 4}" stroke="#57606a" stroke-width="2" />`
      );
      parts.push(
        `<line x1="${pos.x + r - 4}" y1="${pos.y - r + 4}" x2="${pos.x - r + 4}" y2="${pos.y + r - 4}" stroke="#57606a" stroke-width="2" />`
      );
    }

    if (person.age !== undefined && !person.deceased) {
      parts.push(
        `<text x="${pos.x}" y="${pos.y + 5}" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2328">${person.age}</text>`
      );
    }

    const labelText = person.deceased && person.diedAge ? `${person.label}(享年${person.diedAge})` : person.label;
    parts.push(
      `<text x="${pos.x}" y="${pos.y + r + 18}" text-anchor="middle" font-size="12" font-weight="600" fill="#1f2328">${esc(labelText)}</text>`
    );

    const subInfo = [...person.roles.map(roleLabel), ...(person.dist ? [person.dist] : [])].join(" / ");
    if (subInfo) {
      parts.push(
        `<text x="${pos.x}" y="${pos.y + r + 33}" text-anchor="middle" font-size="10.5" fill="#0969da">${esc(subInfo)}</text>`
      );
    }
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}
