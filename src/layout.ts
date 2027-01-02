import type {
  CaregramAST,
  GridSize,
  Household,
  LayoutConstraint,
  RelationType,
} from "./types";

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

// 1 マスは正方形。render.grid で narrow / wide を選択できる。
export const GRID_CELL_SIZES: Record<GridSize, number> = {
  narrow: 120,
  wide: 180,
};
// 余白は縦横で同じ値を使う。
const MARGIN = 95;
const EXTRA_PADDING = 120;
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

export interface LayoutValidationError {
  path: string;
  message: string;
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

interface LayoutVector {
  person: string;
  relativeTo: string;
  dx: number;
  dy: number;
  index: number;
  horizontalIndex?: number;
  verticalIndex?: number;
}

/**
 * direction / steps の指定をグリッドの移動ベクトルへ変換する。
 * 1 件の指定は上下左右の 1 方向だけを表し、同じ人物・基準に対する
 * 左右と上下の指定（斜め移動）は 1 つのベクトルへ合成する。
 */
function getLayoutVectors(
  constraints: readonly LayoutConstraint[],
): LayoutVector[] {
  const byPair = new Map<string, LayoutVector>();
  constraints.forEach((c, index) => {
    const key = JSON.stringify([c.person, c.relativeTo]);
    let vector = byPair.get(key);
    if (!vector) {
      vector = {
        person: c.person,
        relativeTo: c.relativeTo,
        dx: 0,
        dy: 0,
        index,
      };
      byPair.set(key, vector);
    }
    if (c.direction === "right" || c.direction === "left") {
      vector.dx += c.direction === "right" ? c.steps : -c.steps;
      vector.horizontalIndex = index;
    } else {
      vector.dy += c.direction === "down" ? c.steps : -c.steps;
      vector.verticalIndex = index;
    }
  });
  return [...byPair.values()];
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

  const effective = getLayoutVectors(constraints).filter(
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

function computeGenerations(
  ast: Pick<CaregramAST, "relations">,
  ids: string[],
): Record<string, number> {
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

interface HardLink {
  from: string;
  to: string;
  dx2: number;
  dy: number;
  kind: "spouse" | "sibling";
}

interface ParentPair {
  parent: string;
  child: string;
}

interface AutoLayout {
  ids: string[];
  rowOf: Record<string, number>;
  autoCol2: Record<string, number>;
  spouseClusterOf: Record<string, number>;
  siblingClusterOf: Record<string, number>;
  hardLinks: HardLink[];
  parentPairs: ParentPair[];
}

/**
 * relations から自動配置を求め、H（絶対制約）として扱う関係クラスタの内部形状を取り出す。
 * 配偶者クラスタと兄弟クラスタ（同じ親を持つ子とその配偶者）は、それぞれ内部の相対位置を固定する。
 */
function buildAutoLayout(
  ast: Pick<CaregramAST, "persons" | "relations">,
): AutoLayout {
  const ids = Object.keys(ast.persons);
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
  const spouseRelations = validRelations.flatMap((rel, relIndex) => {
    if (rel.type === "parent") return [];
    const from = rel.from[0];
    const to = rel.to[0];
    if (!(from in rowOf) || !(to in rowOf)) return [];
    return [{ type: rel.type, from, to, relIndex }];
  });
  const spouseParent = buildUnionFind(ids);
  for (const rel of spouseRelations) {
    spouseParent.set(findRoot(spouseParent, rel.from), findRoot(spouseParent, rel.to));
  }

  const indexOf = new Map<string, number>();
  ids.forEach((id, index) => indexOf.set(id, index));
  const byDefinitionOrder = (a: string, b: string): number =>
    indexOf.get(a)! - indexOf.get(b)!;
  const spousePriority: Record<Exclude<RelationType, "parent">, number> = {
    married: 0,
    separated: 1,
    divorced: 2,
  };

  // 配偶者クラスタの左右順は from を左、to を右とし、複数の配偶者は
  // married → separated → divorced の順に近い側へ並べる。
  const orderSpouseClusterMembers = (members: string[]): string[] => {
    if (members.length <= 1) return members.slice();
    const memberSet = new Set(members);
    const relations = spouseRelations.filter(
      (rel) => memberSet.has(rel.from) && memberSet.has(rel.to),
    );
    const adjacency = new Map<string, Set<string>>();
    for (const id of members) adjacency.set(id, new Set());

    const reaches = (start: string, target: string): boolean => {
      const stack = [start];
      const seen = new Set<string>();
      while (stack.length > 0) {
        const current = stack.pop()!;
        if (current === target) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        for (const next of adjacency.get(current) ?? []) stack.push(next);
      }
      return false;
    };
    const addBefore = (left: string, right: string): void => {
      if (left === right || reaches(left, right) || reaches(right, left)) return;
      adjacency.get(left)!.add(right);
    };

    // まず from -> to の向きを固定する
    for (const rel of relations) addBefore(rel.from, rel.to);

    const byFrom = new Map<string, typeof relations>();
    const byTo = new Map<string, typeof relations>();
    for (const rel of relations) {
      const fromList = byFrom.get(rel.from) ?? [];
      fromList.push(rel);
      byFrom.set(rel.from, fromList);
      const toList = byTo.get(rel.to) ?? [];
      toList.push(rel);
      byTo.set(rel.to, toList);
    }
    // 同じ from から複数の配偶者へ伸びる場合は、優先度の高い関係を左（from の近く）に置く
    for (const list of byFrom.values()) {
      list.sort(
        (a, b) =>
          spousePriority[a.type] - spousePriority[b.type] ||
          a.relIndex - b.relIndex,
      );
      for (let i = 1; i < list.length; i += 1) {
        addBefore(list[i - 1].to, list[i].to);
      }
    }
    // 同じ to へ複数の from から伸びる場合は、優先度の高い関係を右（to の近く）に置く
    for (const list of byTo.values()) {
      list.sort(
        (a, b) =>
          spousePriority[b.type] - spousePriority[a.type] ||
          a.relIndex - b.relIndex,
      );
      for (let i = 1; i < list.length; i += 1) {
        addBefore(list[i - 1].from, list[i].from);
      }
    }

    const ordered: string[] = [];
    const placed = new Set<string>();
    while (ordered.length < members.length) {
      const candidates = members.filter((id) => {
        if (placed.has(id)) return false;
        for (const [left, rights] of adjacency) {
          if (!placed.has(left) && rights.has(id)) return false;
        }
        return true;
      });
      candidates.sort(byDefinitionOrder);
      const next = candidates[0] ?? members.find((id) => !placed.has(id))!;
      ordered.push(next);
      placed.add(next);
    }
    return ordered;
  };

  const spouseClusterMembers = new Map<string, string[]>();
  for (const id of ids) {
    const root = findRoot(spouseParent, id);
    if (!spouseClusterMembers.has(root)) spouseClusterMembers.set(root, []);
    spouseClusterMembers.get(root)!.push(id);
  }
  const spouseClusters = [...spouseClusterMembers.values()].map(
    orderSpouseClusterMembers,
  );
  const spouseClusterOf: Record<string, number> = {};
  spouseClusters.forEach((members, index) => {
    for (const id of members) spouseClusterOf[id] = index;
  });

  const spouseClusterRow: number[] = [];
  spouseClusters.forEach((members, index) => {
    const row = Math.max(...members.map((id) => rowOf[id]));
    spouseClusterRow[index] = row;
    for (const id of members) rowOf[id] = row;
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

  interface ParentChildEntry {
    id: string;
    relationIndex: number;
    toIndex: number;
  }
  interface ParentLink {
    parentIds: string[];
    relationIndex: number;
    toIndex: number;
    signature: string;
    children: ParentChildEntry[];
  }
  const linksBySpouseCluster = new Map<number, ParentLink[]>();
  validRelations.forEach((rel, relIndex) => {
    if (rel.type !== "parent") return;
    const parents = [...new Set(rel.from.filter((id) => id in rowOf))];
    if (parents.length === 0) return;
    const signature = parents.slice().sort().join("|");
    rel.to.forEach((child, toIndex) => {
      if (!(child in rowOf)) return;
      const spouseClusterId = spouseClusterOf[child];
      const list = linksBySpouseCluster.get(spouseClusterId) ?? [];
      const existing = list.find((link) => link.signature === signature);
      if (existing) {
        if (!existing.children.some((entry) => entry.id === child)) {
          existing.children.push({ id: child, relationIndex: relIndex, toIndex });
        }
      } else {
        list.push({
          parentIds: parents,
          relationIndex: relIndex,
          toIndex,
          signature,
          children: [{ id: child, relationIndex: relIndex, toIndex }],
        });
      }
      linksBySpouseCluster.set(spouseClusterId, list);
    });
  });

  const siblingClusters: string[][] = [];
  const siblingClusterOf: Record<string, number> = {};

  const maxRow = Math.max(...spouseClusterRow);
  for (let row = 0; row <= maxRow; row += 1) {
    const rowSpouseClusters = spouseClusters
      .map((_, index) => index)
      .filter((index) => spouseClusterRow[index] === row);
    const linked = rowSpouseClusters.filter(
      (index) => (linksBySpouseCluster.get(index)?.length ?? 0) > 0,
    );

    // 同じ親を持つ子を parent の to 配列順に横並びにし、親ペアの中央に置く（親権者側へ寄せない）
    const siblingGroups = new Map<string, number[]>();
    for (const index of linked) {
      const primary = linksBySpouseCluster.get(index)![0];
      const list = siblingGroups.get(primary.signature) ?? [];
      list.push(index);
      siblingGroups.set(primary.signature, list);
    }
    const earliestLink = (index: number): ParentLink =>
      linksBySpouseCluster
        .get(index)!
        .slice()
        .sort(
          (a, b) =>
            a.relationIndex - b.relationIndex || a.toIndex - b.toIndex,
        )[0];
    const orderedSiblingClusters = [...siblingGroups.entries()].flatMap(
      ([signature, group]) => {
        group.sort((a, b) => {
          const linkA = earliestLink(a);
          const linkB = earliestLink(b);
          return (
            linkA.relationIndex - linkB.relationIndex ||
            linkA.toIndex - linkB.toIndex
          );
        });
        const parentIds = new Set<string>();
        for (const index of group) {
          for (const link of linksBySpouseCluster.get(index)!) {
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
        const members = group.flatMap((index) => spouseClusters[index]);
        const memberIndexOf = new Map<string, number>();
        members.forEach((id, index) => memberIndexOf.set(id, index));
        const childOrder = new Map<
          string,
          { relationIndex: number; toIndex: number }
        >();
        for (const index of group) {
          for (const link of linksBySpouseCluster.get(index)!) {
            if (link.signature !== signature) continue;
            for (const child of link.children) {
              const current = childOrder.get(child.id);
              if (
                !current ||
                child.relationIndex < current.relationIndex ||
                (child.relationIndex === current.relationIndex &&
                  child.toIndex < current.toIndex)
              ) {
                childOrder.set(child.id, {
                  relationIndex: child.relationIndex,
                  toIndex: child.toIndex,
                });
              }
            }
          }
        }
        const orderedChildIds = [...childOrder.entries()]
          .sort(
            (a, b) =>
              a[1].relationIndex - b[1].relationIndex ||
              a[1].toIndex - b[1].toIndex,
          )
          .map(([id]) => id);
        const firstChildId = orderedChildIds[0] ?? members[0];
        const lastChildId =
          orderedChildIds[orderedChildIds.length - 1] ??
          members[members.length - 1];
        const firstChildIndex = memberIndexOf.get(firstChildId) ?? 0;
        const lastChildIndex =
          memberIndexOf.get(lastChildId) ?? members.length - 1;
        return [
          {
            members,
            center2,
            firstChildIndex,
            lastChildIndex,
          },
        ];
      },
    );
    orderedSiblingClusters.sort((a, b) => a.center2 - b.center2);
    for (const siblingCluster of orderedSiblingClusters) {
      // 最初の子と最後の子の中央 = 開始列2 + firstChildIndex + lastChildIndex。
      // 配偶者を含めた並びのうち、子の部分だけを親の中央列に合わせる。
      const desiredStart2 = Math.round(
        siblingCluster.center2 -
          (siblingCluster.firstChildIndex + siblingCluster.lastChildIndex),
      );
      const start2 = findFreeSpan(
        row,
        siblingCluster.members.length,
        desiredStart2,
      );
      occupy(row, siblingCluster.members, start2);
      const siblingClusterId = siblingClusters.length;
      siblingClusters.push(siblingCluster.members);
      for (const id of siblingCluster.members) {
        siblingClusterOf[id] = siblingClusterId;
      }
    }

    for (const index of rowSpouseClusters) {
      const members = spouseClusters[index];
      if (linked.includes(index) && members.every((id) => autoCol2[id] !== undefined)) {
        continue;
      }
      occupy(row, members, findFreeSpan(row, members.length));
    }
  }

  const minCol2 = Math.min(...ids.map((id) => autoCol2[id]));
  for (const id of ids) autoCol2[id] -= minCol2;

  const hardLinks: HardLink[] = [];
  const seenLinks = new Set<string>();
  const addHardLink = (
    from: string,
    to: string,
    kind: HardLink["kind"],
  ): void => {
    const dx2 = autoCol2[to] - autoCol2[from];
    const dy = rowOf[to] - rowOf[from];
    if (dx2 === 0 && dy === 0) return;
    const key = `${from}>${to}:${dx2},${dy}`;
    if (seenLinks.has(key)) return;
    seenLinks.add(key);
    hardLinks.push({ from, to, dx2, dy, kind });
  };
  for (const members of spouseClusters) {
    for (let i = 1; i < members.length; i += 1) {
      addHardLink(members[i - 1], members[i], "spouse");
    }
  }
  for (const members of siblingClusters) {
    for (let i = 1; i < members.length; i += 1) {
      addHardLink(members[i - 1], members[i], "sibling");
    }
  }

  const parentPairs: ParentPair[] = [];
  const seenParentPairs = new Set<string>();
  for (const rel of validRelations) {
    if (rel.type !== "parent") continue;
    const parents = [...new Set(rel.from.filter((id) => id in rowOf))];
    for (const child of rel.to.filter((id) => id in rowOf)) {
      for (const parent of parents) {
        if (parent === child) continue;
        const key = `${parent}>${child}`;
        if (seenParentPairs.has(key)) continue;
        seenParentPairs.add(key);
        parentPairs.push({ parent, child });
      }
    }
  }

  return {
    ids,
    rowOf,
    autoCol2,
    spouseClusterOf,
    siblingClusterOf,
    hardLinks,
    parentPairs,
  };
}

interface HardUnits {
  unitOf: Record<string, string>;
  units: Map<string, string[]>;
}

function buildHardUnits(auto: AutoLayout): HardUnits {
  const parent = buildUnionFind(auto.ids);
  for (const link of auto.hardLinks) {
    parent.set(findRoot(parent, link.from), findRoot(parent, link.to));
  }
  const units = new Map<string, string[]>();
  const unitOf: Record<string, string> = {};
  for (const id of auto.ids) {
    const root = findRoot(parent, id);
    unitOf[id] = root;
    const list = units.get(root) ?? [];
    list.push(id);
    units.set(root, list);
  }
  return { unitOf, units };
}

interface SolvedConstraints {
  offsets: Map<string, GridOffset>;
  rootOf: Map<string, string>;
  errors: LayoutValidationError[];
}

/**
 * H（配偶者・兄弟のクラスタ内部形状）を先に固定し、その上に layout（L）を連立させる。
 * H または親子の上下と矛盾する layout 指定はエラーとして報告し、その指定だけを適用しない。
 */
function solveConstraints(
  auto: AutoLayout,
  layout: readonly LayoutConstraint[],
): SolvedConstraints {
  const nodes = new Map<string, UnionNode>();
  for (const id of auto.ids) {
    nodes.set(id, { parent: id, dx: 0, dy: 0 });
  }
  const idSet = new Set(auto.ids);
  const hardUnits = buildHardUnits(auto);

  const addEdge = (
    from: string,
    to: string,
    dx: number,
    dy: number,
  ): boolean => {
    // pos[to] - pos[from] = (dx, dy)
    const a = findUnionNode(nodes, from);
    const b = findUnionNode(nodes, to);
    if (a.root === b.root) {
      return b.offset.x - a.offset.x === dx && b.offset.y - a.offset.y === dy;
    }
    nodes.set(b.root, {
      parent: a.root,
      dx: dx + a.offset.x - b.offset.x,
      dy: dy + a.offset.y - b.offset.y,
    });
    return true;
  };

  for (const link of auto.hardLinks) {
    addEdge(link.from, link.to, link.dx2, link.dy);
  }

  const componentHasHardGroup = (root: string): boolean => {
    for (const id of auto.ids) {
      const found = findUnionNode(nodes, id);
      if (found.root !== root) continue;
      const unit = hardUnits.unitOf[id];
      if ((hardUnits.units.get(unit)?.length ?? 1) > 1) return true;
    }
    return false;
  };

  const errors: LayoutValidationError[] = [];
  const effectiveLayout = getLayoutVectors(layout).filter(
    (c) => idSet.has(c.person) && idSet.has(c.relativeTo),
  );

  for (const c of effectiveLayout) {
    const dx2 = c.dx * COL2_PER_CELL;
    const person = findUnionNode(nodes, c.person);
    const relative = findUnionNode(nodes, c.relativeTo);

    if (person.root === relative.root) {
      const actualDx2 = person.offset.x - relative.offset.x;
      const actualDy = person.offset.y - relative.offset.y;
      if (actualDx2 === dx2 && actualDy === c.dy) {
        continue;
      }
      // 合成したベクトルのうち、実際に食い違った軸の指定を報告する
      let conflictIndex = c.index;
      if (actualDx2 !== dx2 && c.horizontalIndex !== undefined) {
        conflictIndex = c.horizontalIndex;
      } else if (actualDy !== c.dy && c.verticalIndex !== undefined) {
        conflictIndex = c.verticalIndex;
      }
      const sameSpouse =
        auto.spouseClusterOf[c.person] !== undefined &&
        auto.spouseClusterOf[c.person] === auto.spouseClusterOf[c.relativeTo];
      const sameSibling =
        auto.siblingClusterOf[c.person] !== undefined &&
        auto.siblingClusterOf[c.person] === auto.siblingClusterOf[c.relativeTo];
      if (sameSpouse) {
        errors.push({
          path: `layout[${conflictIndex}]`,
          message: "配偶者の隣並びと矛盾しています",
        });
      } else if (sameSibling) {
        errors.push({
          path: `layout[${conflictIndex}]`,
          message: "兄弟の横並びと矛盾しています",
        });
      } else if (componentHasHardGroup(person.root)) {
        errors.push({
          path: `layout[${conflictIndex}]`,
          message: "関係から決まる横並びと矛盾しています",
        });
      } else {
        errors.push({
          path: "layout",
          message: "相対指定の循環に矛盾があります",
        });
      }
      continue;
    }

    // コンポーネントを結合すると親子の上下関係が逆転しないか確認する
    const delta = {
      x: dx2 + relative.offset.x - person.offset.x,
      y: c.dy + relative.offset.y - person.offset.y,
    };
    let inversion = false;
    for (const pair of auto.parentPairs) {
      const parentRoot = findUnionNode(nodes, pair.parent).root;
      const childRoot = findUnionNode(nodes, pair.child).root;
      const inMerged =
        (parentRoot === person.root || parentRoot === relative.root) &&
        (childRoot === person.root || childRoot === relative.root);
      if (!inMerged) continue;
      const parentOffset = findUnionNode(nodes, pair.parent).offset;
      const childOffset = findUnionNode(nodes, pair.child).offset;
      const parentRow =
        parentOffset.y + (parentRoot === person.root ? delta.y : 0);
      const childRow =
        childOffset.y + (childRoot === person.root ? delta.y : 0);
      if (childRow <= parentRow) {
        inversion = true;
        break;
      }
    }
    if (inversion) {
      errors.push({
        path: `layout[${c.verticalIndex ?? c.index}]`,
        message: "親子の上下関係が逆転します",
      });
      continue;
    }

    addEdge(c.relativeTo, c.person, dx2, c.dy);
  }

  const offsets = new Map<string, GridOffset>();
  const rootOf = new Map<string, string>();
  for (const id of auto.ids) {
    const found = findUnionNode(nodes, id);
    offsets.set(id, found.offset);
    rootOf.set(id, found.root);
  }
  return { offsets, rootOf, errors };
}

export function validateLayoutWithRelations(
  ast: Pick<CaregramAST, "persons" | "relations" | "layout">,
): LayoutValidationError[] {
  if (Object.keys(ast.persons).length === 0) return [];
  const auto = buildAutoLayout(ast);
  return solveConstraints(auto, ast.layout).errors;
}

export function computeLayout(ast: CaregramAST): LayoutResult {
  const ids = Object.keys(ast.persons);
  if (ids.length === 0) {
    const size = Math.max(640, MARGIN * 2 + EXTRA_PADDING);
    return {
      width: size,
      height: size,
      nodes: {},
      households: [],
    };
  }

  const auto = buildAutoLayout(ast);
  const { rowOf, autoCol2 } = auto;
  const solved = solveConstraints(auto, ast.layout);
  const offsets = solved.offsets;
  const rootOf = solved.rootOf;
  const hardUnits = buildHardUnits(auto);

  const indexOf = new Map<string, number>();
  ids.forEach((id, index) => indexOf.set(id, index));
  const byDefinitionOrder = (a: string, b: string): number =>
    indexOf.get(a)! - indexOf.get(b)!;

  const layoutTouched = new Set<string>();
  for (const c of ast.layout) {
    if (ids.includes(c.person) && ids.includes(c.relativeTo)) {
      layoutTouched.add(c.person);
      layoutTouched.add(c.relativeTo);
    }
  }

  interface LayoutGroup {
    members: string[];
    offsets: Map<string, GridOffset>;
    target: GridPos;
    constrained: boolean;
    extra: boolean;
    sortKey: string;
  }
  const groups: LayoutGroup[] = [];

  const componentMembers = new Map<string, string[]>();
  for (const id of ids) {
    const root = rootOf.get(id)!;
    const list = componentMembers.get(root) ?? [];
    list.push(id);
    componentMembers.set(root, list);
  }

  for (const members of componentMembers.values()) {
    // H の剛体単位（配偶者クラスタ・兄弟クラスタ）は分割せず、同じマスに重なる
    // 別単位だけを別グループへ分けて退避させる。
    const unitsInComponent = new Map<string, string[]>();
    for (const id of members) {
      const unit = hardUnits.unitOf[id];
      const list = unitsInComponent.get(unit) ?? [];
      list.push(id);
      unitsInComponent.set(unit, list);
    }
    const unitList = [...unitsInComponent.entries()].sort((a, b) => {
      const firstA = a[1].slice().sort(byDefinitionOrder)[0];
      const firstB = b[1].slice().sort(byDefinitionOrder)[0];
      return byDefinitionOrder(firstA, firstB);
    });
    const cellKey = (id: string): string => {
      const off = offsets.get(id)!;
      return `${off.x},${off.y}`;
    };
    const buckets: string[][] = [];
    const bucketCells: Set<string>[] = [];
    for (const [unitId, unitMembers] of unitList) {
      const cells = unitMembers.map(cellKey);
      let bucketIndex = buckets.findIndex(
        (_, index) => !cells.some((key) => bucketCells[index].has(key)),
      );
      if (bucketIndex === -1) {
        bucketIndex = buckets.length;
        buckets.push([]);
        bucketCells.push(new Set());
      }
      buckets[bucketIndex].push(unitId);
      for (const key of cells) bucketCells[bucketIndex].add(key);
    }

    const hasLayout = members.some((id) => layoutTouched.has(id));
    // 重なりを避ける基準位置は、重複しない主グループの自動配置から求める。
    // 同じマスへ重なった別グループは同じ目標を持ち、後から近傍へ退避する。
    const mainMembers = buckets[0]
      .flatMap((unitId) => unitsInComponent.get(unitId)!)
      .sort(byDefinitionOrder);
    let sumCol2 = 0;
    let sumRow = 0;
    for (const id of mainMembers) {
      const offset = offsets.get(id)!;
      sumCol2 += autoCol2[id] - offset.x;
      sumRow += rowOf[id] - offset.y;
    }
    const target = {
      col2: Math.round(sumCol2 / mainMembers.length),
      row: Math.round(sumRow / mainMembers.length),
    };
    buckets.forEach((bucket, bucketIndex) => {
      const groupMembers = bucket
        .flatMap((unitId) => unitsInComponent.get(unitId)!)
        .sort(byDefinitionOrder);
      const groupOffsets = new Map<string, GridOffset>();
      for (const id of groupMembers) {
        const offset = offsets.get(id)!;
        groupOffsets.set(id, { x: offset.x, y: offset.y });
      }
      groups.push({
        members: groupMembers,
        offsets: groupOffsets,
        target,
        constrained: hasLayout,
        extra: bucketIndex > 0,
        sortKey: `${target.row},${target.col2},${groupMembers[0]}`,
      });
    });
  }

  groups.sort((a, b) => {
    if (a.constrained !== b.constrained) return a.constrained ? -1 : 1;
    if (a.extra !== b.extra) return a.extra ? 1 : -1;
    return a.sortKey.localeCompare(b.sortKey, "en", { numeric: true });
  });

  // 重なり回避: 制約グループの相対関係を保ったまま、最も近い空きマスへ平行移動する。
  // 同一行では最低 1 マス（col2 で 2）の間隔を空け、親子の上下関係も崩さない。
  const gridPos: Record<string, GridPos> = {};
  const finalOccupiedByRow = new Map<number, number[]>();

  const fitsFinal = (
    cells: Array<{ id: string; col2: number; row: number }>,
  ): boolean => {
    const byRow = new Map<number, number[]>();
    const candidateRows = new Map<string, number>();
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
      candidateRows.set(cell.id, cell.row);
    }
    for (const { parent, child } of auto.parentPairs) {
      const parentRow =
        candidateRows.get(parent) ?? gridPos[parent]?.row;
      const childRow =
        candidateRows.get(child) ?? gridPos[child]?.row;
      if (
        parentRow !== undefined &&
        childRow !== undefined &&
        childRow <= parentRow
      ) {
        return false;
      }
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
            col2: group.target.col2 + rel.x + shift.x2,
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

  const cellSize = GRID_CELL_SIZES[ast.gridSize] ?? GRID_CELL_SIZES.narrow;
  const spanX = ((maxUsedCol2 - minUsedCol2) / 2) * cellSize;
  const spanY = (maxUsedRow - minUsedRow) * cellSize;
  const size = Math.max(
    640,
    MARGIN * 2 + EXTRA_PADDING + Math.max(spanX, spanY),
  );
  const width = size;
  const height = size;
  const offsetX = (width - spanX) / 2;
  const offsetY = (height - spanY) / 2;

  const nodes: Record<string, NodePos> = {};
  for (const id of ids) {
    nodes[id] = {
      id,
      x:
        offsetX +
        ((gridPos[id].col2 - minUsedCol2) / 2) * cellSize,
      y: offsetY + (gridPos[id].row - minUsedRow) * cellSize,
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
