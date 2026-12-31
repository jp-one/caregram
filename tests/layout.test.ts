import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout } from "../src/layout";
import { parseCaregram } from "../src/parser";
import { renderCaregramSVG } from "../src/renderer";

const CELL = 170;
const MARGIN = 95;

function layoutOf(input: string) {
  return computeLayout(parseCaregram(input).ast);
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
  assert.equal(p1.y, MARGIN);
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

test("同じ世代に複数家族があっても子ブロックごとに0.5マス単位で中央揃えする", () => {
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

test("layout の整数 dx / dy は0.5マス目標のグループでも維持される", () => {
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
  - { person: c2, relative_to: c1, dx: 2, dy: 1 }
`);
  const c1 = layout.nodes.c1;
  const c2 = layout.nodes.c2;
  assert.equal(c2.x - c1.x, 2 * CELL);
  assert.equal(c2.y - c1.y, CELL);
});

test("マスは正方形で、余白は縦横とも同じ", () => {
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
  assert.equal(p1.x, MARGIN);
  assert.equal(p1.y, MARGIN);
  // 横方向・縦方向とも同じマス寸法
  assert.equal(p2.x - p1.x, CELL);
  assert.equal(c.y - p1.y, CELL);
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
  - { person: c1, relative_to: p1, dx: 1, dy: 1 }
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
