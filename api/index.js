// api-src/share.ts
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";

// src/parser.ts
import { parseDocument } from "yaml";

// src/layout.ts
var GRID_CELL_SIZES = {
  narrow: 120,
  wide: 180
};
var MARGIN = 95;
var EXTRA_PADDING = 120;
var COL2_PER_CELL = 2;
function findUnionNode(nodes, id) {
  const node = nodes.get(id);
  if (node.parent === id) return { root: id, offset: { x: 0, y: 0 } };
  const parent = findUnionNode(nodes, node.parent);
  const offset = { x: node.dx + parent.offset.x, y: node.dy + parent.offset.y };
  nodes.set(id, { parent: parent.root, dx: offset.x, dy: offset.y });
  return { root: parent.root, offset };
}
function getLayoutVectors(constraints) {
  const byPair = /* @__PURE__ */ new Map();
  constraints.forEach((c, index) => {
    const key = JSON.stringify([c.person, c.relativeTo]);
    let vector = byPair.get(key);
    if (!vector) {
      vector = {
        person: c.person,
        relativeTo: c.relativeTo,
        dx: 0,
        dy: 0,
        index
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
function buildUnionFind(ids) {
  const parent = /* @__PURE__ */ new Map();
  for (const id of ids) parent.set(id, id);
  return parent;
}
function findRoot(parent, id) {
  const root = parent.get(id);
  if (root === id) return id;
  const resolved = findRoot(parent, root);
  parent.set(id, resolved);
  return resolved;
}
function computeGenerations(ast, ids) {
  const gen = {};
  for (const id of ids) gen[id] = 0;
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
function shiftCandidates(radius) {
  const list = [];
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
  list.sort(
    (a, b) => Math.abs(a.y) - Math.abs(b.y) || b.x2 - a.x2 || a.y - b.y
  );
  return list;
}
function buildAutoLayout(ast) {
  const ids = Object.keys(ast.persons);
  const gen = computeGenerations(ast, ids);
  const minGen = Math.min(...ids.map((id) => gen[id]));
  const rowOf = {};
  for (const id of ids) rowOf[id] = gen[id] - minGen;
  const validRelations = ast.relations.filter(
    (rel) => rel.from.some((id) => id in rowOf) && rel.to.some((id) => id in rowOf)
  );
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
  const indexOf = /* @__PURE__ */ new Map();
  ids.forEach((id, index) => indexOf.set(id, index));
  const byDefinitionOrder = (a, b) => indexOf.get(a) - indexOf.get(b);
  const spousePriority = {
    married: 0,
    separated: 1,
    divorced: 2
  };
  const orderSpouseClusterMembers = (members) => {
    if (members.length <= 1) return members.slice();
    const memberSet = new Set(members);
    const relations = spouseRelations.filter(
      (rel) => memberSet.has(rel.from) && memberSet.has(rel.to)
    );
    const adjacency = /* @__PURE__ */ new Map();
    for (const id of members) adjacency.set(id, /* @__PURE__ */ new Set());
    const reaches = (start, target) => {
      const stack = [start];
      const seen = /* @__PURE__ */ new Set();
      while (stack.length > 0) {
        const current = stack.pop();
        if (current === target) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        for (const next of adjacency.get(current) ?? []) stack.push(next);
      }
      return false;
    };
    const addBefore = (left, right) => {
      if (left === right || reaches(left, right) || reaches(right, left)) return;
      adjacency.get(left).add(right);
    };
    for (const rel of relations) addBefore(rel.from, rel.to);
    const byFrom = /* @__PURE__ */ new Map();
    const byTo = /* @__PURE__ */ new Map();
    for (const rel of relations) {
      const fromList = byFrom.get(rel.from) ?? [];
      fromList.push(rel);
      byFrom.set(rel.from, fromList);
      const toList = byTo.get(rel.to) ?? [];
      toList.push(rel);
      byTo.set(rel.to, toList);
    }
    for (const list of byFrom.values()) {
      list.sort(
        (a, b) => spousePriority[a.type] - spousePriority[b.type] || a.relIndex - b.relIndex
      );
      for (let i = 1; i < list.length; i += 1) {
        addBefore(list[i - 1].to, list[i].to);
      }
    }
    for (const list of byTo.values()) {
      list.sort(
        (a, b) => spousePriority[b.type] - spousePriority[a.type] || a.relIndex - b.relIndex
      );
      for (let i = 1; i < list.length; i += 1) {
        addBefore(list[i - 1].from, list[i].from);
      }
    }
    const ordered = [];
    const placed = /* @__PURE__ */ new Set();
    while (ordered.length < members.length) {
      const candidates = members.filter((id) => {
        if (placed.has(id)) return false;
        for (const [left, rights] of adjacency) {
          if (!placed.has(left) && rights.has(id)) return false;
        }
        return true;
      });
      candidates.sort(byDefinitionOrder);
      const next = candidates[0] ?? members.find((id) => !placed.has(id));
      ordered.push(next);
      placed.add(next);
    }
    return ordered;
  };
  const spouseClusterMembers = /* @__PURE__ */ new Map();
  for (const id of ids) {
    const root = findRoot(spouseParent, id);
    if (!spouseClusterMembers.has(root)) spouseClusterMembers.set(root, []);
    spouseClusterMembers.get(root).push(id);
  }
  const spouseClusters = [...spouseClusterMembers.values()].map(
    orderSpouseClusterMembers
  );
  const spouseClusterOf = {};
  spouseClusters.forEach((members, index) => {
    for (const id of members) spouseClusterOf[id] = index;
  });
  const spouseClusterRow = [];
  spouseClusters.forEach((members, index) => {
    const row = Math.max(...members.map((id) => rowOf[id]));
    spouseClusterRow[index] = row;
    for (const id of members) rowOf[id] = row;
  });
  const occupiedByRow = /* @__PURE__ */ new Map();
  const autoCol2 = {};
  const fitsSpan = (row, start2, size) => {
    const occupied = occupiedByRow.get(row) ?? [];
    const lo = start2 - 1;
    const hi = start2 + COL2_PER_CELL * (size - 1) + 1;
    return !occupied.some((value) => value >= lo && value <= hi);
  };
  const findFreeSpan = (row, size, desiredStart2) => {
    if (desiredStart2 === void 0) {
      let start2 = 0;
      while (!fitsSpan(row, start2, size)) start2 += COL2_PER_CELL;
      return start2;
    }
    for (let delta = 0; delta <= COL2_PER_CELL * ids.length + 2; delta += 1) {
      const candidates = delta === 0 ? [desiredStart2] : [desiredStart2 + delta, desiredStart2 - delta];
      for (const start2 of candidates) {
        if (fitsSpan(row, start2, size)) return start2;
      }
    }
    return desiredStart2;
  };
  const occupy = (row, members, start2) => {
    const occupied = occupiedByRow.get(row) ?? [];
    members.forEach((id, index) => {
      const col2 = start2 + index * COL2_PER_CELL;
      autoCol2[id] = col2;
      occupied.push(col2);
    });
    occupied.sort((a, b) => a - b);
    occupiedByRow.set(row, occupied);
  };
  const linksBySpouseCluster = /* @__PURE__ */ new Map();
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
          children: [{ id: child, relationIndex: relIndex, toIndex }]
        });
      }
      linksBySpouseCluster.set(spouseClusterId, list);
    });
  });
  const siblingClusters = [];
  const siblingClusterOf = {};
  const maxRow = Math.max(...spouseClusterRow);
  for (let row = 0; row <= maxRow; row += 1) {
    const rowSpouseClusters = spouseClusters.map((_, index) => index).filter((index) => spouseClusterRow[index] === row);
    const linked = rowSpouseClusters.filter(
      (index) => (linksBySpouseCluster.get(index)?.length ?? 0) > 0
    );
    const siblingGroups = /* @__PURE__ */ new Map();
    for (const index of linked) {
      const primary = linksBySpouseCluster.get(index)[0];
      const list = siblingGroups.get(primary.signature) ?? [];
      list.push(index);
      siblingGroups.set(primary.signature, list);
    }
    const earliestLink = (index) => linksBySpouseCluster.get(index).slice().sort(
      (a, b) => a.relationIndex - b.relationIndex || a.toIndex - b.toIndex
    )[0];
    const orderedSiblingClusters = [...siblingGroups.entries()].flatMap(
      ([signature, group]) => {
        group.sort((a, b) => {
          const linkA = earliestLink(a);
          const linkB = earliestLink(b);
          return linkA.relationIndex - linkB.relationIndex || linkA.toIndex - linkB.toIndex;
        });
        const parentIds = /* @__PURE__ */ new Set();
        for (const index of group) {
          for (const link of linksBySpouseCluster.get(index)) {
            for (const parentId of link.parentIds) parentIds.add(parentId);
          }
        }
        const parentCols2 = [...parentIds].filter((id) => rowOf[id] < row && autoCol2[id] !== void 0).map((id) => autoCol2[id]);
        if (parentCols2.length === 0) return [];
        const center2 = parentCols2.reduce((sum, col2) => sum + col2, 0) / parentCols2.length;
        const members = group.flatMap((index) => spouseClusters[index]);
        const memberIndexOf = /* @__PURE__ */ new Map();
        members.forEach((id, index) => memberIndexOf.set(id, index));
        const childOrder = /* @__PURE__ */ new Map();
        for (const index of group) {
          for (const link of linksBySpouseCluster.get(index)) {
            if (link.signature !== signature) continue;
            for (const child of link.children) {
              const current = childOrder.get(child.id);
              if (!current || child.relationIndex < current.relationIndex || child.relationIndex === current.relationIndex && child.toIndex < current.toIndex) {
                childOrder.set(child.id, {
                  relationIndex: child.relationIndex,
                  toIndex: child.toIndex
                });
              }
            }
          }
        }
        const orderedChildIds = [...childOrder.entries()].sort(
          (a, b) => a[1].relationIndex - b[1].relationIndex || a[1].toIndex - b[1].toIndex
        ).map(([id]) => id);
        const firstChildId = orderedChildIds[0] ?? members[0];
        const lastChildId = orderedChildIds[orderedChildIds.length - 1] ?? members[members.length - 1];
        const firstChildIndex = memberIndexOf.get(firstChildId) ?? 0;
        const lastChildIndex = memberIndexOf.get(lastChildId) ?? members.length - 1;
        return [
          {
            members,
            center2,
            firstChildIndex,
            lastChildIndex
          }
        ];
      }
    );
    orderedSiblingClusters.sort((a, b) => a.center2 - b.center2);
    for (const siblingCluster of orderedSiblingClusters) {
      const desiredStart2 = Math.round(
        siblingCluster.center2 - (siblingCluster.firstChildIndex + siblingCluster.lastChildIndex)
      );
      const start2 = findFreeSpan(
        row,
        siblingCluster.members.length,
        desiredStart2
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
      if (linked.includes(index) && members.every((id) => autoCol2[id] !== void 0)) {
        continue;
      }
      occupy(row, members, findFreeSpan(row, members.length));
    }
  }
  const minCol2 = Math.min(...ids.map((id) => autoCol2[id]));
  for (const id of ids) autoCol2[id] -= minCol2;
  const hardLinks = [];
  const seenLinks = /* @__PURE__ */ new Set();
  const addHardLink = (from, to, kind) => {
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
  const parentPairs = [];
  const seenParentPairs = /* @__PURE__ */ new Set();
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
    parentPairs
  };
}
function buildHardUnits(auto) {
  const parent = buildUnionFind(auto.ids);
  for (const link of auto.hardLinks) {
    parent.set(findRoot(parent, link.from), findRoot(parent, link.to));
  }
  const units = /* @__PURE__ */ new Map();
  const unitOf = {};
  for (const id of auto.ids) {
    const root = findRoot(parent, id);
    unitOf[id] = root;
    const list = units.get(root) ?? [];
    list.push(id);
    units.set(root, list);
  }
  return { unitOf, units };
}
function solveConstraints(auto, layout) {
  const nodes = /* @__PURE__ */ new Map();
  for (const id of auto.ids) {
    nodes.set(id, { parent: id, dx: 0, dy: 0 });
  }
  const idSet = new Set(auto.ids);
  const hardUnits = buildHardUnits(auto);
  const addEdge = (from, to, dx, dy) => {
    const a = findUnionNode(nodes, from);
    const b = findUnionNode(nodes, to);
    if (a.root === b.root) {
      return b.offset.x - a.offset.x === dx && b.offset.y - a.offset.y === dy;
    }
    nodes.set(b.root, {
      parent: a.root,
      dx: dx + a.offset.x - b.offset.x,
      dy: dy + a.offset.y - b.offset.y
    });
    return true;
  };
  for (const link of auto.hardLinks) {
    addEdge(link.from, link.to, link.dx2, link.dy);
  }
  const componentHasHardGroup = (root) => {
    for (const id of auto.ids) {
      const found = findUnionNode(nodes, id);
      if (found.root !== root) continue;
      const unit = hardUnits.unitOf[id];
      if ((hardUnits.units.get(unit)?.length ?? 1) > 1) return true;
    }
    return false;
  };
  const errors = [];
  const effectiveLayout = getLayoutVectors(layout).filter(
    (c) => idSet.has(c.person) && idSet.has(c.relativeTo)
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
      let conflictIndex = c.index;
      if (actualDx2 !== dx2 && c.horizontalIndex !== void 0) {
        conflictIndex = c.horizontalIndex;
      } else if (actualDy !== c.dy && c.verticalIndex !== void 0) {
        conflictIndex = c.verticalIndex;
      }
      const sameSpouse = auto.spouseClusterOf[c.person] !== void 0 && auto.spouseClusterOf[c.person] === auto.spouseClusterOf[c.relativeTo];
      const sameSibling = auto.siblingClusterOf[c.person] !== void 0 && auto.siblingClusterOf[c.person] === auto.siblingClusterOf[c.relativeTo];
      if (sameSpouse) {
        errors.push({
          path: `layout[${conflictIndex}]`,
          message: "\u914D\u5076\u8005\u306E\u96A3\u4E26\u3073\u3068\u77DB\u76FE\u3057\u3066\u3044\u307E\u3059"
        });
      } else if (sameSibling) {
        errors.push({
          path: `layout[${conflictIndex}]`,
          message: "\u5144\u5F1F\u306E\u6A2A\u4E26\u3073\u3068\u77DB\u76FE\u3057\u3066\u3044\u307E\u3059"
        });
      } else if (componentHasHardGroup(person.root)) {
        errors.push({
          path: `layout[${conflictIndex}]`,
          message: "\u95A2\u4FC2\u304B\u3089\u6C7A\u307E\u308B\u6A2A\u4E26\u3073\u3068\u77DB\u76FE\u3057\u3066\u3044\u307E\u3059"
        });
      } else {
        errors.push({
          path: "layout",
          message: "\u76F8\u5BFE\u6307\u5B9A\u306E\u5FAA\u74B0\u306B\u77DB\u76FE\u304C\u3042\u308A\u307E\u3059"
        });
      }
      continue;
    }
    const delta = {
      x: dx2 + relative.offset.x - person.offset.x,
      y: c.dy + relative.offset.y - person.offset.y
    };
    let inversion = false;
    for (const pair of auto.parentPairs) {
      const parentRoot = findUnionNode(nodes, pair.parent).root;
      const childRoot = findUnionNode(nodes, pair.child).root;
      const inMerged = (parentRoot === person.root || parentRoot === relative.root) && (childRoot === person.root || childRoot === relative.root);
      if (!inMerged) continue;
      const parentOffset = findUnionNode(nodes, pair.parent).offset;
      const childOffset = findUnionNode(nodes, pair.child).offset;
      const parentRow = parentOffset.y + (parentRoot === person.root ? delta.y : 0);
      const childRow = childOffset.y + (childRoot === person.root ? delta.y : 0);
      if (childRow <= parentRow) {
        inversion = true;
        break;
      }
    }
    if (inversion) {
      errors.push({
        path: `layout[${c.verticalIndex ?? c.index}]`,
        message: "\u89AA\u5B50\u306E\u4E0A\u4E0B\u95A2\u4FC2\u304C\u9006\u8EE2\u3057\u307E\u3059"
      });
      continue;
    }
    addEdge(c.relativeTo, c.person, dx2, c.dy);
  }
  const offsets = /* @__PURE__ */ new Map();
  const rootOf = /* @__PURE__ */ new Map();
  for (const id of auto.ids) {
    const found = findUnionNode(nodes, id);
    offsets.set(id, found.offset);
    rootOf.set(id, found.root);
  }
  return { offsets, rootOf, errors };
}
function validateLayoutWithRelations(ast) {
  if (Object.keys(ast.persons).length === 0) return [];
  const auto = buildAutoLayout(ast);
  return solveConstraints(auto, ast.layout).errors;
}
function computeLayout(ast) {
  const ids = Object.keys(ast.persons);
  if (ids.length === 0) {
    const size2 = Math.max(640, MARGIN * 2 + EXTRA_PADDING);
    return {
      width: size2,
      height: size2,
      nodes: {},
      households: []
    };
  }
  const auto = buildAutoLayout(ast);
  const { rowOf, autoCol2 } = auto;
  const solved = solveConstraints(auto, ast.layout);
  const offsets = solved.offsets;
  const rootOf = solved.rootOf;
  const hardUnits = buildHardUnits(auto);
  const indexOf = /* @__PURE__ */ new Map();
  ids.forEach((id, index) => indexOf.set(id, index));
  const byDefinitionOrder = (a, b) => indexOf.get(a) - indexOf.get(b);
  const layoutTouched = /* @__PURE__ */ new Set();
  for (const c of ast.layout) {
    if (ids.includes(c.person) && ids.includes(c.relativeTo)) {
      layoutTouched.add(c.person);
      layoutTouched.add(c.relativeTo);
    }
  }
  const groups = [];
  const componentMembers = /* @__PURE__ */ new Map();
  for (const id of ids) {
    const root = rootOf.get(id);
    const list = componentMembers.get(root) ?? [];
    list.push(id);
    componentMembers.set(root, list);
  }
  for (const members of componentMembers.values()) {
    const unitsInComponent = /* @__PURE__ */ new Map();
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
    const cellKey = (id) => {
      const off = offsets.get(id);
      return `${off.x},${off.y}`;
    };
    const buckets = [];
    const bucketCells = [];
    for (const [unitId, unitMembers] of unitList) {
      const cells = unitMembers.map(cellKey);
      let bucketIndex = buckets.findIndex(
        (_, index) => !cells.some((key) => bucketCells[index].has(key))
      );
      if (bucketIndex === -1) {
        bucketIndex = buckets.length;
        buckets.push([]);
        bucketCells.push(/* @__PURE__ */ new Set());
      }
      buckets[bucketIndex].push(unitId);
      for (const key of cells) bucketCells[bucketIndex].add(key);
    }
    const hasLayout = members.some((id) => layoutTouched.has(id));
    const mainMembers = buckets[0].flatMap((unitId) => unitsInComponent.get(unitId)).sort(byDefinitionOrder);
    let sumCol2 = 0;
    let sumRow = 0;
    for (const id of mainMembers) {
      const offset = offsets.get(id);
      sumCol2 += autoCol2[id] - offset.x;
      sumRow += rowOf[id] - offset.y;
    }
    const target = {
      col2: Math.round(sumCol2 / mainMembers.length),
      row: Math.round(sumRow / mainMembers.length)
    };
    buckets.forEach((bucket, bucketIndex) => {
      const groupMembers = bucket.flatMap((unitId) => unitsInComponent.get(unitId)).sort(byDefinitionOrder);
      const groupOffsets = /* @__PURE__ */ new Map();
      for (const id of groupMembers) {
        const offset = offsets.get(id);
        groupOffsets.set(id, { x: offset.x, y: offset.y });
      }
      groups.push({
        members: groupMembers,
        offsets: groupOffsets,
        target,
        constrained: hasLayout,
        extra: bucketIndex > 0,
        sortKey: `${target.row},${target.col2},${groupMembers[0]}`
      });
    });
  }
  groups.sort((a, b) => {
    if (a.constrained !== b.constrained) return a.constrained ? -1 : 1;
    if (a.extra !== b.extra) return a.extra ? 1 : -1;
    return a.sortKey.localeCompare(b.sortKey, "en", { numeric: true });
  });
  const gridPos = {};
  const finalOccupiedByRow = /* @__PURE__ */ new Map();
  const fitsFinal = (cells) => {
    const byRow = /* @__PURE__ */ new Map();
    const candidateRows = /* @__PURE__ */ new Map();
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
      const parentRow = candidateRows.get(parent) ?? gridPos[parent]?.row;
      const childRow = candidateRows.get(child) ?? gridPos[child]?.row;
      if (parentRow !== void 0 && childRow !== void 0 && childRow <= parentRow) {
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
          const rel = group.offsets.get(id);
          return {
            id,
            col2: group.target.col2 + rel.x + shift.x2,
            row: group.target.row + rel.y + shift.y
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
  const spanX = (maxUsedCol2 - minUsedCol2) / 2 * cellSize;
  const spanY = (maxUsedRow - minUsedRow) * cellSize;
  const size = Math.max(
    640,
    MARGIN * 2 + EXTRA_PADDING + Math.max(spanX, spanY)
  );
  const width = size;
  const height = size;
  const offsetX = (width - spanX) / 2;
  const offsetY = (height - spanY) / 2;
  const nodes = {};
  for (const id of ids) {
    nodes[id] = {
      id,
      x: offsetX + (gridPos[id].col2 - minUsedCol2) / 2 * cellSize,
      y: offsetY + (gridPos[id].row - minUsedRow) * cellSize,
      gen: gridPos[id].row - minUsedRow
    };
  }
  const households = [];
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
      height: maxY - minY
    });
  }
  return { width, height, nodes, households };
}

// src/types.ts
var DEFAULT_HOUSEHOLD_FILL = "rgba(9,105,218,0.03)";

// src/parser.ts
var CaregramParseError = class extends Error {
  errors;
  constructor(errors) {
    super(errors.join("\n"));
    this.name = "CaregramParseError";
    this.errors = errors;
  }
};
var TOP_LEVEL_KEYS = /* @__PURE__ */ new Set([
  "version",
  "meta",
  "render",
  "persons",
  "households",
  "relations",
  "ecomaps",
  "layout"
]);
var RENDER_KEYS = /* @__PURE__ */ new Set(["show_meta", "grid", "image"]);
var PERSON_KEYS = /* @__PURE__ */ new Set([
  "sex",
  "label",
  "age",
  "self",
  "deceased",
  "died_age",
  "role",
  "dist",
  "kinship",
  "condition",
  "residence",
  "death_mark"
]);
var HOUSEHOLD_KEYS = /* @__PURE__ */ new Set([
  "id",
  "label",
  "style",
  "kind",
  "members",
  "fill"
]);
var RELATION_KEYS = /* @__PURE__ */ new Set(["type", "from", "to", "note"]);
var ECOMAP_KEYS = /* @__PURE__ */ new Set([
  "from",
  "to",
  "line",
  "direction",
  "intensity",
  "note"
]);
var LAYOUT_KEYS = /* @__PURE__ */ new Set(["person", "relative_to", "direction", "steps"]);
var LAYOUT_DIRECTIONS = [
  "up",
  "down",
  "left",
  "right"
];
var GRID_SIZES = ["narrow", "wide"];
var IMAGE_TYPES = ["png", "svg"];
var RELATION_TYPES = [
  "married",
  "divorced",
  "separated",
  "parent"
];
var ECOMAP_LINES = [
  "strong",
  "normal",
  "weak",
  "stress",
  "conflict",
  "abuse"
];
var ECOMAP_INTENSITY_LINES = /* @__PURE__ */ new Set(["conflict", "abuse"]);
var INTENSITIES = ["low", "medium", "high"];
var ECOMAP_DIRECTIONS = [
  "none",
  "from_to",
  "to_from",
  "both"
];
var HOUSEHOLD_STYLES = ["dashed", "solid"];
var HOUSEHOLD_KINDS = ["co_residence", "household"];
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonNegativeInteger(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
function isInteger(value) {
  return typeof value === "number" && Number.isInteger(value);
}
function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}
function quoteList(values) {
  return values.join(" / ");
}
function isValidHouseholdFill(value) {
  const trimmed = value.trim();
  if (trimmed === "") return false;
  if (/^[a-zA-Z]+$/.test(trimmed)) return true;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return true;
  }
  return /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9.,%/\s+deg-]+\s*\)$/.test(trimmed);
}
var Validator = class {
  errors = [];
  warnings = [];
  error(path, message) {
    this.errors.push(`${path}: ${message}`);
  }
  warn(path, message) {
    this.warnings.push(`${path}: ${message}`);
  }
  unknownKeys(path, raw, allowed) {
    for (const key of Object.keys(raw)) {
      if (!allowed.has(key)) {
        this.error(`${path}.${key}`, "\u672A\u5B9A\u7FA9\u306E\u9805\u76EE\u3067\u3059");
      }
    }
  }
};
function parseCaregram(input) {
  const document = parseDocument(input, {
    version: "1.2",
    strict: true,
    uniqueKeys: true
  });
  if (document.errors.length > 0) {
    throw new CaregramParseError(
      document.errors.map((error) => `YAML\u69CB\u6587\u30A8\u30E9\u30FC: ${error.message.trim()}`)
    );
  }
  let raw;
  try {
    raw = document.toJS();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CaregramParseError([`YAML\u69CB\u6587\u30A8\u30E9\u30FC: ${message}`]);
  }
  if (!isRecord(raw)) {
    throw new CaregramParseError([
      "\u6587\u66F8: \u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u306F\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
    ]);
  }
  const v = new Validator();
  v.unknownKeys("\u6587\u66F8", raw, TOP_LEVEL_KEYS);
  if ("version" in raw) {
    if (raw.version !== 1) {
      v.error("version", "1 \u306E\u307F\u5BFE\u5FDC\u3057\u3066\u3044\u307E\u3059");
    }
  }
  const parsedMeta = parseMeta(v, raw.meta);
  const parsedRender = parseRender(v, raw.render);
  const sections = {
    meta: parsedMeta.meta,
    anonymized: parsedMeta.anonymized,
    showMeta: parsedRender.showMeta,
    gridSize: parsedRender.gridSize,
    imageType: parsedRender.imageType,
    persons: parsePersons(v, raw.persons),
    households: parseHouseholds(v, raw.households),
    relations: parseRelations(v, raw.relations),
    ecomaps: parseEcomaps(v, raw.ecomaps),
    layout: parseLayout(v, raw.layout)
  };
  validateReferences(v, sections);
  validateLayoutConsistency(v, sections);
  validatePersonWarnings(v, raw.persons, sections.persons);
  if (v.errors.length > 0) {
    throw new CaregramParseError(v.errors);
  }
  const ast = {
    version: 1,
    meta: sections.meta,
    anonymized: sections.anonymized,
    showMeta: sections.showMeta,
    gridSize: sections.gridSize,
    imageType: sections.imageType,
    persons: sections.persons,
    households: sections.households,
    relations: sections.relations,
    ecomaps: sections.ecomaps,
    layout: sections.layout
  };
  return { ast, warnings: v.warnings };
}
function parseMeta(v, value) {
  const meta = {};
  let anonymized = false;
  if (value === void 0) return { meta, anonymized };
  if (!isRecord(value)) {
    v.error("meta", "\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return { meta, anonymized };
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === "show") {
      v.error(
        "meta.show",
        "\u5EC3\u6B62\u3055\u308C\u307E\u3057\u305F\u3002render.show_meta \u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
      );
      continue;
    }
    if (key === "grid") {
      v.error("meta.grid", "\u5EC3\u6B62\u3055\u308C\u307E\u3057\u305F\u3002render.grid \u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      continue;
    }
    if (key === "image") {
      v.error("meta.image", "\u5EC3\u6B62\u3055\u308C\u307E\u3057\u305F\u3002render.image \u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      continue;
    }
    if (key === "anonymized") {
      if (typeof item !== "boolean") {
        v.error("meta.anonymized", "true / false \u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
        continue;
      }
      anonymized = item;
      continue;
    }
    if (typeof item !== "string") {
      v.error(`meta.${key}`, "\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      continue;
    }
    meta[key] = item;
  }
  return { meta, anonymized };
}
function parseRender(v, value) {
  let showMeta = true;
  let gridSize = "narrow";
  let imageType = "png";
  if (value === void 0) return { showMeta, gridSize, imageType };
  if (!isRecord(value)) {
    v.error("render", "\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return { showMeta, gridSize, imageType };
  }
  v.unknownKeys("render", value, RENDER_KEYS);
  if (value.show_meta !== void 0) {
    if (typeof value.show_meta !== "boolean") {
      v.error("render.show_meta", "true / false \u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    } else {
      showMeta = value.show_meta;
    }
  }
  if (value.grid !== void 0) {
    if (typeof value.grid === "string" && GRID_SIZES.includes(value.grid)) {
      gridSize = value.grid;
    } else {
      v.error(
        "render.grid",
        `${quoteList(GRID_SIZES)} \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    }
  }
  if (value.image !== void 0) {
    if (typeof value.image === "string" && IMAGE_TYPES.includes(value.image)) {
      imageType = value.image;
    } else {
      v.error(
        "render.image",
        `${quoteList(IMAGE_TYPES)} \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    }
  }
  return { showMeta, gridSize, imageType };
}
function parsePersons(v, value) {
  const persons = {};
  if (value === void 0) return persons;
  if (!isRecord(value)) {
    v.error("persons", "\u4EBA\u7269 ID \u3092\u30AD\u30FC\u3068\u3059\u308B\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return persons;
  }
  for (const [id, item] of Object.entries(value)) {
    const path = `persons.${id}`;
    if (!id.trim()) {
      v.error(path, "\u4EBA\u7269 ID \u306F\u7A7A\u306B\u3067\u304D\u307E\u305B\u3093");
      continue;
    }
    if (!isRecord(item)) {
      v.error(path, "\u5C5E\u6027\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      continue;
    }
    v.unknownKeys(path, item, PERSON_KEYS);
    let sex = "U";
    if (item.sex !== void 0) {
      if (typeof item.sex === "string" && ["M", "F", "U"].includes(item.sex)) {
        sex = item.sex;
      } else {
        v.error(`${path}.sex`, "M / F / U \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let age;
    if (item.age !== void 0) {
      if (isNonNegativeInteger(item.age)) {
        age = item.age;
      } else {
        v.error(`${path}.age`, "0 \u4EE5\u4E0A\u306E\u6574\u6570\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let self = false;
    if (item.self !== void 0) {
      if (typeof item.self === "boolean") {
        self = item.self;
      } else {
        v.error(`${path}.self`, "true / false \u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let deceased = false;
    if (item.deceased !== void 0) {
      if (typeof item.deceased === "boolean") {
        deceased = item.deceased;
      } else {
        v.error(`${path}.deceased`, "true / false \u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let diedAge;
    if (item.died_age !== void 0) {
      if (isNonNegativeInteger(item.died_age)) {
        diedAge = item.died_age;
      } else {
        v.error(`${path}.died_age`, "0 \u4EE5\u4E0A\u306E\u6574\u6570\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let roles = [];
    if (item.role !== void 0) {
      if (Array.isArray(item.role) && item.role.every((role) => typeof role === "string")) {
        roles = item.role;
      } else {
        v.error(`${path}.role`, "\u6587\u5B57\u5217\u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    const stringFields = [
      ["label", item.label],
      ["dist", item.dist],
      ["kinship", item.kinship],
      ["condition", item.condition],
      ["residence", item.residence]
    ];
    for (const [key, rawValue] of stringFields) {
      if (rawValue !== void 0 && typeof rawValue !== "string") {
        v.error(`${path}.${key}`, "\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let deathMark = "cross";
    if (item.death_mark !== void 0) {
      if (item.death_mark === "black" || item.death_mark === "cross") {
        deathMark = item.death_mark;
      } else {
        v.error(`${path}.death_mark`, "black / cross \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    const label = typeof item.label === "string" ? item.label : typeof item.kinship === "string" ? item.kinship : id;
    persons[id] = {
      id,
      sex,
      label,
      age,
      self,
      deceased,
      diedAge,
      roles,
      dist: typeof item.dist === "string" ? item.dist : void 0,
      kinship: typeof item.kinship === "string" ? item.kinship : void 0,
      condition: typeof item.condition === "string" ? item.condition : void 0,
      residence: typeof item.residence === "string" ? item.residence : void 0,
      deathMark
    };
  }
  return persons;
}
function validatePersonWarnings(v, rawPersons, persons) {
  if (!isRecord(rawPersons)) return;
  for (const [id, person] of Object.entries(persons)) {
    const raw = rawPersons[id];
    if (person.deceased && person.age !== void 0 && person.diedAge === void 0) {
      v.warn(
        `persons.${id}`,
        "deceased: true \u306E\u4EBA\u7269\u306B age \u304C\u6307\u5B9A\u3055\u308C\u3066\u3044\u307E\u3059\u3002\u4EAB\u5E74\u306F died_age \u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
      );
    }
    if (isRecord(raw) && raw.death_mark !== void 0 && !person.deceased) {
      v.warn(`persons.${id}.death_mark`, "deceased: true \u306E\u3068\u304D\u306E\u307F\u6709\u52B9\u3067\u3059");
    }
  }
}
function parseHouseholds(v, value) {
  const households = [];
  if (value === void 0) return households;
  if (!Array.isArray(value)) {
    v.error("households", "\u4E16\u5E2F\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return households;
  }
  const seenIds = /* @__PURE__ */ new Set();
  value.forEach((item, index) => {
    const basePath = `households[${index}]`;
    if (!isRecord(item)) {
      v.error(basePath, "\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      return;
    }
    v.unknownKeys(basePath, item, HOUSEHOLD_KEYS);
    let id = "";
    if (!isNonEmptyString(item.id)) {
      v.error(`${basePath}.id`, "\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    } else {
      id = item.id;
      if (seenIds.has(id)) {
        v.error(`${basePath}.id`, `\u4E16\u5E2F ID "${id}" \u304C\u91CD\u8907\u3057\u3066\u3044\u307E\u3059`);
      }
      seenIds.add(id);
    }
    let members = [];
    if (item.members !== void 0) {
      if (Array.isArray(item.members) && item.members.every((member) => typeof member === "string")) {
        members = item.members;
      } else {
        v.error(`${basePath}.members`, "\u4EBA\u7269 ID \u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    if (item.label !== void 0 && typeof item.label !== "string") {
      v.error(`${basePath}.label`, "\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    }
    let style = "dashed";
    if (item.style !== void 0) {
      if (typeof item.style === "string" && HOUSEHOLD_STYLES.includes(item.style)) {
        style = item.style;
      } else {
        v.error(`${basePath}.style`, "solid / dashed \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    let kind = "co_residence";
    if (item.kind !== void 0) {
      if (typeof item.kind === "string" && HOUSEHOLD_KINDS.includes(item.kind)) {
        kind = item.kind;
      } else {
        v.error(
          `${basePath}.kind`,
          "co_residence / household \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      }
    }
    let fill = DEFAULT_HOUSEHOLD_FILL;
    if (item.fill !== void 0) {
      if (typeof item.fill !== "string" || !isValidHouseholdFill(item.fill)) {
        v.error(
          `${basePath}.fill`,
          "CSS \u30AB\u30E9\u30FC\uFF08#rrggbb / rgb(...) / hsl(...) / \u8272\u540D\uFF09\u307E\u305F\u306F none \u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      } else {
        fill = item.fill.trim();
      }
    }
    households.push({
      id,
      label: typeof item.label === "string" ? item.label : void 0,
      style,
      kind,
      members,
      fill
    });
  });
  return households;
}
function parseIdArray(v, path, value) {
  if (!Array.isArray(value) || value.length === 0) {
    v.error(path, "1 \u3064\u4EE5\u4E0A\u306E\u4EBA\u7269 ID \u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return [];
  }
  const result = [];
  for (const entry of value) {
    if (!isNonEmptyString(entry)) {
      v.error(path, "\u4EBA\u7269 ID \u306F\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      continue;
    }
    result.push(entry);
  }
  return result;
}
function parseRelations(v, value) {
  const relations = [];
  if (value === void 0) return relations;
  if (!Array.isArray(value)) {
    v.error("relations", "\u95A2\u4FC2\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return relations;
  }
  value.forEach((item, index) => {
    const path = `relations[${index}]`;
    if (!isRecord(item)) {
      v.error(path, "\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      return;
    }
    v.unknownKeys(path, item, RELATION_KEYS);
    let type = null;
    if (typeof item.type === "string" && RELATION_TYPES.includes(item.type)) {
      type = item.type;
    } else {
      v.error(
        `${path}.type`,
        `\u672A\u5BFE\u5FDC\u307E\u305F\u306F\u672A\u6307\u5B9A\u306E\u95A2\u4FC2\u578B\u3067\u3059\uFF08\u5BFE\u5FDC: ${quoteList(RELATION_TYPES)}\uFF09`
      );
    }
    const from = parseIdArray(v, `${path}.from`, item.from);
    const to = parseIdArray(v, `${path}.to`, item.to);
    if (type !== null) {
      const single = type !== "parent";
      if (single && item.from !== void 0 && from.length > 1) {
        v.error(`${path}.from`, `${type} \u306F\u4EBA\u7269 ID \u3092 1 \u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044`);
      }
      if (single && item.to !== void 0 && to.length > 1) {
        v.error(`${path}.to`, `${type} \u306F\u4EBA\u7269 ID \u3092 1 \u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044`);
      }
    }
    if (item.note !== void 0 && typeof item.note !== "string") {
      v.error(`${path}.note`, "\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    }
    if (type !== null && from.length > 0 && to.length > 0) {
      relations.push({
        type,
        from,
        to,
        note: typeof item.note === "string" ? item.note : void 0
      });
    }
  });
  return relations;
}
function parseEcomaps(v, value) {
  const ecomaps = [];
  if (value === void 0) return ecomaps;
  if (!Array.isArray(value)) {
    v.error("ecomaps", "\u30A8\u30B3\u30DE\u30C3\u30D7\u95A2\u4FC2\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return ecomaps;
  }
  value.forEach((item, index) => {
    const path = `ecomaps[${index}]`;
    if (!isRecord(item)) {
      v.error(path, "\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      return;
    }
    v.unknownKeys(path, item, ECOMAP_KEYS);
    let from = "";
    if (!isNonEmptyString(item.from)) {
      v.error(`${path}.from`, "\u4EBA\u7269 ID \u3092 1 \u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    } else {
      from = item.from;
    }
    let to = "";
    if (!isNonEmptyString(item.to)) {
      v.error(`${path}.to`, "\u4EBA\u7269 ID \u3092 1 \u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    } else {
      to = item.to;
    }
    let line = "normal";
    if (item.line !== void 0) {
      if (typeof item.line === "string" && ECOMAP_LINES.includes(item.line)) {
        line = item.line;
      } else {
        v.error(
          `${path}.line`,
          "strong / normal / weak / stress / conflict / abuse \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      }
    }
    let direction = ECOMAP_INTENSITY_LINES.has(line) ? "from_to" : "none";
    if (item.direction !== void 0) {
      if (typeof item.direction === "string" && ECOMAP_DIRECTIONS.includes(item.direction)) {
        direction = item.direction;
      } else {
        v.error(
          `${path}.direction`,
          "none / from_to / to_from / both \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      }
    }
    let intensity = "medium";
    if (item.intensity !== void 0) {
      if (typeof item.intensity === "string" && INTENSITIES.includes(item.intensity)) {
        if (!ECOMAP_INTENSITY_LINES.has(line)) {
          v.error(
            `${path}.intensity`,
            "conflict / abuse \u3067\u306E\u307F\u6307\u5B9A\u3067\u304D\u307E\u3059"
          );
        } else {
          intensity = item.intensity;
        }
      } else {
        v.error(
          `${path}.intensity`,
          "low / medium / high \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      }
    }
    if (item.note !== void 0 && typeof item.note !== "string") {
      v.error(`${path}.note`, "\u6587\u5B57\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    }
    if (from && to) {
      ecomaps.push({
        from,
        to,
        line,
        direction,
        intensity,
        note: typeof item.note === "string" ? item.note : void 0
      });
    }
  });
  return ecomaps;
}
function parseLayout(v, value) {
  const layout = [];
  if (value === void 0) return layout;
  if (!Array.isArray(value)) {
    v.error("layout", "\u76F8\u5BFE\u914D\u7F6E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306E\u914D\u5217\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    return layout;
  }
  const seenAxes = /* @__PURE__ */ new Set();
  value.forEach((item, index) => {
    const path = `layout[${index}]`;
    if (!isRecord(item)) {
      v.error(path, "\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      return;
    }
    if (item.dx !== void 0 || item.dy !== void 0) {
      v.error(
        path,
        "dx / dy \u306F\u5EC3\u6B62\u3055\u308C\u307E\u3057\u305F\u3002direction\uFF08up / down / left / right\uFF09\u3068 steps \u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
      );
      return;
    }
    for (const key of Object.keys(item)) {
      if (key === "dx" || key === "dy") continue;
      if (!LAYOUT_KEYS.has(key)) {
        v.error(`${path}.${key}`, "\u672A\u5B9A\u7FA9\u306E\u9805\u76EE\u3067\u3059");
      }
    }
    let person = "";
    if (!isNonEmptyString(item.person)) {
      v.error(`${path}.person`, "\u4EBA\u7269 ID \u3092 1 \u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    } else {
      person = item.person;
    }
    let relativeTo = "";
    if (!isNonEmptyString(item.relative_to)) {
      v.error(`${path}.relative_to`, "\u4EBA\u7269 ID \u3092 1 \u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    } else {
      relativeTo = item.relative_to;
    }
    let direction;
    if (!isNonEmptyString(item.direction) || !LAYOUT_DIRECTIONS.includes(item.direction)) {
      v.error(
        `${path}.direction`,
        "up / down / left / right \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044"
      );
    } else {
      direction = item.direction;
    }
    let steps = 1;
    if (item.steps !== void 0) {
      if (isInteger(item.steps) && item.steps >= 1) {
        steps = item.steps;
      } else {
        v.error(`${path}.steps`, "1 \u4EE5\u4E0A\u306E\u6574\u6570\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
      }
    }
    if (!person || !relativeTo) return;
    if (person === relativeTo) {
      v.error(`${path}.relative_to`, "\u81EA\u8EAB\u3092\u57FA\u6E96\u306B\u3067\u304D\u307E\u305B\u3093");
      return;
    }
    if (!direction) return;
    const axis = direction === "left" || direction === "right" ? "horizontal" : "vertical";
    const axisKey = JSON.stringify([person, relativeTo, axis]);
    if (seenAxes.has(axisKey)) {
      v.error(
        `${path}.direction`,
        "\u540C\u3058\u4EBA\u7269\u3068\u57FA\u6E96\u306B\u5BFE\u3057\u3066\u5DE6\u53F3\uFF08\u307E\u305F\u306F\u4E0A\u4E0B\uFF09\u306E\u6307\u5B9A\u304C\u91CD\u8907\u3057\u3066\u3044\u307E\u3059"
      );
      return;
    }
    seenAxes.add(axisKey);
    layout.push({ person, relativeTo, direction, steps });
  });
  return layout;
}
function validateLayoutConsistency(v, sections) {
  const errors = validateLayoutWithRelations({
    persons: sections.persons,
    relations: sections.relations,
    layout: sections.layout
  });
  for (const error of errors) {
    v.error(error.path, error.message);
  }
}
function validateReferences(v, sections) {
  const personIds = new Set(Object.keys(sections.persons));
  sections.households.forEach((household, index) => {
    household.members.forEach((member) => {
      if (!personIds.has(member)) {
        v.warn(
          `households[${index}].members`,
          `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${member}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
        );
      }
    });
  });
  sections.relations.forEach((relation, index) => {
    for (const id of relation.from) {
      if (!personIds.has(id)) {
        v.warn(
          `relations[${index}].from`,
          `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${id}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
        );
      }
    }
    for (const id of relation.to) {
      if (!personIds.has(id)) {
        v.warn(
          `relations[${index}].to`,
          `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${id}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
        );
      }
    }
  });
  sections.ecomaps.forEach((ecomap, index) => {
    if (!personIds.has(ecomap.from)) {
      v.warn(
        `ecomaps[${index}].from`,
        `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${ecomap.from}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
      );
    }
    if (!personIds.has(ecomap.to)) {
      v.warn(
        `ecomaps[${index}].to`,
        `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${ecomap.to}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
      );
    }
  });
  sections.layout.forEach((entry, index) => {
    if (!personIds.has(entry.person)) {
      v.warn(
        `layout[${index}].person`,
        `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${entry.person}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
      );
    }
    if (!personIds.has(entry.relativeTo)) {
      v.warn(
        `layout[${index}].relative_to`,
        `\u672A\u5B9A\u7FA9\u306E\u4EBA\u7269 ID "${entry.relativeTo}" \u3092\u53C2\u7167\u3057\u3066\u3044\u307E\u3059`
      );
    }
  });
}

// src/geometry.ts
var HOUSEHOLD_ENVELOPE_RADIUS = 42;
var HOUSEHOLD_OPENING_RADIUS = 30;
var HOUSEHOLD_EXCLUDE_RADIUS = 66;
var HOUSEHOLD_TEXT_MARGIN = 6;
var HOUSEHOLD_EDGE_BULGE_MAX = 28;
var HOUSEHOLD_ENDPAD_MAX = 14;
var HOUSEHOLD_SPLINE_SAMPLES = 8;
var HOUSEHOLD_GRID_STEP = 6;
var HOUSEHOLD_DENSE_STEP = 2;
var HOUSEHOLD_SMOOTH_WIDTH = 6;
var HOUSEHOLD_OUTPUT_SPACING = 4;
function fmt(value, precision = 1) {
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}
function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function distancePointToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distance(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
function distancePointToPolyline(p, points) {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    best = Math.min(best, distancePointToSegment(p, points[i], points[i + 1]));
  }
  if (points.length === 1) best = distance(p, points[0]);
  return best;
}
function segmentsCross(a1, a2, b1, b2) {
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);
  return (d1 > 0 && d2 < 0 || d1 < 0 && d2 > 0) && (d3 > 0 && d4 < 0 || d3 < 0 && d4 > 0);
}
function cubicPoint(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  return {
    x: mt ** 3 * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t ** 3 * p3.x,
    y: mt ** 3 * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t ** 3 * p3.y
  };
}
function sampleCubic(p0, c1, c2, p3, steps) {
  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    points.push(cubicPoint(p0, c1, c2, p3, i / steps));
  }
  return points;
}
function catmullRomPath(points, closed, endpoints, precision = 1) {
  const f2 = (value) => fmt(value, precision);
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${f2(points[0].x)} ${f2(points[0].y)}`;
  if (n === 2) {
    return `M ${f2(points[0].x)} ${f2(points[0].y)} Q ${f2(
      (points[0].x + points[1].x) / 2
    )} ${f2((points[0].y + points[1].y) / 2)} ${f2(points[1].x)} ${f2(
      points[1].y
    )}`;
  }
  const parts = [`M ${f2(points[0].x)} ${f2(points[0].y)}`];
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i += 1) {
    const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const p1 = points[i % n];
    const p2 = points[(i + 1) % n];
    const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)];
    let c1 = {
      x: p1.x + (p2.x - p0.x) / 6,
      y: p1.y + (p2.y - p0.y) / 6
    };
    let c2 = {
      x: p2.x - (p3.x - p1.x) / 6,
      y: p2.y - (p3.y - p1.y) / 6
    };
    if (!closed && endpoints) {
      const segmentLength = distance(p1, p2);
      if (i === 0) {
        c1 = {
          x: p1.x + endpoints.start.x * (segmentLength / 6),
          y: p1.y + endpoints.start.y * (segmentLength / 6)
        };
      }
      if (i === segments - 1) {
        c2 = {
          x: p2.x - endpoints.end.x * (segmentLength / 6),
          y: p2.y - endpoints.end.y * (segmentLength / 6)
        };
      }
    }
    parts.push(
      `C ${f2(c1.x)} ${f2(c1.y)} ${f2(c2.x)} ${f2(c2.y)} ${f2(
        p2.x
      )} ${f2(p2.y)}`
    );
  }
  if (closed) parts.push("Z");
  return parts.join(" ");
}
function resampleClosedLoop(points, spacing) {
  if (points.length < 3) return points;
  const segmentLengths = [];
  let perimeter = 0;
  for (let i = 0; i < points.length; i += 1) {
    const next = points[(i + 1) % points.length];
    const segmentLength = distance(points[i], next);
    segmentLengths.push(segmentLength);
    perimeter += segmentLength;
  }
  if (perimeter < 1) return points;
  const count = Math.max(8, Math.round(perimeter / spacing));
  const result = [];
  let segmentIndex = 0;
  let segmentStart = 0;
  for (let k = 0; k < count; k += 1) {
    const target = perimeter * k / count;
    while (segmentIndex < segmentLengths.length - 1 && segmentStart + segmentLengths[segmentIndex] < target) {
      segmentStart += segmentLengths[segmentIndex];
      segmentIndex += 1;
    }
    const segmentLength = segmentLengths[segmentIndex];
    const t = segmentLength > 0 ? (target - segmentStart) / segmentLength : 0;
    const from = points[segmentIndex];
    const to = points[(segmentIndex + 1) % points.length];
    result.push({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t
    });
  }
  return result;
}
function smoothClosedLoop(points, sigma) {
  if (points.length < 3 || sigma <= 0) return points;
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const weights = [];
  let weightSum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    weights.push(w);
    weightSum += w;
  }
  const n = points.length;
  const result = [];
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
function convexHull(points) {
  const unique = [];
  for (const point of points) {
    if (!unique.some((p) => p.x === point.x && p.y === point.y)) {
      unique.push(point);
    }
  }
  if (unique.length <= 2) return unique;
  const sorted = [...unique].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const point = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}
function sampleClosedCatmullRom(points, samplesPerSegment) {
  const n = points.length;
  if (n < 3) return points;
  const result = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1 = {
      x: p1.x + (p2.x - p0.x) / 6,
      y: p1.y + (p2.y - p0.y) / 6
    };
    const c2 = {
      x: p2.x - (p3.x - p1.x) / 6,
      y: p2.y - (p3.y - p1.y) / 6
    };
    for (let s = 0; s < samplesPerSegment; s += 1) {
      result.push(cubicPoint(p1, c1, c2, p2, s / samplesPerSegment));
    }
  }
  return result;
}
function buildEnvelopeSkeleton(hull) {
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
    const control2 = [
      { x: a.x - ux * endPad, y: a.y - uy * endPad },
      { x: mid.x + nx * bulge, y: mid.y + ny * bulge },
      { x: b.x + ux * endPad, y: b.y + uy * endPad },
      { x: mid.x - nx * bulge, y: mid.y - ny * bulge }
    ];
    return sampleClosedCatmullRom(control2, HOUSEHOLD_SPLINE_SAMPLES);
  }
  const control = [];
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
      y: (a.y + b.y) / 2 + ny * bulge
    });
  }
  return sampleClosedCatmullRom(control, HOUSEHOLD_SPLINE_SAMPLES);
}
function pointInPolygon(p, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}
function signedDistanceToClosedLoop(p, loop) {
  let minDistance = Infinity;
  for (let i = 0; i < loop.length; i += 1) {
    minDistance = Math.min(
      minDistance,
      distancePointToSegment(p, loop[i], loop[(i + 1) % loop.length])
    );
  }
  return pointInPolygon(p, loop) ? -minDistance : minDistance;
}
function signedDistanceToLoops(p, loops) {
  let minDistance = Infinity;
  let inside = false;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i += 1) {
      minDistance = Math.min(
        minDistance,
        distancePointToSegment(p, loop[i], loop[(i + 1) % loop.length])
      );
    }
    if (pointInPolygon(p, loop)) inside = !inside;
  }
  if (!isFinite(minDistance)) return minDistance;
  return inside ? -minDistance : minDistance;
}
function expandMemberHullPoints(members, memberAreas, envelopeRadius, margin) {
  const result = [...members];
  const target = Math.max(0, envelopeRadius - margin);
  for (const { center, rect } of memberAreas) {
    const corners = [
      { x: rect.minX, y: rect.minY },
      { x: rect.maxX, y: rect.minY },
      { x: rect.minX, y: rect.maxY },
      { x: rect.maxX, y: rect.maxY }
    ];
    for (const corner of corners) {
      const dx = center.x - corner.x;
      const dy = center.y - corner.y;
      const dist = Math.hypot(dx, dy);
      if (dist > target && dist > 0) {
        result.push({
          x: corner.x + dx / dist * target,
          y: corner.y + dy / dist * target
        });
      }
    }
  }
  return result;
}
function buildErodedHouseholdField(hull, others, erosionRadius) {
  const skeleton = buildEnvelopeSkeleton(hull);
  const inwardOffset = erosionRadius - HOUSEHOLD_ENVELOPE_RADIUS;
  return {
    inside: (x, y) => {
      const p = { x, y };
      let signed = skeleton.length >= 3 ? signedDistanceToClosedLoop(p, skeleton) + inwardOffset : Infinity;
      for (const other of others) {
        signed = Math.max(
          signed,
          HOUSEHOLD_EXCLUDE_RADIUS + erosionRadius - distance(p, other)
        );
      }
      return signed;
    }
  };
}
function buildDilatedHouseholdField(erodedLoops, dilationRadius) {
  return {
    inside: (x, y) => {
      return signedDistanceToLoops({ x, y }, erodedLoops) - dilationRadius;
    }
  };
}
function buildSingleMemberField(center, others) {
  return {
    inside: (x, y) => {
      const p = { x, y };
      let signed = distance(p, center) - HOUSEHOLD_OPENING_RADIUS;
      for (const other of others) {
        signed = Math.max(
          signed,
          HOUSEHOLD_EXCLUDE_RADIUS - distance(p, other)
        );
      }
      return signed;
    }
  };
}
function marchingSquares(field, bounds, step) {
  const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / step));
  const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / step));
  const values = [];
  for (let j = 0; j <= rows; j += 1) {
    const row = [];
    const y = bounds.minY + j * step;
    for (let i = 0; i <= cols; i += 1) {
      const x = bounds.minX + i * step;
      row.push(field.inside(x, y));
    }
    values.push(row);
  }
  const pointCache = /* @__PURE__ */ new Map();
  const edgePoint = (key, ax, ay, av, bx, by, bv) => {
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
  const segments = [];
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
      const edgeId = (edge) => {
        if (edge === 0) return `h:${i}:${j}`;
        if (edge === 1) return `v:${i + 1}:${j}`;
        if (edge === 2) return `h:${i}:${j + 1}`;
        return `v:${i}:${j}`;
      };
      const getPoint = (edge) => {
        if (edge === 0) {
          return edgePoint(
            edgeId(edge),
            x0,
            y0,
            vTL,
            x1,
            y0,
            vTR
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
            vBR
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
            vBR
          );
        }
        return edgePoint(edgeId(edge), x0, y0, vTL, x0, y1, vBL);
      };
      const add = (e1, e2) => {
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
  const adjacency = /* @__PURE__ */ new Map();
  for (const [a, b] of segments) {
    if (!adjacency.has(a)) adjacency.set(a, []);
    if (!adjacency.has(b)) adjacency.set(b, []);
    adjacency.get(a).push(b);
    adjacency.get(b).push(a);
  }
  const edgeKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;
  const visited = /* @__PURE__ */ new Set();
  const loops = [];
  for (const [start, neighbors] of adjacency) {
    for (const first of neighbors) {
      if (visited.has(edgeKey(start, first))) continue;
      const loop = [pointCache.get(start)];
      visited.add(edgeKey(start, first));
      let previous = start;
      let current = first;
      while (current !== start) {
        loop.push(pointCache.get(current));
        const nextCandidates = adjacency.get(current) ?? [];
        let next = nextCandidates.find(
          (candidate) => candidate !== previous && !visited.has(edgeKey(current, candidate))
        );
        if (next === void 0) {
          next = nextCandidates.find(
            (candidate) => !visited.has(edgeKey(current, candidate))
          );
        }
        if (next === void 0) break;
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
function buildHouseholdOutline(members, others, _bounds, memberAreas = []) {
  if (members.length === 0) {
    return { path: "", loops: [], labelPoint: { x: 0, y: 0 } };
  }
  const hullInput = expandMemberHullPoints(
    members,
    memberAreas,
    HOUSEHOLD_ENVELOPE_RADIUS,
    HOUSEHOLD_TEXT_MARGIN
  );
  let minX = Math.min(...hullInput.map((p) => p.x));
  let maxX = Math.max(...hullInput.map((p) => p.x));
  let minY = Math.min(...hullInput.map((p) => p.y));
  let maxY = Math.max(...hullInput.map((p) => p.y));
  const padding = HOUSEHOLD_ENVELOPE_RADIUS + HOUSEHOLD_EDGE_BULGE_MAX + 16;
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
  let field;
  if (hull.length === 1) {
    field = buildSingleMemberField(hull[0], others);
  } else {
    const erodedField = buildErodedHouseholdField(
      hull,
      others,
      HOUSEHOLD_OPENING_RADIUS
    );
    const erodedLoops = marchingSquares(
      erodedField,
      fieldBounds,
      HOUSEHOLD_GRID_STEP
    );
    field = buildDilatedHouseholdField(
      erodedLoops,
      HOUSEHOLD_OPENING_RADIUS
    );
  }
  const rawLoops = marchingSquares(
    field,
    fieldBounds,
    HOUSEHOLD_GRID_STEP
  );
  const loops = rawLoops.map((loop) => {
    const dense = resampleClosedLoop(loop, HOUSEHOLD_DENSE_STEP);
    const smoothed = smoothClosedLoop(
      dense,
      HOUSEHOLD_SMOOTH_WIDTH / HOUSEHOLD_DENSE_STEP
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
      cy - 55
    )} ${fmt(cx + 60)} ${fmt(cy - 55)} ${fmt(cx + 60)} ${fmt(
      cy
    )} C ${fmt(cx + 60)} ${fmt(cy + 55)} ${fmt(cx - 60)} ${fmt(
      cy + 55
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
    path: loops.map((loop) => catmullRomPath(loop, true, void 0, 5)).join(" "),
    loops,
    labelPoint: { x: topPoint.x, y: topPoint.y }
  };
}
function routeSamples(p0, c1, c2, p3, wave) {
  if (!wave) {
    return {
      samples: sampleCubic(p0, c1, c2, p3, 60),
      path: `M ${fmt(p0.x)} ${fmt(p0.y)} C ${fmt(c1.x)} ${fmt(
        c1.y
      )} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(p3.x)} ${fmt(p3.y)}`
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
  const points = [];
  for (let i = 0; i <= sampleCount; i += 1) {
    const t = i / sampleCount;
    const p = cubicPoint(p0, c1, c2, p3, t);
    const mt = 1 - t;
    const tx = 3 * mt * mt * (c1.x - p0.x) + 6 * mt * t * (c2.x - c1.x) + 3 * t * t * (p3.x - c2.x);
    const ty = 3 * mt * mt * (c1.y - p0.y) + 6 * mt * t * (c2.y - c1.y) + 3 * t * t * (p3.y - c2.y);
    const tangentLength = Math.hypot(tx, ty);
    let nx = 0;
    let ny = 0;
    if (tangentLength > 1e-6) {
      nx = -ty / tangentLength;
      ny = tx / tangentLength;
    }
    const envelope = Math.min(1, Math.sin(Math.PI * t) ** 4 * 10);
    const offset = amplitude * Math.sin(2 * Math.PI * cycles * t) * envelope;
    points.push({ x: p.x + nx * offset, y: p.y + ny * offset });
  }
  const startDirection = {
    x: c1.x - p0.x,
    y: c1.y - p0.y
  };
  const startLength = Math.hypot(startDirection.x, startDirection.y) || 1;
  const endDirection = {
    x: p3.x - c2.x,
    y: p3.y - c2.y
  };
  const endLength = Math.hypot(endDirection.x, endDirection.y) || 1;
  return {
    samples: points,
    path: catmullRomPath(points, false, {
      start: {
        x: startDirection.x / startLength,
        y: startDirection.y / startLength
      },
      end: {
        x: endDirection.x / endLength,
        y: endDirection.y / endLength
      }
    })
  };
}
function segmentRectOverlapLength(a, b, rect) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p, q) => {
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
function relationOverlapLength(samples, relation) {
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
function routeEcomapCurve(options) {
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
    wave = false
  } = options;
  const chordX = to.x - from.x;
  const chordY = to.y - from.y;
  const chordLength = Math.hypot(chordX, chordY);
  if (chordLength <= nodeRadius * 2 + 2) return null;
  const ux = chordX / chordLength;
  const uy = chordY / chordLength;
  const nx = -uy;
  const ny = ux;
  const centerSide = (center.x - from.x) * nx + (center.y - from.y) * ny;
  const outwardNormals = Math.abs(centerSide) < 0.5 ? [
    { x: nx, y: ny },
    { x: -nx, y: -ny }
  ] : centerSide > 0 ? [{ x: -nx, y: -ny }] : [{ x: nx, y: ny }];
  const handleFactorPairs = [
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
    [2.1, 0.5]
  ];
  let best = null;
  let bestCost = Infinity;
  const evaluate = (samples, handleDeviation) => {
    let cost = 0;
    let polylineLength = 0;
    for (let i = 0; i < samples.length - 1; i += 1) {
      polylineLength += distance(samples[i], samples[i + 1]);
    }
    cost += polylineLength * 0.15 + handleDeviation * 14;
    for (const sample of samples) {
      if (sample.x < bounds.minX || sample.x > bounds.maxX || sample.y < bounds.minY || sample.y > bounds.maxY) {
        cost += 5e5;
      }
    }
    const avoidRadius = nodeRadius + nodeClearance;
    const softRadius = avoidRadius + 10;
    for (const other of others) {
      let minDistance = Infinity;
      for (let i = 0; i < samples.length - 1; i += 1) {
        minDistance = Math.min(
          minDistance,
          distancePointToSegment(other.center, samples[i], samples[i + 1])
        );
      }
      if (samples.length === 1) {
        minDistance = distance(samples[0], other.center);
      }
      if (minDistance < avoidRadius) {
        cost += 2e7 + (avoidRadius - minDistance) * 2e5;
      } else if (minDistance < softRadius) {
        cost += (softRadius - minDistance) * 250;
      }
    }
    if (supplementaryAreas.length > 0) {
      for (const area of supplementaryAreas) {
        let overlap = 0;
        for (let i = 0; i < samples.length - 1; i += 1) {
          overlap += segmentRectOverlapLength(
            samples[i],
            samples[i + 1],
            area
          );
        }
        if (overlap > 0) {
          cost += 2e5 + overlap * 3e3;
        }
      }
    }
    for (const relation of relationSegments) {
      const overlap = relationOverlapLength(samples, relation);
      if (overlap > 1.5) {
        cost += 2e6 + overlap * 1e4;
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
    1.65
  ];
  for (const outward of outwardNormals) {
    for (const angle of curveAngles) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const startU = {
        x: cos * ux + sin * outward.x,
        y: cos * uy + sin * outward.y
      };
      const endU = {
        x: -cos * ux + sin * outward.x,
        y: -cos * uy + sin * outward.y
      };
      const startLength = Math.hypot(startU.x, startU.y);
      const endLength = Math.hypot(endU.x, endU.y);
      startU.x /= startLength;
      startU.y /= startLength;
      endU.x /= endLength;
      endU.y /= endLength;
      const p0 = {
        x: from.x + startU.x * nodeRadius,
        y: from.y + startU.y * nodeRadius
      };
      const p3 = {
        x: to.x + endU.x * nodeRadius,
        y: to.y + endU.y * nodeRadius
      };
      const anchorChord = distance(p0, p3);
      const halfAngleCos = Math.cos(angle / 2);
      const baseHandle = Math.max(
        anchorChord / (3 * halfAngleCos * halfAngleCos),
        12
      );
      for (const [factor0, factor1] of handleFactorPairs) {
        const c1 = {
          x: p0.x + startU.x * baseHandle * factor0,
          y: p0.y + startU.y * baseHandle * factor0
        };
        const c2 = {
          x: p3.x + endU.x * baseHandle * factor1,
          y: p3.y + endU.y * baseHandle * factor1
        };
        const { samples, path } = routeSamples(p0, c1, c2, p3, wave);
        const deviation = Math.abs(angle - preferredAngle) * 1.4 + Math.abs(factor0 - 1) + Math.abs(factor1 - 1);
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
            path
          };
        }
      }
    }
  }
  return best;
}

// src/renderer.ts
var PERSON_RADIUS = 22;
var PERSON_ENDPOINT_RADIUS = 28;
var PERSON_SYMBOL_CLEARANCE = 12;
var KINSHIP_BASE_FONT_SIZE = 12;
var KINSHIP_DOUBLE_FONT_SIZE = KINSHIP_BASE_FONT_SIZE * 1.2;
var KINSHIP_COMPACT_FONT_SIZE = KINSHIP_BASE_FONT_SIZE * 1;
var KINSHIP_FIT_MARGIN = 6;
var HOUSEHOLD_LABEL_FONT_SIZE = 11;
var CONTENT_PADDING = 16;
var META_MARGIN_X = 16;
var META_BOTTOM_BASELINE = 14;
var META_CLEARANCE = 30;
function esc(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function roleLabel(role) {
  if (role === "care_main") return "\u4E3B";
  if (role === "care_sub") return "\u526F";
  return role;
}
function keyPersonMark(roles) {
  for (const role of roles) {
    const match = /^KP(\d+)?$/.exec(role);
    if (!match) continue;
    return match[1] ? `\u2605${match[1]}` : "\u2605";
  }
  return null;
}
function f(value) {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}
function intensityWidth(intensity) {
  if (intensity === "low") return 1.5;
  if (intensity === "high") return 2.6;
  return 2;
}
function arrowAttrs(markerId, direction) {
  let attrs = "";
  if (direction === "from_to" || direction === "both") {
    attrs += ` marker-end="url(#${markerId})"`;
  }
  if (direction === "to_from" || direction === "both") {
    attrs += ` marker-start="url(#${markerId})"`;
  }
  return attrs;
}
var ECOMAP_STYLES = {
  strong: { width: 3.2, dash: "" },
  normal: { width: 1.8, dash: "" },
  weak: { width: 1.5, dash: ' stroke-dasharray="6 4"' },
  stress: { width: 1.5, dash: "" },
  conflict: { width: 2, dash: ' stroke-dasharray="5 4"' },
  abuse: { width: 2, dash: "" }
};
function householdLabelRect(label, point) {
  const width = estimateTextWidth(label, HOUSEHOLD_LABEL_FONT_SIZE) + 8;
  const height = 14;
  return {
    minX: point.x - width / 2,
    maxX: point.x + width / 2,
    minY: point.y - height / 2,
    maxY: point.y + height / 2
  };
}
function householdLabel(id, label, point) {
  const rect = householdLabelRect(label, point);
  const width = rect.maxX - rect.minX;
  const height = rect.maxY - rect.minY;
  const baselineY = point.y + HOUSEHOLD_LABEL_FONT_SIZE * 0.38;
  return [
    `<g data-role="household-label" data-id="${esc(id)}">`,
    `<rect x="${f(rect.minX)}" y="${f(rect.minY)}" width="${f(width)}" height="${f(height)}" rx="2" fill="#ffffff" />`,
    `<text x="${f(point.x)}" y="${f(baselineY)}" text-anchor="middle" font-size="${HOUSEHOLD_LABEL_FONT_SIZE}" fill="#57606a" font-weight="600">${esc(label)}</text>`,
    `</g>`
  ].join("");
}
function ecomapNoteRect(note, point) {
  const width = Math.max(24, [...note].length * 11 + 10);
  const height = 16;
  return {
    minX: point.x - width / 2,
    maxX: point.x + width / 2,
    minY: point.y - height / 2,
    maxY: point.y + height / 2
  };
}
function ecomapNoteLabel(note, point) {
  const rect = ecomapNoteRect(note, point);
  const width = rect.maxX - rect.minX;
  const height = rect.maxY - rect.minY;
  return [
    `<g>`,
    `<rect x="${f(rect.minX)}" y="${f(rect.minY)}" width="${f(width)}" height="${f(height)}" rx="3" fill="#ffffff" fill-opacity="0.92" stroke="#d0d7de" stroke-width="0.6" />`,
    `<text x="${f(point.x)}" y="${f(point.y + 3.5)}" text-anchor="middle" font-size="10.5" fill="#57606a">${esc(note)}</text>`,
    `</g>`
  ].join("");
}
function showsPersonLabel(person) {
  return person.label.trim() !== "" && !(person.kinship && person.label === person.kinship);
}
function personSubInfo(person) {
  const subParts = [];
  if (person.deceased) {
    if (person.diedAge !== void 0) subParts.push(`\u4EAB\u5E74${person.diedAge}`);
  } else if (person.age !== void 0) {
    subParts.push(`${person.age}\u6B73`);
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
function estimateTextWidth(text, fontSize) {
  return [...text].length * fontSize;
}
function kinshipFits(text, fontSize) {
  const halfDiagonal = Math.hypot(
    estimateTextWidth(text, fontSize) / 2,
    fontSize / 2
  );
  return halfDiagonal <= PERSON_RADIUS - KINSHIP_FIT_MARGIN;
}
function kinshipFontSize(text) {
  return kinshipFits(text, KINSHIP_DOUBLE_FONT_SIZE) ? KINSHIP_DOUBLE_FONT_SIZE : KINSHIP_COMPACT_FONT_SIZE;
}
function centeredTextRect(text, x, baselineY, fontSize, padding = 5) {
  const width = estimateTextWidth(text, fontSize) + padding * 2;
  return {
    minX: x - width / 2,
    maxX: x + width / 2,
    minY: baselineY - fontSize - padding,
    maxY: baselineY + fontSize * 0.3 + padding
  };
}
function personSupplementaryAreas(person, pos, padding = 5) {
  const areas = [];
  const r = PERSON_RADIUS;
  const keyMark = keyPersonMark(person.roles);
  if (keyMark) {
    areas.push(
      centeredTextRect(keyMark, pos.x + r + 8, pos.y - r - 2, 14, padding)
    );
  }
  const showLabel = showsPersonLabel(person);
  if (showLabel) {
    areas.push(
      centeredTextRect(person.label, pos.x, pos.y + r + 18, 12, padding)
    );
  }
  const subInfo = personSubInfo(person);
  if (subInfo) {
    const baseY = pos.y + r + (showLabel ? 33 : 18);
    areas.push(centeredTextRect(subInfo, pos.x, baseY, 10.5, padding));
  }
  return areas;
}
function renderPerson(person, pos) {
  const parts = [];
  const r = PERSON_RADIUS;
  const isBlack = person.deceased && person.deathMark === "black";
  const fill = isBlack ? "#24292f" : "#ffffff";
  const stroke = "#24292f";
  if (person.sex === "M") {
    parts.push(
      `<rect x="${f(pos.x - r)}" y="${f(pos.y - r)}" width="${r * 2}" height="${r * 2}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
    );
    if (person.self) {
      parts.push(
        `<rect x="${f(pos.x - r - 4)}" y="${f(pos.y - r - 4)}" width="${(r + 4) * 2}" height="${(r + 4) * 2}" fill="none" stroke="${stroke}" stroke-width="1.5" />`
      );
    }
  } else if (person.sex === "F") {
    parts.push(
      `<circle cx="${f(pos.x)}" cy="${f(pos.y)}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
    );
    if (person.self) {
      parts.push(
        `<circle cx="${f(pos.x)}" cy="${f(pos.y)}" r="${r + 4}" fill="none" stroke="${stroke}" stroke-width="1.5" />`
      );
    }
  } else {
    parts.push(
      `<polygon points="${f(pos.x)},${f(pos.y - r)} ${f(pos.x + r)},${f(pos.y + r)} ${f(pos.x - r)},${f(pos.y + r)}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
    );
    if (person.self) {
      const outer = r + 5;
      parts.push(
        `<polygon points="${f(pos.x)},${f(pos.y - outer)} ${f(pos.x + outer)},${f(pos.y + outer)} ${f(pos.x - outer)},${f(pos.y + outer)}" fill="none" stroke="${stroke}" stroke-width="1.5" />`
      );
    }
  }
  if (person.deceased && person.deathMark === "cross") {
    parts.push(
      `<line x1="${f(pos.x - r + 4)}" y1="${f(pos.y - r + 4)}" x2="${f(pos.x + r - 4)}" y2="${f(pos.y + r - 4)}" stroke="#57606a" stroke-width="2" />`
    );
    parts.push(
      `<line x1="${f(pos.x + r - 4)}" y1="${f(pos.y - r + 4)}" x2="${f(pos.x - r + 4)}" y2="${f(pos.y + r - 4)}" stroke="#57606a" stroke-width="2" />`
    );
  }
  if (person.kinship && person.kinship.trim() !== "") {
    const size = kinshipFontSize(person.kinship);
    parts.push(
      `<text x="${f(pos.x)}" y="${f(pos.y + size * 0.38)}" text-anchor="middle" font-size="${size.toFixed(2)}" font-weight="600" fill="${isBlack ? "#ffffff" : "#1f2328"}">${esc(person.kinship)}</text>`
    );
  }
  const keyMark = keyPersonMark(person.roles);
  if (keyMark) {
    parts.push(
      `<text x="${f(pos.x + r + 8)}" y="${f(pos.y - r - 2)}" text-anchor="middle" font-size="14" font-weight="700" fill="#bf8700">${esc(keyMark)}</text>`
    );
  }
  const showLabel = showsPersonLabel(person);
  if (showLabel) {
    parts.push(
      `<text x="${f(pos.x)}" y="${f(pos.y + r + 18)}" text-anchor="middle" font-size="12" font-weight="600" fill="#1f2328">${esc(person.label)}</text>`
    );
  }
  const subInfo = personSubInfo(person);
  if (subInfo) {
    const baseY = pos.y + r + (showLabel ? 33 : 18);
    parts.push(
      `<text x="${f(pos.x)}" y="${f(baseY)}" text-anchor="middle" font-size="10.5" fill="#0969da">${esc(subInfo)}</text>`
    );
  }
  return parts;
}
function renderRelations(ast, layout) {
  const parts = [];
  const segments = [];
  const addSegment = (a, b) => {
    segments.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
  };
  for (const rel of ast.relations) {
    if (rel.type === "married" || rel.type === "divorced" || rel.type === "separated") {
      const a = layout.nodes[rel.from[0]];
      const b = layout.nodes[rel.to[0]];
      if (!a || !b) continue;
      const dash = rel.type === "separated" ? ' stroke-dasharray="5 4"' : "";
      parts.push(
        `<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="#24292f" stroke-width="2"${dash} />`
      );
      addSegment(a, b);
      if (rel.type === "divorced") {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        parts.push(
          `<line x1="${f(mx - 6)}" y1="${f(my + 8)}" x2="${f(mx + 2)}" y2="${f(my - 8)}" stroke="#24292f" stroke-width="2" />`
        );
        parts.push(
          `<line x1="${f(mx - 1)}" y1="${f(my + 8)}" x2="${f(mx + 7)}" y2="${f(my - 8)}" stroke="#24292f" stroke-width="2" />`
        );
      }
    } else if (rel.type === "parent") {
      const parents = rel.from.map((id) => layout.nodes[id]).filter((node) => Boolean(node));
      const children = rel.to.map((id) => layout.nodes[id]).filter((node) => Boolean(node));
      if (parents.length === 0 || children.length === 0) continue;
      const anchorX = parents.reduce((sum, p) => sum + p.x, 0) / parents.length;
      const anchorY = Math.max(...parents.map((p) => p.y));
      const midY = (anchorY + Math.min(...children.map((c) => c.y))) / 2;
      parts.push(
        `<line x1="${f(anchorX)}" y1="${f(anchorY)}" x2="${f(anchorX)}" y2="${f(midY)}" stroke="#24292f" stroke-width="1.8" />`
      );
      addSegment({ x: anchorX, y: anchorY }, { x: anchorX, y: midY });
      const minX = Math.min(anchorX, ...children.map((c) => c.x));
      const maxX = Math.max(anchorX, ...children.map((c) => c.x));
      if (maxX - minX > 0.5) {
        parts.push(
          `<line x1="${f(minX)}" y1="${f(midY)}" x2="${f(maxX)}" y2="${f(midY)}" stroke="#24292f" stroke-width="1.8" />`
        );
        addSegment({ x: minX, y: midY }, { x: maxX, y: midY });
      }
      for (const child of children) {
        parts.push(
          `<line x1="${f(child.x)}" y1="${f(midY)}" x2="${f(child.x)}" y2="${f(child.y - 24)}" stroke="#24292f" stroke-width="1.8" />`
        );
        addSegment({ x: child.x, y: midY }, { x: child.x, y: child.y - 24 });
      }
    }
  }
  return { parts, segments };
}
function renderEcomaps(ast, layout, relationSegments) {
  const lines = [];
  const labels = [];
  const points = [];
  const noteRects = [];
  const bounds = {
    minX: 8,
    maxX: Math.max(8, layout.width - 8),
    minY: 6,
    maxY: Math.max(6, layout.height - 38)
  };
  const existingRoutes = [];
  const allNodes = Object.entries(layout.nodes);
  const supplementaryAreas = Object.values(ast.persons).flatMap((person) => {
    const pos = layout.nodes[person.id];
    return pos ? personSupplementaryAreas(person, pos) : [];
  });
  const diagramCenter = {
    x: layout.width / 2,
    y: Math.max(1, layout.height) / 2
  };
  ast.ecomaps.forEach((ec) => {
    const a = layout.nodes[ec.from];
    const b = layout.nodes[ec.to];
    if (!a || !b) return;
    const others = allNodes.filter(([id]) => id !== ec.from && id !== ec.to).map(([id, node]) => ({
      id,
      center: { x: node.x, y: node.y }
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
      wave: ec.line === "stress"
    });
    if (!route) return;
    existingRoutes.push(route.samples);
    points.push(...route.samples);
    const isRed = ec.line === "conflict" || ec.line === "abuse";
    const style = ECOMAP_STYLES[ec.line];
    const stroke = isRed ? "#cf222e" : "#57606a";
    const width = isRed ? intensityWidth(ec.intensity) : style.width;
    const dash = ec.line === "conflict" ? ' stroke-dasharray="5 4"' : ec.line === "weak" ? style.dash : "";
    const marker = isRed ? "cg-arrow-red" : "cg-arrow-dark";
    lines.push(
      `<path data-role="ecomap" data-line="${ec.line}" d="${route.path}" fill="none" stroke="${stroke}" stroke-width="${f(width)}"${dash} stroke-linecap="round" stroke-linejoin="round"${arrowAttrs(marker, ec.direction)} />`
    );
    if (ec.note) {
      const noteT = ec.direction === "to_from" ? 2 / 3 : 1 / 3;
      const notePoint = cubicPoint(
        route.p0,
        route.c1,
        route.c2,
        route.p3,
        noteT
      );
      labels.push(ecomapNoteLabel(ec.note, notePoint));
      noteRects.push(ecomapNoteRect(ec.note, notePoint));
    }
  });
  return { lines, labels, points, noteRects };
}
function emptyBounds() {
  return {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity
  };
}
function expandPoint(bounds, x, y, pad = 0) {
  if (x - pad < bounds.minX) bounds.minX = x - pad;
  if (x + pad > bounds.maxX) bounds.maxX = x + pad;
  if (y - pad < bounds.minY) bounds.minY = y - pad;
  if (y + pad > bounds.maxY) bounds.maxY = y + pad;
}
function expandRect(bounds, rect) {
  if (rect.minX < bounds.minX) bounds.minX = rect.minX;
  if (rect.maxX > bounds.maxX) bounds.maxX = rect.maxX;
  if (rect.minY < bounds.minY) bounds.minY = rect.minY;
  if (rect.maxY > bounds.maxY) bounds.maxY = rect.maxY;
}
function expandCubicPath(bounds, d, pad = 0) {
  const tokens = d.match(/[MCZ]|-?\d+(?:\.\d+)?/g);
  if (!tokens) return;
  let i = 0;
  let cur = null;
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
function renderCaregramSVG(ast) {
  const showMeta = ast.showMeta;
  const layout = computeLayout(ast);
  const body = [];
  const contentBounds = emptyBounds();
  const householdBounds = {
    minX: 50,
    minY: 50,
    maxX: Math.max(50, layout.width - 50),
    maxY: Math.max(50, layout.height - 40)
  };
  for (const box of layout.households) {
    const memberIds = new Set(box.household.members);
    const members = box.household.members.map((id) => layout.nodes[id]).filter((node) => Boolean(node)).map((node) => ({ x: node.x, y: node.y }));
    if (members.length === 0) continue;
    const memberAreas = box.household.members.flatMap((id) => {
      const person = ast.persons[id];
      const pos = layout.nodes[id];
      if (!person || !pos) return [];
      const center = { x: pos.x, y: pos.y };
      return personSupplementaryAreas(person, pos, 0).map((rect) => ({
        center,
        rect
      }));
    });
    const others = Object.entries(layout.nodes).filter(([id]) => !memberIds.has(id)).map(([, node]) => ({ x: node.x, y: node.y }));
    const outline = buildHouseholdOutline(
      members,
      others,
      householdBounds,
      memberAreas
    );
    if (!outline.path) continue;
    expandCubicPath(contentBounds, outline.path, 1.5);
    const dash = box.household.style === "solid" ? "" : ' stroke-dasharray="6 4"';
    body.push(
      `<path data-role="household" data-id="${esc(box.household.id)}" d="${outline.path}" fill="${esc(box.household.fill)}" fill-rule="evenodd" stroke="#57606a" stroke-width="1.5"${dash} />`
    );
    if (box.household.label) {
      expandRect(
        contentBounds,
        householdLabelRect(box.household.label, outline.labelPoint)
      );
      body.push(
        householdLabel(
          box.household.id,
          box.household.label,
          outline.labelPoint
        )
      );
    }
  }
  const relations = renderRelations(ast, layout);
  body.push(...relations.parts);
  for (const seg of relations.segments) {
    expandPoint(contentBounds, seg.a.x, seg.a.y, 2);
    expandPoint(contentBounds, seg.b.x, seg.b.y, 2);
  }
  const ecomaps = renderEcomaps(ast, layout, relations.segments);
  body.push(...ecomaps.lines);
  for (const pt of ecomaps.points) {
    expandPoint(contentBounds, pt.x, pt.y, 4);
  }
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
          0
        )
      );
    }
    const showLabel = showsPersonLabel(person);
    if (showLabel) {
      expandRect(
        contentBounds,
        centeredTextRect(person.label, pos.x, pos.y + PERSON_RADIUS + 18, 12, 0)
      );
    }
    const subInfo = personSubInfo(person);
    if (subInfo) {
      const baseY = pos.y + PERSON_RADIUS + (showLabel ? 33 : 18);
      expandRect(contentBounds, centeredTextRect(subInfo, pos.x, baseY, 10.5, 0));
    }
  }
  body.push(...ecomaps.labels);
  for (const rect of ecomaps.noteRects) {
    expandRect(contentBounds, rect);
  }
  const metaParts = [];
  if (showMeta) {
    if (ast.meta.case_id) metaParts.push(`ID: ${ast.meta.case_id}`);
    if (ast.meta.as_of) metaParts.push(`\u4F5C\u6210\u65E5: ${ast.meta.as_of}`);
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
        metaText ? metaWidth + META_MARGIN_X * 2 : 0
      )
    );
    viewBoxX = (contentBounds.minX + contentBounds.maxX) / 2 - side / 2;
    viewBoxY = (contentBounds.minY + contentBounds.maxY) / 2 - side / 2;
  }
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="${f(viewBoxX)} ${f(viewBoxY)} ${side} ${side}" font-family="-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif">`
  );
  parts.push(
    `<defs>`,
    `<marker id="cg-arrow-dark" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#24292f" /></marker>`,
    `<marker id="cg-arrow-red" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#cf222e" /></marker>`,
    `</defs>`
  );
  parts.push(
    `<rect x="${f(viewBoxX)}" y="${f(viewBoxY)}" width="${side}" height="${side}" fill="#ffffff" />`
  );
  parts.push(...body);
  if (metaText) {
    parts.push(
      `<text x="${f(viewBoxX + META_MARGIN_X)}" y="${f(viewBoxY + side - META_BOTTOM_BASELINE)}" font-size="12" fill="#57606a">${esc(metaText)}</text>`
    );
  }
  parts.push(`</svg>`);
  return parts.join("\n");
}

// src/share.ts
var SHARE_FORMATS = ["dsl", "svg", "png"];
var DEFAULT_SHARE_FORMAT = "svg";
var DEFAULT_PNG_SCALE = 2;
var MIN_PNG_SCALE = 1;
var MAX_PNG_SCALE = 4;
function isShareFormat(value) {
  return SHARE_FORMATS.includes(value);
}
function parseShareFormat(value) {
  if (value === null || value === void 0) return DEFAULT_SHARE_FORMAT;
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return DEFAULT_SHARE_FORMAT;
  return isShareFormat(normalized) ? normalized : null;
}
function parseShareScale(value) {
  if (value === null || value === void 0) return DEFAULT_PNG_SCALE;
  const normalized = value.trim();
  if (normalized === "") return DEFAULT_PNG_SCALE;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < MIN_PNG_SCALE || parsed > MAX_PNG_SCALE) {
    return null;
  }
  return parsed;
}
function parseBooleanParam(value) {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

// api-src/share.ts
var MAX_ENCODED_LENGTH = 64 * 1024;
var MAX_DSL_BYTES = 512 * 1024;
var BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
var BUNDLED_FONT_REL_PATHS = [
  "400Regular/NotoSansJP_400Regular.ttf",
  "600SemiBold/NotoSansJP_600SemiBold.ttf",
  "700Bold/NotoSansJP_700Bold.ttf"
];
var COMMON_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};
var ShareApiError = class extends Error {
  status;
  details;
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
};
var cachedFontFiles = null;
function resolveFontFiles() {
  if (cachedFontFiles) return cachedFontFiles;
  const envPath = process.env.CAREGRAM_FONT_PATH;
  if (envPath) {
    const customFiles = envPath.split(",").map((entry) => entry.trim()).filter((entry) => entry.length > 0 && existsSync(entry));
    if (customFiles.length > 0) {
      cachedFontFiles = customFiles;
      return customFiles;
    }
  }
  let fontPackageDir;
  try {
    const require2 = createRequire(import.meta.url);
    fontPackageDir = dirname(require2.resolve("@expo-google-fonts/noto-sans-jp/package.json"));
  } catch {
    fontPackageDir = join(process.cwd(), "node_modules/@expo-google-fonts/noto-sans-jp");
  }
  cachedFontFiles = BUNDLED_FONT_REL_PATHS.map((relPath) => join(fontPackageDir, relPath)).filter(
    (fullPath) => existsSync(fullPath)
  );
  return cachedFontFiles;
}
function jsonError(status, message, details) {
  const payload = details ? { error: message, details } : { error: message };
  return {
    status,
    headers: {
      ...COMMON_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(payload)
  };
}
function decodeCaregramPayload(encoded) {
  const raw = encoded.replace(/^#/, "");
  if (raw.length > MAX_ENCODED_LENGTH) {
    throw new ShareApiError(413, `\u30C7\u30FC\u30BF\u304C\u5927\u304D\u3059\u304E\u307E\u3059 (\u4E0A\u9650 ${MAX_ENCODED_LENGTH} \u6587\u5B57)`);
  }
  if (!raw.startsWith("v1:")) {
    throw new ShareApiError(400, "\u672A\u5BFE\u5FDC\u306E\u30C7\u30FC\u30BF\u30D0\u30FC\u30B8\u30E7\u30F3\u3067\u3059 (v1: \u306E\u307F\u5BFE\u5FDC)");
  }
  const b64 = raw.slice(3);
  if (!BASE64URL_PATTERN.test(b64)) {
    throw new ShareApiError(400, "\u5171\u6709\u30C7\u30FC\u30BF\u306E Base64URL \u5F62\u5F0F\u304C\u4E0D\u6B63\u3067\u3059");
  }
  const compressed = Buffer.from(b64, "base64url");
  try {
    const decompressed = inflateRawSync(compressed, { maxOutputLength: MAX_DSL_BYTES });
    return decompressed.toString("utf8");
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ERR_BUFFER_TOO_LARGE") {
      throw new ShareApiError(413, `\u5C55\u958B\u5F8C\u306EDSL\u304C\u5927\u304D\u3059\u304E\u307E\u3059 (\u4E0A\u9650 ${MAX_DSL_BYTES} \u30D0\u30A4\u30C8)`);
    }
    throw new ShareApiError(400, "\u5171\u6709\u30C7\u30FC\u30BF\u3092\u5C55\u958B\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F");
  }
}
function renderSvgToPng(svg, scale = DEFAULT_PNG_SCALE) {
  const fontFiles = resolveFontFiles();
  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: scale },
    background: "#ffffff",
    font: {
      fontFiles,
      loadSystemFonts: true,
      defaultFontFamily: "Noto Sans JP",
      sansSerifFamily: "Noto Sans JP"
    }
  });
  return resvg.render().asPng();
}
function handleShareRequest(url, method = "GET") {
  const upperMethod = method.toUpperCase();
  if (upperMethod === "OPTIONS") {
    return {
      status: 204,
      headers: {
        ...COMMON_HEADERS,
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      },
      body: ""
    };
  }
  if (upperMethod !== "GET" && upperMethod !== "HEAD") {
    return {
      status: 405,
      headers: {
        ...COMMON_HEADERS,
        Allow: "GET, HEAD, OPTIONS",
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      },
      body: JSON.stringify({ error: "GET / HEAD / OPTIONS \u306E\u307F\u5BFE\u5FDC\u3057\u3066\u3044\u307E\u3059" })
    };
  }
  try {
    const format = parseShareFormat(url.searchParams.get("format"));
    if (!format) {
      throw new ShareApiError(400, "\u672A\u5BFE\u5FDC\u306E format \u3067\u3059 (dsl, svg, png \u306E\u3044\u305A\u308C\u304B\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044)");
    }
    const scale = parseShareScale(url.searchParams.get("scale"));
    if (scale === null) {
      throw new ShareApiError(400, "scale \u306F 1\u301C4 \u306E\u6570\u5024\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
    }
    const download = parseBooleanParam(url.searchParams.get("download"));
    const encoded = url.searchParams.get("d");
    if (!encoded) {
      throw new ShareApiError(400, "\u30AF\u30A8\u30EA\u30D1\u30E9\u30E1\u30FC\u30BF d (v1:...) \u304C\u5FC5\u8981\u3067\u3059");
    }
    const dsl = decodeCaregramPayload(encoded);
    const cacheHeaders = {
      ...COMMON_HEADERS,
      "Cache-Control": "private, max-age=3600"
    };
    if (format === "dsl") {
      const headers2 = {
        ...cacheHeaders,
        "Content-Type": "text/plain; charset=utf-8"
      };
      if (download) {
        headers2["Content-Disposition"] = 'attachment; filename="caregram.yaml"';
      }
      return { status: 200, headers: headers2, body: dsl };
    }
    let svg;
    try {
      const { ast } = parseCaregram(dsl);
      svg = renderCaregramSVG(ast);
    } catch (err) {
      if (err instanceof CaregramParseError) {
        throw new ShareApiError(400, "DSL\u306E\u89E3\u6790\u306B\u5931\u6557\u3057\u307E\u3057\u305F", err.errors);
      }
      throw new ShareApiError(
        400,
        `\u63CF\u753B\u306B\u5931\u6557\u3057\u307E\u3057\u305F: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (format === "svg") {
      const headers2 = {
        ...cacheHeaders,
        "Content-Type": "image/svg+xml; charset=utf-8"
      };
      if (download) {
        headers2["Content-Disposition"] = 'attachment; filename="caregram.svg"';
      }
      return { status: 200, headers: headers2, body: svg };
    }
    const png = renderSvgToPng(svg, scale);
    const headers = {
      ...cacheHeaders,
      "Content-Type": "image/png"
    };
    if (download) {
      headers["Content-Disposition"] = 'attachment; filename="caregram.png"';
    }
    return { status: 200, headers, body: png };
  } catch (err) {
    if (err instanceof ShareApiError) {
      return jsonError(err.status, err.message, err.details);
    }
    return jsonError(500, "\u5171\u6709\u30C7\u30FC\u30BF\u306E\u751F\u6210\u4E2D\u306B\u4E88\u671F\u3057\u306A\u3044\u30A8\u30E9\u30FC\u304C\u767A\u751F\u3057\u307E\u3057\u305F");
  }
}
function handler(req, res) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const method = req.method ?? "GET";
  const result = handleShareRequest(url, method);
  const bodyBuffer = Buffer.isBuffer(result.body) ? result.body : Buffer.from(result.body, "utf8");
  res.statusCode = result.status;
  for (const [key, value] of Object.entries(result.headers)) {
    res.setHeader(key, value);
  }
  if (result.status !== 204) {
    res.setHeader("Content-Length", String(bodyBuffer.byteLength));
  }
  if (method.toUpperCase() === "HEAD" || result.status === 204) {
    res.end();
    return;
  }
  res.end(bodyBuffer);
}
export {
  decodeCaregramPayload,
  handler as default,
  handleShareRequest,
  renderSvgToPng
};
