import type { CaregramAST, Household, LayoutConstraint } from "./types";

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

// 1 マスは正方形。余白も縦横で同じ値を使う。
const CELL_SIZE = 170;
const MARGIN = 95;
const EXTRA_PADDING = 120;
const LEGEND_HEIGHT = 118;
// 列座標は 0.5 マス単位で扱うため、内部では 2 倍した整数（col2）を使う。
const COL2_PER_CELL = 2;

export interface GridOffset {
  x: number;
  y: number;
}

export interface ResolvedLayout {
  offsets: Map<string, GridOffset>;
  components: Map<string, string[]>;
}

interface UnionNode {
  parent: string;
  dx: number;
  dy: number;
}

function findUnionNode(
  nodes: Map<string, UnionNode>,
  id: string,
): { root: string; offset: GridOffset } {
  const node = nodes.get(id)!;
  if (node.parent === id) return { root: id, offset: { x: 0, y: 0 } };
  const parent = findUnionNode(nodes, node.parent);
  const offset = { x: node.dx + parent.offset.x, y: node.dy + parent.offset.y };
  nodes.set(id, { parent: parent.root, dx: offset.x, dy: offset.y });
  return { root: parent.root, offset };
}

/**
 * 相対指定 pos[person] - pos[relative_to] = (dx, dy) を連立させて解く。
 * 戻り値は制約に関与する各人物の、コンポーネント内での相対座標とそのグループ。
 * 循環する制約が矛盾する場合は null を返す。
 */
export function resolveLayoutConstraints(
  constraints: readonly LayoutConstraint[],
  ids: readonly string[],
): ResolvedLayout | null {
  const nodes = new Map<string, UnionNode>();
  for (const id of ids) {
    nodes.set(id, { parent: id, dx: 0, dy: 0 });
  }

  const effective = constraints.filter(
    (c) => nodes.has(c.person) && nodes.has(c.relativeTo),
  );
  for (const c of effective) {
    const a = findUnionNode(nodes, c.person);
    const b = findUnionNode(nodes, c.relativeTo);
    if (a.root === b.root) {
      if (a.offset.x - b.offset.x !== c.dx || a.offset.y - b.offset.y !== c.dy) {
        return null;
      }
    } else {
      nodes.set(b.root, {
        parent: a.root,
        dx: a.offset.x - b.offset.x - c.dx,
        dy: a.offset.y - b.offset.y - c.dy,
      });
    }
  }

  const offsets = new Map<string, GridOffset>();
  const components = new Map<string, string[]>();
  for (const c of effective) {
    for (const id of [c.person, c.relativeTo]) {
      if (offsets.has(id)) continue;
      const found = findUnionNode(nodes, id);
      offsets.set(id, found.offset);
      const list = components.get(found.root) ?? [];
      list.push(id);
      components.set(found.root, list);
    }
  }
  return { offsets, components };
}

function buildUnionFind(ids: readonly string[]): Map<string, string> {
  const parent = new Map<string, string>();
  for (const id of ids) parent.set(id, id);
  return parent;
}

function findRoot(parent: Map<string, string>, id: string): string {
  const root = parent.get(id)!;
  if (root === id) return id;
  const resolved = findRoot(parent, root);
  parent.set(id, resolved);
  return resolved;
}

function computeGenerations(ast: CaregramAST, ids: string[]): Record<string, number> {
  const gen: Record<string, number> = {};
  for (const id of ids) gen[id] = 0;

  // 親子関係から世代を伝播（relations のみを使用）
  for (let iter = 0; iter < ids.length + 2; iter += 1) {
    for (const rel of ast.relations) {
      if (rel.type === "parent") {
        const parents = rel.from.filter((p) => p in gen);
        if (parents.length === 0) continue;
        const parentGen = Math.max(...parents.map((p) => gen[p]));
        for (const child of rel.to) {
          if (child in gen) {
            gen[child] = Math.max(gen[child], parentGen + 1);
          }
        }
      } else {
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
  return gen;
}

interface GridPos {
  col2: number;
  row: number;
}

interface HalfUnitShift {
  x2: number;
  y: number;
}

function shiftCandidates(radius: number): HalfUnitShift[] {
  const list: HalfUnitShift[] = [];
  const maxY = Math.floor(radius / COL2_PER_CELL);
  for (let y = -maxY; y <= maxY; y += 1) {
    const vertical = Math.abs(y) * COL2_PER_CELL;
    if (vertical === radius) {
      for (let x2 = -radius; x2 <= radius; x2 += 1) {
        list.push({ x2, y });
      }
    } else {
      list.push({ x2: radius, y });
      if (radius > 0) list.push({ x2: -radius, y });
    }
  }
  // 同じ距離なら横方向・右側を優先する
  list.sort(
    (a, b) =>
      Math.abs(a.y) - Math.abs(b.y) || b.x2 - a.x2 || a.y - b.y,
  );
  return list;
}

export function computeLayout(ast: CaregramAST): LayoutResult {
  const ids = Object.keys(ast.persons);
  const legendHeight = ast.ecomaps.length > 0 ? LEGEND_HEIGHT : 0;
  if (ids.length === 0) {
    return {
      width: 640,
      height: Math.max(400, MARGIN * 2 + EXTRA_PADDING) + legendHeight,
      nodes: {},
      households: [],
    };
  }

  const gen = computeGenerations(ast, ids);
  const minGen = Math.min(...ids.map((id) => gen[id]));
  const rowOf: Record<string, number> = {};
  for (const id of ids) rowOf[id] = gen[id] - minGen;

  const validRelations = ast.relations.filter(
    (rel) =>
      rel.from.some((id) => id in rowOf) &&
      rel.to.some((id) => id in rowOf),
  );

  // 結婚・離婚・別居（再婚・死別を含む）の配偶者を同じ行の連続した列にまとめる
  const spouseParent = buildUnionFind(ids);
  for (const rel of validRelations) {
    if (rel.type === "parent") continue;
    const a = rel.from[0];
    const b = rel.to[0];
    if (a in rowOf && b in rowOf) {
      spouseParent.set(findRoot(spouseParent, a), findRoot(spouseParent, b));
    }
  }

  const spouseAdj = new Map<string, string[]>();
  for (const id of ids) spouseAdj.set(id, []);
  for (const rel of validRelations) {
    if (rel.type === "parent") continue;
    const a = rel.from[0];
    const b = rel.to[0];
    if (!(a in rowOf && b in rowOf)) continue;
    if (!spouseAdj.get(a)!.includes(b)) spouseAdj.get(a)!.push(b);
    if (!spouseAdj.get(b)!.includes(a)) spouseAdj.get(b)!.push(a);
  }
  const indexOf = new Map<string, number>();
  ids.forEach((id, index) => indexOf.set(id, index));
  const byDefinitionOrder = (a: string, b: string): number =>
    indexOf.get(a)! - indexOf.get(b)!;

  // 再婚などで 1 人が複数の配偶者を持つ場合、その人物を中央に置いて両側へ並べる
  const orderClusterMembers = (members: string[]): string[] => {
    if (members.length <= 2) return members.slice().sort(byDefinitionOrder);
    const memberSet = new Set(members);
    const degree = (id: string): number =>
      spouseAdj.get(id)!.filter((n) => memberSet.has(n)).length;
    const endpoints = members
      .filter((id) => degree(id) === 1)
      .sort(byDefinitionOrder);
    if (endpoints.length >= 2 && members.every((id) => degree(id) <= 2)) {
      const order: string[] = [];
      const visited = new Set<string>();
      let current: string | undefined = endpoints[0];
      while (current && !visited.has(current)) {
        visited.add(current);
        order.push(current);
        current = spouseAdj
          .get(current)!
          .find((n) => memberSet.has(n) && !visited.has(n));
      }
      for (const id of members) {
        if (!visited.has(id)) order.push(id);
      }
      return order;
    }
    const pivot = members
      .slice()
      .sort((a, b) => degree(b) - degree(a) || byDefinitionOrder(a, b))[0];
    const others = members
      .filter((id) => id !== pivot)
      .sort(byDefinitionOrder);
    const half = Math.ceil(others.length / 2);
    return [
      ...others.slice(0, half).reverse(),
      pivot,
      ...others.slice(half),
    ];
  };

  const clusterMembers = new Map<string, string[]>();
  for (const id of ids) {
    const root = findRoot(spouseParent, id);
    if (!clusterMembers.has(root)) clusterMembers.set(root, []);
    clusterMembers.get(root)!.push(id);
  }
  const clusters = [...clusterMembers.values()].map(orderClusterMembers);
  const clusterOf: Record<string, number> = {};
  const clusterRow: number[] = [];
  clusters.forEach((members, index) => {
    const row = Math.max(...members.map((id) => rowOf[id]));
    clusterRow[index] = row;
    for (const id of members) {
      clusterOf[id] = index;
      rowOf[id] = row;
    }
  });

  // 自動配置（グリッド座標）: 行＝世代、列＝横並び。
  // 列はハーフユニット（col2）で保持し、同一行では最低 1 マス（col2 で 2）離す。
  const occupiedByRow = new Map<number, number[]>();
  const autoCol2: Record<string, number> = {};

  const fitsSpan = (row: number, start2: number, size: number): boolean => {
    const occupied = occupiedByRow.get(row) ?? [];
    const lo = start2 - 1;
    const hi = start2 + COL2_PER_CELL * (size - 1) + 1;
    return !occupied.some((value) => value >= lo && value <= hi);
  };

  const findFreeSpan = (
    row: number,
    size: number,
    desiredStart2?: number,
  ): number => {
    if (desiredStart2 === undefined) {
      let start2 = 0;
      while (!fitsSpan(row, start2, size)) start2 += COL2_PER_CELL;
      return start2;
    }
    for (let delta = 0; delta <= COL2_PER_CELL * ids.length + 2; delta += 1) {
      const candidates =
        delta === 0
          ? [desiredStart2]
          : [desiredStart2 + delta, desiredStart2 - delta];
      for (const start2 of candidates) {
        if (fitsSpan(row, start2, size)) return start2;
      }
    }
    return desiredStart2;
  };

  const occupy = (row: number, members: string[], start2: number): void => {
    const occupied = occupiedByRow.get(row) ?? [];
    members.forEach((id, index) => {
      const col2 = start2 + index * COL2_PER_CELL;
      autoCol2[id] = col2;
      occupied.push(col2);
    });
    occupied.sort((a, b) => a - b);
    occupiedByRow.set(row, occupied);
  };

  interface ParentLink {
    parentIds: string[];
    order: number;
    signature: string;
  }
  const linksByCluster = new Map<number, ParentLink[]>();
  validRelations.forEach((rel, relIndex) => {
    if (rel.type !== "parent") return;
    const parents = [...new Set(rel.from.filter((id) => id in rowOf))];
    if (parents.length === 0) return;
    const signature = parents.slice().sort().join("|");
    for (const child of rel.to.filter((id) => id in rowOf)) {
      const cluster = clusterOf[child];
      const list = linksByCluster.get(cluster) ?? [];
      if (!list.some((link) => link.signature === signature)) {
        list.push({ parentIds: parents, order: relIndex, signature });
      }
      linksByCluster.set(cluster, list);
    }
  });

  const maxRow = Math.max(...clusterRow);
  for (let row = 0; row <= maxRow; row += 1) {
    const rowClusters = clusters
      .map((_, index) => index)
      .filter((index) => clusterRow[index] === row);
    const linked = rowClusters.filter(
      (index) => (linksByCluster.get(index)?.length ?? 0) > 0,
    );

    // 同じ親を持つ子を兄弟順に横並びにし、親ペアの中央に置く（親権者側へ寄せない）
    const blocks = new Map<string, number[]>();
    for (const index of linked) {
      const primary = linksByCluster.get(index)![0];
      const list = blocks.get(primary.signature) ?? [];
      list.push(index);
      blocks.set(primary.signature, list);
    }
    const orderedBlocks = [...blocks.values()].flatMap((block) => {
      block.sort(
        (a, b) =>
          Math.min(...linksByCluster.get(a)!.map((l) => l.order)) -
          Math.min(...linksByCluster.get(b)!.map((l) => l.order)),
      );
      const parentIds = new Set<string>();
      for (const index of block) {
        for (const link of linksByCluster.get(index)!) {
          for (const parentId of link.parentIds) parentIds.add(parentId);
        }
      }
      const parentCols2 = [...parentIds]
        .filter((id) => rowOf[id] < row && autoCol2[id] !== undefined)
        .map((id) => autoCol2[id]);
      if (parentCols2.length === 0) return [];
      const center2 =
        parentCols2.reduce((sum, col2) => sum + col2, 0) /
        parentCols2.length;
      const size = block.reduce((sum, index) => sum + clusters[index].length, 0);
      return [
        {
          members: block.flatMap((index) => clusters[index]),
          center2,
          size,
        },
      ];
    });
    orderedBlocks.sort((a, b) => a.center2 - b.center2);
    for (const block of orderedBlocks) {
      // 子ブロックの中央 = 開始列2 + (size - 1)。親の中央列に合わせると、
      // 子が奇数人のときだけ 0.5 マス単位のずれが生まれる。
      const desiredStart2 = Math.round(block.center2 - (block.size - 1));
      const start2 = findFreeSpan(row, block.size, desiredStart2);
      occupy(row, block.members, start2);
    }

    for (const index of rowClusters) {
      const members = clusters[index];
      if (linked.includes(index) && members.every((id) => autoCol2[id] !== undefined)) {
        continue;
      }
      occupy(row, members, findFreeSpan(row, members.length));
    }
  }

  const minCol2 = Math.min(...ids.map((id) => autoCol2[id]));
  for (const id of ids) autoCol2[id] -= minCol2;

  // 相対指定を適用する。同じマスへ重なる指定は同じ剛性グループに含めず、
  // 1 人を代表として残りを重なり回避の段階で個別に退避させる。
  const resolved = resolveLayoutConstraints(ast.layout, ids);
  const components = resolved?.components ?? new Map<string, string[]>();
  const offsets = resolved?.offsets ?? new Map<string, GridOffset>();
  const offsetKey = (o: GridOffset): string => `${o.x},${o.y}`;
  const parseOffsetKey = (key: string): GridOffset => {
    const [x, y] = key.split(",").map(Number);
    return { x, y };
  };

  interface LayoutGroup {
    members: string[];
    offsets: Map<string, GridOffset>;
    target: GridPos;
    constrained: boolean;
    sortKey: string;
  }
  const groups: LayoutGroup[] = [];
  const grouped = new Set<string>();

  for (const [, members] of components) {
    const classes = new Map<string, string[]>();
    for (const id of members) {
      const key = offsetKey(offsets.get(id)!);
      const list = classes.get(key) ?? [];
      list.push(id);
      classes.set(key, list);
    }
    for (const list of classes.values()) list.sort(byDefinitionOrder);
    const classKeys = [...classes.keys()].sort((a, b) =>
      byDefinitionOrder(classes.get(a)![0], classes.get(b)![0]),
    );
    const representative = new Map<string, string>();
    for (const key of classKeys) representative.set(key, classes.get(key)![0]);

    const classParent = buildUnionFind(classKeys);
    for (const c of ast.layout) {
      if (!offsets.has(c.person) || !offsets.has(c.relativeTo)) continue;
      if (!members.includes(c.person)) continue;
      const ka = offsetKey(offsets.get(c.person)!);
      const kb = offsetKey(offsets.get(c.relativeTo)!);
      if (ka === kb) continue;
      classParent.set(findRoot(classParent, ka), findRoot(classParent, kb));
    }
    const classGroups = new Map<string, string[]>();
    for (const key of classKeys) {
      const root = findRoot(classParent, key);
      const list = classGroups.get(root) ?? [];
      list.push(key);
      classGroups.set(root, list);
    }

    for (const keys of classGroups.values()) {
      const baseOffset = parseOffsetKey(keys[0]);
      const rel = new Map<string, GridOffset>();
      let sumCol2 = 0;
      let sumRow = 0;
      const classTarget = new Map<string, GridPos>();
      for (const key of keys) {
        const id = representative.get(key)!;
        const offset = offsets.get(id)!;
        const r = { x: offset.x - baseOffset.x, y: offset.y - baseOffset.y };
        rel.set(id, r);
        sumCol2 += autoCol2[id] - r.x * COL2_PER_CELL;
        sumRow += rowOf[id] - r.y;
        grouped.add(id);
      }
      const target = {
        col2: Math.round(sumCol2 / keys.length),
        row: Math.round(sumRow / keys.length),
      };
      for (const key of keys) {
        const r = {
          x: parseOffsetKey(key).x - baseOffset.x,
          y: parseOffsetKey(key).y - baseOffset.y,
        };
        classTarget.set(key, {
          col2: target.col2 + r.x * COL2_PER_CELL,
          row: target.row + r.y,
        });
      }
      groups.push({
        members: keys.map((key) => representative.get(key)!).sort(byDefinitionOrder),
        offsets: rel,
        target,
        constrained: true,
        sortKey: `${target.row},${target.col2},${representative.get(keys[0])!}`,
      });
      // 同一マスを指定された残りの人物は、そのマスを目標に個別のグループへ分ける
      for (const key of keys) {
        for (const id of classes.get(key)!.slice(1)) {
          const extraTarget = classTarget.get(key)!;
          groups.push({
            members: [id],
            offsets: new Map([[id, { x: 0, y: 0 }]]),
            target: extraTarget,
            constrained: true,
            sortKey: `${extraTarget.row},${extraTarget.col2},${id}`,
          });
          grouped.add(id);
        }
      }
    }
  }
  for (const id of ids) {
    if (grouped.has(id)) continue;
    const target = { col2: autoCol2[id], row: rowOf[id] };
    groups.push({
      members: [id],
      offsets: new Map([[id, { x: 0, y: 0 }]]),
      target,
      constrained: false,
      sortKey: `${target.row},${target.col2},${id}`,
    });
  }
  groups.sort((a, b) => {
    if (a.constrained !== b.constrained) return a.constrained ? -1 : 1;
    return a.sortKey.localeCompare(b.sortKey, "en", { numeric: true });
  });

  // 重なり回避: 制約グループの相対関係を保ったまま、最も近い空きマスへ平行移動する。
  // 同一行では最低 1 マス（col2 で 2）の間隔を空ける。
  const gridPos: Record<string, GridPos> = {};
  const finalOccupiedByRow = new Map<number, number[]>();

  const fitsFinal = (
    cells: Array<{ id: string; col2: number; row: number }>,
  ): boolean => {
    const byRow = new Map<number, number[]>();
    for (const cell of cells) {
      for (const other of byRow.get(cell.row) ?? []) {
        if (Math.abs(other - cell.col2) < COL2_PER_CELL) return false;
      }
      for (const existing of finalOccupiedByRow.get(cell.row) ?? []) {
        if (Math.abs(existing - cell.col2) < COL2_PER_CELL) return false;
      }
      const list = byRow.get(cell.row) ?? [];
      list.push(cell.col2);
      byRow.set(cell.row, list);
    }
    return true;
  };

  for (const group of groups) {
    let placed = false;
    for (let radius = 0; !placed; radius += 1) {
      for (const shift of shiftCandidates(radius)) {
        const cells = group.members.map((id) => {
          const rel = group.offsets.get(id)!;
          return {
            id,
            col2: group.target.col2 + rel.x * COL2_PER_CELL + shift.x2,
            row: group.target.row + rel.y + shift.y,
          };
        });
        if (!fitsFinal(cells)) continue;
        for (const cell of cells) {
          gridPos[cell.id] = { col2: cell.col2, row: cell.row };
          const list = finalOccupiedByRow.get(cell.row) ?? [];
          list.push(cell.col2);
          list.sort((a, b) => a - b);
          finalOccupiedByRow.set(cell.row, list);
        }
        placed = true;
        break;
      }
    }
  }

  const usedCols2 = ids.map((id) => gridPos[id].col2);
  const usedRows = ids.map((id) => gridPos[id].row);
  const minUsedCol2 = Math.min(...usedCols2);
  const maxUsedCol2 = Math.max(...usedCols2);
  const minUsedRow = Math.min(...usedRows);
  const maxUsedRow = Math.max(...usedRows);

  const width = Math.max(
    640,
    MARGIN * 2 +
      ((maxUsedCol2 - minUsedCol2) / 2) * CELL_SIZE +
      EXTRA_PADDING,
  );
  const baseHeight = Math.max(
    400,
    MARGIN * 2 + (maxUsedRow - minUsedRow) * CELL_SIZE + EXTRA_PADDING,
  );
  const height = baseHeight + legendHeight;

  const nodes: Record<string, NodePos> = {};
  for (const id of ids) {
    nodes[id] = {
      id,
      x:
        MARGIN +
        ((gridPos[id].col2 - minUsedCol2) / 2) * CELL_SIZE,
      y: MARGIN + (gridPos[id].row - minUsedRow) * CELL_SIZE,
      gen: gridPos[id].row - minUsedRow,
    };
  }

  const households: HouseholdBox[] = [];
  for (const hh of ast.households) {
    const pts = hh.members.map((id) => nodes[id]).filter(Boolean);
    if (pts.length === 0) continue;
    const minX = Math.min(...pts.map((p) => p.x)) - 62;
    const maxX = Math.max(...pts.map((p) => p.x)) + 62;
    const minY = Math.min(...pts.map((p) => p.y)) - 62;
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
