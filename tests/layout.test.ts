import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout, GRID_CELL_SIZES } from "../src/layout";
import { CaregramParseError, parseCaregram } from "../src/parser";
import { renderCaregramSVG } from "../src/renderer";

const CELL = GRID_CELL_SIZES.narrow;

function layoutOf(input: string) {
  return computeLayout(parseCaregram(input).ast);
}

test("配偶者クラスタは from を左、to を右にし、関係型の順に近づける", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  d1: {}
  s1: {}
  m2: {}
  m1: {}
relations:
  - { type: divorced, from: [p1], to: [d1] }
  - { type: separated, from: [p1], to: [s1] }
  - { type: married, from: [p1], to: [m2] }
  - { type: married, from: [m1], to: [p1] }
`);
  const xs = ["m1", "p1", "m2", "s1", "d1"].map((id) => layout.nodes[id].x);
  for (let i = 1; i < xs.length; i += 1) {
    assert.equal(xs[i] - xs[i - 1], CELL);
  }
});

test("同じ to に複数の配偶者がいるときも関係型の順に to へ近づける", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  m1: {}
  s1: {}
  d1: {}
relations:
  - { type: married, from: [m1], to: [p1] }
  - { type: separated, from: [s1], to: [p1] }
  - { type: divorced, from: [d1], to: [p1] }
`);
  const xs = ["d1", "s1", "m1", "p1"].map((id) => layout.nodes[id].x);
  for (let i = 1; i < xs.length; i += 1) {
    assert.equal(xs[i] - xs[i - 1], CELL);
  }
});

test("兄弟クラスタは parent の to 配列順に横並びになる", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c2: {}
  c1: {}
  c3: {}
  s3: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c3, c1, c2] }
  - { type: married, from: [c3], to: [s3] }
`);
  const xs = ["c3", "s3", "c1", "c2"].map((id) => layout.nodes[id].x);
  const y = layout.nodes.c3.y;
  for (const id of ["s3", "c1", "c2"]) {
    assert.equal(layout.nodes[id].y, y);
  }
  for (let i = 1; i < xs.length; i += 1) {
    assert.equal(xs[i] - xs[i - 1], CELL);
  }
});

const childMidpointCases = [
  {
    label: "子1人の左に配偶者がある場合",
    order: ["s1", "c1"],
    children: ["c1"],
    input: `
persons:
  p1: {}
  p2: {}
  c1: {}
  s1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
  - { type: married, from: [s1], to: [c1] }
`,
  },
  {
    label: "最初の子の左に配偶者がある場合",
    order: ["s1", "c1", "c2"],
    children: ["c1", "c2"],
    input: `
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
  s1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
  - { type: married, from: [s1], to: [c1] }
`,
  },
  {
    label: "子の間に配偶者がある場合",
    order: ["c1", "s1", "c2"],
    children: ["c1", "c2"],
    input: `
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
  s1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
  - { type: married, from: [c1], to: [s1] }
`,
  },
  {
    label: "最後の子の右に配偶者がある場合",
    order: ["c1", "c2", "s1"],
    children: ["c1", "c2"],
    input: `
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
  s1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
  - { type: married, from: [c2], to: [s1] }
`,
  },
  {
    label: "3人の子の間に配偶者がある場合",
    order: ["c1", "s3", "c2", "c3"],
    children: ["c1", "c3"],
    input: `
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
  c3: {}
  s3: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2, c3] }
  - { type: married, from: [c1], to: [s3] }
`,
  },
];

for (const { label, order, children, input } of childMidpointCases) {
  test(`兄弟クラスタの中央揃えは${label}も最初の子と最後の子で揃う`, () => {
    const layout = layoutOf(input);
    const xs = order.map((id) => layout.nodes[id].x);
    for (let i = 1; i < xs.length; i += 1) {
      assert.equal(xs[i] - xs[i - 1], CELL);
    }
    const firstChild = layout.nodes[children[0]];
    const lastChild = layout.nodes[children[children.length - 1]];
    assert.equal(
      (firstChild.x + lastChild.x) / 2,
      (layout.nodes.p1.x + layout.nodes.p2.x) / 2,
    );
  });
}

test("両親と子1人は0.5マスずらして親ペアの中央に揃う", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
`);
  const p1 = layout.nodes.p1;
  const p2 = layout.nodes.p2;
  const c1 = layout.nodes.c1;
  assert.equal(layout.width, layout.height);
  assert.equal((p1.x + p2.x) / 2, layout.width / 2);
  assert.equal((p1.y + c1.y) / 2, layout.height / 2);
  assert.equal(c1.y - p1.y, CELL);
  assert.equal(p2.x - p1.x, CELL);
  // 子は親ペアの中央（0.5マス単位の位置）に置かれる
  assert.equal(c1.x, (p1.x + p2.x) / 2);
  assert.equal(c1.x - p1.x, CELL / 2);
});

test("両親と子2人（偶数）は整数マスのまま中央に揃う", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
`);
  const { p1, p2, c1, c2 } = layout.nodes;
  assert.equal(c1.x, p1.x);
  assert.equal(c2.x, p2.x);
  assert.equal((c1.x + c2.x) / 2, (p1.x + p2.x) / 2);
  assert.equal(c2.x - c1.x, CELL);
  assert.equal(c2.y - c1.y, 0);
});

test("両親と子3人（奇数）は0.5マスずらして親ペアの中央に揃う", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
  c3: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2, c3] }
`);
  const { p1, p2, c1, c2, c3 } = layout.nodes;
  assert.equal(c2.x - c1.x, CELL);
  assert.equal(c3.x - c2.x, CELL);
  assert.equal((c1.x + c2.x + c3.x) / 3, (p1.x + p2.x) / 2);
  assert.equal(c1.x - p1.x, -CELL / 2);
});

test("親が1人の場合は中央が整数なので偶奇が逆になる", () => {
  const single = layoutOf(`
persons:
  p: {}
  c1: {}
relations:
  - { type: parent, from: [p], to: [c1] }
`);
  assert.equal(single.nodes.c1.x, single.nodes.p.x);

  const even = layoutOf(`
persons:
  p: {}
  c1: {}
  c2: {}
relations:
  - { type: parent, from: [p], to: [c1, c2] }
`);
  assert.equal(
    (even.nodes.c1.x + even.nodes.c2.x) / 2,
    even.nodes.p.x,
  );
  assert.equal(even.nodes.c1.x - even.nodes.p.x, -CELL / 2);
  assert.equal(even.nodes.c2.x - even.nodes.p.x, CELL / 2);
});

test("同じ世代に複数家族があっても兄弟クラスタごとに0.5マス単位で中央揃えする", () => {
  const layout = layoutOf(`
persons:
  a1: {}
  a2: {}
  a3: {}
  b1: {}
  b2: {}
  b3: {}
  b4: {}
relations:
  - { type: married, from: [a1], to: [a2] }
  - { type: parent, from: [a1, a2], to: [a3] }
  - { type: married, from: [b1], to: [b2] }
  - { type: parent, from: [b1, b2], to: [b3, b4] }
`);
  const { a1, a2, a3, b1, b2, b3, b4 } = layout.nodes;
  assert.equal(a3.x, (a1.x + a2.x) / 2);
  assert.equal((b3.x + b4.x) / 2, (b1.x + b2.x) / 2);
  assert.equal(a3.y, a1.y + CELL);
  assert.equal(b3.y, b1.y + CELL);
  // 同一行の人物は 1 マス以上離れている
  const top = [a1.x, a2.x, b1.x, b2.x].sort((x, y) => x - y);
  const children = [a3.x, b3.x, b4.x].sort((x, y) => x - y);
  for (let i = 1; i < top.length; i += 1) {
    assert.ok(top[i] - top[i - 1] >= CELL - 1e-6);
  }
  for (let i = 1; i < children.length; i += 1) {
    assert.ok(children[i] - children[i - 1] >= CELL - 1e-6);
  }
});

test("layout は上下左右の direction と steps で移動できる", () => {
  const up = layoutOf(`
persons:
  a: {}
  b: {}
layout:
  - { person: b, relative_to: a, direction: up, steps: 2 }
`);
  assert.equal(up.nodes.b.x, up.nodes.a.x);
  assert.equal(up.nodes.b.y - up.nodes.a.y, -2 * CELL);

  const left = layoutOf(`
persons:
  a: {}
  b: {}
layout:
  - { person: b, relative_to: a, direction: left, steps: 2 }
`);
  assert.equal(left.nodes.b.y, left.nodes.a.y);
  assert.equal(left.nodes.b.x - left.nodes.a.x, -2 * CELL);
});

test("layout の direction / steps は0.5マス目標のグループでも維持される", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
layout:
  - { person: c2, relative_to: c1, direction: right, steps: 2 }
  - { person: c2, relative_to: c1, direction: down }
`);
  const c1 = layout.nodes.c1;
  const c2 = layout.nodes.c2;
  assert.equal(c2.x - c1.x, 2 * CELL);
  assert.equal(c2.y - c1.y, CELL);
});

test("マスは正方形で、図は正方形かつ中心に配置される", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c] }
`);
  const p1 = layout.nodes.p1;
  const p2 = layout.nodes.p2;
  const c = layout.nodes.c;
  assert.equal(layout.width, layout.height);
  assert.equal(p1.x, layout.width - p2.x);
  assert.equal(p1.y, layout.height - c.y);
  assert.equal(p1.x, p1.y);
  // 横方向・縦方向とも同じマス寸法
  assert.equal(p2.x - p1.x, CELL);
  assert.equal(c.y - p1.y, CELL);

  // 横長レイアウトでも図全体は正方形になり、縦横とも中心に配置される
  const wide = layoutOf(`
persons:
  a: {}
  b: {}
  c: {}
  d: {}
  e: {}
relations:
  - { type: married, from: [a], to: [b] }
layout:
  - { person: c, relative_to: b, direction: right }
  - { person: d, relative_to: c, direction: right }
  - { person: e, relative_to: d, direction: right }
`);
  assert.equal(wide.width, wide.height);
  const xs = Object.values(wide.nodes).map((n) => n.x);
  const ys = Object.values(wide.nodes).map((n) => n.y);
  assert.equal((Math.min(...xs) + Math.max(...xs)) / 2, wide.width / 2);
  assert.equal((Math.min(...ys) + Math.max(...ys)) / 2, wide.height / 2);

  // 空の図でも正方形
  const empty = layoutOf(`persons: {}`);
  assert.equal(empty.width, empty.height);
});

test("meta.grid でグリッドの 1 マスサイズを選択できる", () => {
  const defaultAst = parseCaregram(`
persons:
  p1: {}
  p2: {}
  c1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
`).ast;
  assert.equal(defaultAst.gridSize, "narrow");
  const defaultLayout = computeLayout(defaultAst);
  assert.equal(defaultLayout.nodes.p2.x - defaultLayout.nodes.p1.x, 120);
  assert.equal(defaultLayout.nodes.c1.y - defaultLayout.nodes.p1.y, 120);

  for (const [value, size] of [
    ["narrow", 120],
    ["wide", 180],
  ] as const) {
    const ast = parseCaregram(`
meta:
  grid: ${value}
persons:
  p1: {}
  p2: {}
  c1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
`).ast;
    assert.equal(ast.gridSize, value);
    assert.equal(ast.meta.grid, value);
    const layout = computeLayout(ast);
    assert.equal(layout.nodes.p2.x - layout.nodes.p1.x, size);
    assert.equal(layout.nodes.c1.y - layout.nodes.p1.y, size);
    assert.equal(layout.width, layout.height);
  }

  for (const invalid of ["standard", "huge", "120", '""']) {
    const errors = getErrors(`
meta:
  grid: ${invalid}
persons:
  p1: {}
`);
    assert.ok(
      errors.some((e) => e.startsWith("meta.grid:")),
      `meta.grid: ${invalid} でエラーが発生していません`,
    );
  }
});

test("子1人が親の中央からずれた場合も親子線の水平区間が描画される", () => {
  const input = `
persons:
  p1: {}
  p2: {}
  c1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
layout:
  - { person: c1, relative_to: p1, direction: right }
  - { person: c1, relative_to: p1, direction: down }
`;
  const ast = parseCaregram(input).ast;
  const layout = computeLayout(ast);
  const p1 = layout.nodes.p1;
  const p2 = layout.nodes.p2;
  const c1 = layout.nodes.c1;
  const anchorX = (p1.x + p2.x) / 2;
  assert.notEqual(c1.x, anchorX);
  const midY = (p1.y + c1.y) / 2;
  const svg = renderCaregramSVG(ast);
  const minX = Math.min(anchorX, c1.x);
  const maxX = Math.max(anchorX, c1.x);
  assert.ok(
    svg.includes(
      `<line x1="${minX}" y1="${midY}" x2="${maxX}" y2="${midY}"`,
    ),
    "親から子への水平接続線がありません",
  );
});

function getErrors(input: string): string[] {
  try {
    parseCaregram(input);
  } catch (error) {
    if (error instanceof CaregramParseError) return error.errors;
    throw error;
  }
  assert.fail("エラーが発生しませんでした");
}

test("layout を指定しても配偶者と兄弟の横並びは保たれる", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
layout:
  - { person: c1, relative_to: p1, direction: right, steps: 2 }
  - { person: c1, relative_to: p1, direction: down }
`);
  const { p1, p2, c1, c2 } = layout.nodes;
  // 配偶者クラスタは隣り合ったまま動かない
  assert.equal(p2.x - p1.x, CELL);
  assert.equal(p2.y, p1.y);
  // 兄弟クラスタは横並びを保ったまま layout の位置へ移動する
  assert.equal(c1.x - p1.x, 2 * CELL);
  assert.equal(c1.y - p1.y, CELL);
  assert.equal(c2.x - c1.x, CELL);
  assert.equal(c2.y, c1.y);
});

test("いとこ同士は layout で別の行へ移動できる", () => {
  const layout = layoutOf(`
persons:
  p1: {}
  p2: {}
  c1: {}
  p3: {}
  p4: {}
  d1: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1] }
  - { type: married, from: [p3], to: [p4] }
  - { type: parent, from: [p3, p4], to: [d1] }
layout:
  - { person: d1, relative_to: c1, direction: down }
`);
  const { p1, p2, c1, p3, p4, d1 } = layout.nodes;
  assert.equal(p2.x - p1.x, CELL);
  assert.equal(p4.x - p3.x, CELL);
  assert.equal(c1.y - p1.y, CELL);
  // いとこは横並びを保つ必要がなく、子の行よりさらに下へ移動できる
  assert.equal(d1.y - c1.y, CELL);
  assert.ok(p1.y < c1.y && p1.y < d1.y);
  assert.ok(p3.y < d1.y);
});

test("配偶者・兄弟・親子の絶対条件と矛盾する layout はパス付きエラーになる", () => {
  const base = `
persons:
  p1: {}
  p2: {}
  c1: {}
  c2: {}
relations:
  - { type: married, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
`;
  const spouse = getErrors(
    `${base}layout:\n  - { person: p1, relative_to: p2, direction: right, steps: 2 }\n`,
  );
  assert.ok(
    spouse.includes("layout[0]: 配偶者の隣並びと矛盾しています"),
    spouse.join("\n"),
  );

  const sibling = getErrors(
    `${base}layout:\n  - { person: c1, relative_to: c2, direction: down }\n`,
  );
  assert.ok(
    sibling.includes("layout[0]: 兄弟の横並びと矛盾しています"),
    sibling.join("\n"),
  );

  const parent = getErrors(
    `${base}layout:\n  - { person: c1, relative_to: p1, direction: up }\n`,
  );
  assert.ok(
    parent.includes("layout[0]: 親子の上下関係が逆転します"),
    parent.join("\n"),
  );

  const chained = getErrors(`
persons:
  p: {}
  c: {}
  x: {}
relations:
  - { type: parent, from: [p], to: [c] }
layout:
  - { person: c, relative_to: x, direction: down }
  - { person: p, relative_to: x, direction: down }
`);
  assert.ok(
    chained.includes("layout[1]: 親子の上下関係が逆転します"),
    chained.join("\n"),
  );

  // 斜め移動を左右と上下の 2 件に分けた場合、矛盾した指定の行を報告する
  const diagonal = getErrors(`${base}layout:
  - { person: p1, relative_to: p2, direction: left }
  - { person: p1, relative_to: p2, direction: down }
`);
  assert.ok(
    diagonal.includes("layout[1]: 配偶者の隣並びと矛盾しています"),
    diagonal.join("\n"),
  );
});

test("関係のない layout 同士が循環して矛盾するときは layout エラーになる", () => {
  const errors = getErrors(`
persons:
  a: {}
  b: {}
layout:
  - { person: a, relative_to: b, direction: right }
  - { person: b, relative_to: a, direction: right }
`);
  assert.ok(
    errors.includes("layout: 相対指定の循環に矛盾があります"),
    errors.join("\n"),
  );
});

test("重なり回避でも親子の上下関係は逆転しない", () => {
  const layout = layoutOf(`
persons:
  p: {}
  c: {}
  x: {}
relations:
  - { type: parent, from: [p], to: [c] }
layout:
  - { person: p, relative_to: x, direction: down, steps: 5 }
`);
  const p = layout.nodes.p;
  const c = layout.nodes.c;
  const x = layout.nodes.x;
  // layout で親が子より下へ指定されても、子をさらに下へ退避させて逆転を防ぐ
  assert.ok(p.y < c.y, `親 ${p.y} が子 ${c.y} より下にあります`);
  assert.ok(x.y <= p.y);
});
