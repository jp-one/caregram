import type { CaregramAST, Household } from "./types";

export interface NodePos {
  id: string;
  x: number;
  y: number;
  gen: number;
}

export interface HouseholdBox {
  household: Household;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  width: number;
  height: number;
  nodes: Record<string, NodePos>;
  households: HouseholdBox[];
}

const NODE_SPACING_X = 170;
const ROW_HEIGHT = 155;
const MARGIN_X = 95;
const MARGIN_Y = 90;
const LEGEND_HEIGHT = 118;

export function computeLayout(ast: CaregramAST): LayoutResult {
  const ids = Object.keys(ast.persons);
  const gen: Record<string, number> = {};
  for (const id of ids) gen[id] = 0;

  // 親子関係から世代を伝播（relations のみを使用）
  for (let iter = 0; iter < ids.length + 2; iter += 1) {
    for (const rel of ast.relations) {
      if (rel.type === "parent") {
        const parentGen = Math.max(...rel.from.map((p) => gen[p] ?? 0));
        for (const child of rel.to) {
          if (child in gen) {
            gen[child] = Math.max(gen[child], parentGen + 1);
          }
        }
      } else if (
        rel.type === "married" ||
        rel.type === "divorced" ||
        rel.type === "separated"
      ) {
        const a = rel.from[0];
        const b = rel.to[0];
        if (a in gen && b in gen) {
          const maxG = Math.max(gen[a], gen[b]);
          gen[a] = maxG;
          gen[b] = maxG;
        }
      }
    }
  }

  const byGen = new Map<number, string[]>();
  for (const id of ids) {
    const g = gen[id];
    if (!byGen.has(g)) byGen.set(g, []);
    byGen.get(g)!.push(id);
  }

  const sortedGens = [...byGen.keys()].sort((a, b) => a - b);
  const maxCols = Math.max(1, ...[...byGen.values()].map((list) => list.length));
  const width = Math.max(
    640,
    MARGIN_X * 2 + (maxCols - 1) * NODE_SPACING_X + 120,
  );
  const baseHeight = Math.max(
    400,
    MARGIN_Y * 2 + Math.max(0, sortedGens.length - 1) * ROW_HEIGHT + 90,
  );
  const height = baseHeight + (ast.ecomaps.length > 0 ? LEGEND_HEIGHT : 0);

  const nodes: Record<string, NodePos> = {};
  for (const g of sortedGens) {
    const list = byGen.get(g)!;
    const rowWidth = (list.length - 1) * NODE_SPACING_X;
    const startX = (width - rowWidth) / 2;
    list.forEach((id, idx) => {
      nodes[id] = {
        id,
        x: startX + idx * NODE_SPACING_X,
        y: MARGIN_Y + g * ROW_HEIGHT,
        gen: g,
      };
    });
  }

  const households: HouseholdBox[] = [];
  for (const hh of ast.households) {
    const pts = hh.members.map((id) => nodes[id]).filter(Boolean);
    if (pts.length === 0) continue;
    const minX = Math.min(...pts.map((p) => p.x)) - 62;
    const maxX = Math.max(...pts.map((p) => p.x)) + 62;
    const minY = Math.min(...pts.map((p) => p.y)) - 48;
    const maxY = Math.max(...pts.map((p) => p.y)) + 62;
    households.push({
      household: hh,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    });
  }

  return { width, height, nodes, households };
}
