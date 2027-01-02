import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCaregram, encodeCaregram } from "../src/encode";
import { buildHouseholdOutline, type Point } from "../src/geometry";
import { computeLayout, type LayoutResult } from "../src/layout";
import { CaregramParseError, parseCaregram } from "../src/parser";
import { renderCaregramSVG } from "../src/renderer";
import { SAMPLE_DSL } from "../src/sample";

function getErrors(input: string): string[] {
  try {
    parseCaregram(input);
  } catch (error) {
    if (error instanceof CaregramParseError) return error.errors;
    throw error;
  }
  assert.fail("エラーが発生しませんでした");
}

interface SvgCurve {
  line: string;
  d: string;
}

function extractEcomapCurves(svg: string): SvgCurve[] {
  const result: SvgCurve[] = [];
  for (const match of svg.matchAll(/<path\b[^>]*data-role="ecomap"[^>]*\/>/g)) {
    const tag = match[0];
    const line = /data-line="([^"]+)"/.exec(tag)?.[1] ?? "";
    const d = /d="([^"]+)"/.exec(tag)?.[1] ?? "";
    result.push({ line, d });
  }
  return result;
}

function parseCubicEndpoints(d: string): {
  p0: Point;
  c1: Point;
  c2: Point;
  p3: Point;
} {
  const tokens = d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  let index = 0;
  let p0: Point = { x: 0, y: 0 };
  let c1: Point | undefined;
  let c2: Point = { x: 0, y: 0 };
  let p3: Point = { x: 0, y: 0 };
  while (index < tokens.length) {
    const command = tokens[index++];
    if (command === "M") {
      p0 = { x: Number(tokens[index++]), y: Number(tokens[index++]) };
    } else if (command === "C") {
      const nextC1 = {
        x: Number(tokens[index++]),
        y: Number(tokens[index++]),
      };
      c2 = { x: Number(tokens[index++]), y: Number(tokens[index++]) };
      p3 = { x: Number(tokens[index++]), y: Number(tokens[index++]) };
      if (!c1) c1 = nextC1;
    }
  }
  assert.ok(c1);
  return { p0, c1, c2, p3 };
}

function sampleSvgPath(d: string): Point[] {
  const tokens = d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  const points: Point[] = [];
  let index = 0;
  let command = "";
  let current: Point = { x: 0, y: 0 };
  const number = (): number => Number(tokens[index++]);
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index])) {
      command = tokens[index++];
      if (command === "Z") break;
    }
    if (command === "M") {
      current = { x: number(), y: number() };
      points.push(current);
      command = "L";
    } else if (command === "L") {
      current = { x: number(), y: number() };
      points.push(current);
    } else if (command === "Q") {
      const control = { x: number(), y: number() };
      const end = { x: number(), y: number() };
      const start = current;
      for (let i = 1; i <= 24; i += 1) {
        const t = i / 24;
        const mt = 1 - t;
        points.push({
          x: mt * mt * start.x + 2 * mt * t * control.x + t * t * end.x,
          y: mt * mt * start.y + 2 * mt * t * control.y + t * t * end.y,
        });
      }
      current = end;
    } else if (command === "C") {
      const c1 = { x: number(), y: number() };
      const c2 = { x: number(), y: number() };
      const end = { x: number(), y: number() };
      const start = current;
      for (let i = 1; i <= 24; i += 1) {
        const t = i / 24;
        const mt = 1 - t;
        points.push({
          x:
            mt ** 3 * start.x +
            3 * mt * mt * t * c1.x +
            3 * mt * t * t * c2.x +
            t ** 3 * end.x,
          y:
            mt ** 3 * start.y +
            3 * mt * mt * t * c1.y +
            3 * mt * t * t * c2.y +
            t ** 3 * end.y,
        });
      }
      current = end;
    } else {
      throw new Error(`未対応の SVG パスコマンド: ${command}`);
    }
  }
  return points;
}

function sampleSvgSubpaths(d: string, subdivisions = 24): Point[][] {
  const tokens = d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  const loops: Point[][] = [];
  let points: Point[] = [];
  let index = 0;
  let command = "";
  let current: Point = { x: 0, y: 0 };
  const number = (): number => Number(tokens[index++]);
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index])) {
      command = tokens[index++];
      if (command === "Z") {
        if (points.length > 0) {
          const first = points[0];
          const last = points[points.length - 1];
          if (
            points.length > 1 &&
            Math.hypot(first.x - last.x, first.y - last.y) < 1e-6
          ) {
            points.pop();
          }
          loops.push(points);
          points = [];
        }
        command = "";
        continue;
      }
    }
    if (command === "M") {
      current = { x: number(), y: number() };
      points.push(current);
      command = "L";
    } else if (command === "L") {
      current = { x: number(), y: number() };
      points.push(current);
    } else if (command === "C") {
      const c1 = { x: number(), y: number() };
      const c2 = { x: number(), y: number() };
      const end = { x: number(), y: number() };
      const start = current;
      for (let i = 1; i <= subdivisions; i += 1) {
        const t = i / subdivisions;
        const mt = 1 - t;
        points.push({
          x:
            mt ** 3 * start.x +
            3 * mt * mt * t * c1.x +
            3 * mt * t * t * c2.x +
            t ** 3 * end.x,
          y:
            mt ** 3 * start.y +
            3 * mt * mt * t * c1.y +
            3 * mt * t * t * c2.y +
            t ** 3 * end.y,
        });
      }
      current = end;
    } else {
      throw new Error(`未対応の SVG パスコマンド: ${command}`);
    }
  }
  if (points.length > 0) loops.push(points);
  return loops;
}

function minimumCurveRadius(points: Point[]): number {
  let minimum = Infinity;
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const a = points[(i - 1 + n) % n];
    const b = points[i];
    const c = points[(i + 1) % n];
    const ab = Math.hypot(b.x - a.x, b.y - a.y);
    const bc = Math.hypot(c.x - b.x, c.y - b.y);
    const ca = Math.hypot(a.x - c.x, a.y - c.y);
    const cross = Math.abs(
      (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x),
    );
    if (ab < 1e-9 || bc < 1e-9 || cross < 1e-12) continue;
    minimum = Math.min(minimum, (ab * bc * ca) / (2 * cross));
  }
  return minimum;
}

function isInsideEvenOdd(point: Point, loops: Point[][]): boolean {
  let inside = false;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i, i += 1) {
      const a = loop[i];
      const b = loop[j];
      if (
        (a.y > point.y) !== (b.y > point.y) &&
        point.x <
          ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      ) {
        inside = !inside;
      }
    }
  }
  return inside;
}

test("サンプル DSL を新仕様として解析できる", () => {
  const { ast, warnings } = parseCaregram(SAMPLE_DSL);
  assert.deepEqual(warnings, []);
  assert.equal(ast.version, 1);
  assert.equal(ast.meta.case_id, "CASE-042");
  assert.equal(Object.keys(ast.persons).length, 7);
  assert.equal(ast.households.length, 2);
  assert.equal(ast.relations.length, 4);
  assert.equal(ast.ecomaps.length, 5);
  assert.equal(ast.layout.length, 2);

  const p1 = ast.persons.p1;
  assert.equal(p1.sex, "F");
  assert.equal(p1.self, true);
  assert.equal(p1.condition, "要支援2");
  assert.equal(p1.deathMark, "cross");

  const p2 = ast.persons.p2;
  assert.equal(p2.deceased, true);
  assert.equal(p2.diedAge, 81);
  assert.equal(p2.deathMark, "cross");

  const conflict = ast.ecomaps.find((ec) => ec.line === "conflict");
  assert.equal(conflict?.intensity, "low");
  assert.equal(conflict?.direction, "from_to");
  assert.equal(conflict?.note, "葛藤");

  const married = ast.relations.find((rel) => rel.type === "married");
  assert.equal(married?.note, "1962");

  const strong = ast.ecomaps[0];
  assert.equal(strong.line, "strong");
  assert.equal(strong.direction, "to_from");
  assert.equal(strong.note, "毎日・主介護");

  const weak = ast.ecomaps.find((ec) => ec.line === "weak");
  assert.equal(weak?.direction, "none");
  assert.equal(weak?.intensity, "medium");

  const g1Parents = ast.relations.find(
    (rel) => rel.type === "parent" && rel.to.includes("g1"),
  );
  assert.deepEqual(g1Parents?.from, ["c1", "s1"]);

  const neighbor = ast.persons.n1;
  assert.equal(neighbor.label, "近所の人");
  assert.equal(neighbor.dist, "隣");
  const neighborRelation = ast.ecomaps.find((ec) => ec.from === "n1");
  assert.equal(neighborRelation?.to, "p1");
  assert.equal(neighborRelation?.line, "normal");
  assert.equal(neighborRelation?.direction, "from_to");
  assert.equal(neighborRelation?.note, "見守り・挨拶");

  assert.deepEqual(ast.layout, [
    { person: "p2", relativeTo: "p1", direction: "left", steps: 1 },
    { person: "n1", relativeTo: "p1", direction: "left", steps: 1 },
  ]);
});

test("JSON 副形式も同じモデルとして解析できる", () => {
  const json = JSON.stringify({
    version: 1,
    meta: { case_id: "CASE-001", as_of: "2026-12-28" },
    persons: {
      p1: { sex: "F", age: 84, self: true },
      p2: { sex: "M", deceased: true, died_age: 81 },
    },
    relations: [{ type: "married", from: ["p2"], to: ["p1"] }],
    ecomaps: [{ from: "p1", to: "p2", line: "strong", note: "毎日" }],
  });
  const { ast, warnings } = parseCaregram(json);
  assert.deepEqual(warnings, []);
  assert.deepEqual(ast.persons.p1, {
    id: "p1",
    sex: "F",
    label: "p1",
    age: 84,
    self: true,
    deceased: false,
    diedAge: undefined,
    roles: [],
    dist: undefined,
    kinship: undefined,
    condition: undefined,
    residence: undefined,
    deathMark: "cross",
  });
  assert.equal(ast.ecomaps[0].line, "strong");
  assert.equal(ast.ecomaps[0].direction, "none");
  assert.equal(ast.ecomaps[0].intensity, "medium");
});

test("クォート内のコロンと # は保持され、クォート外のコメントは除去される", () => {
  const input = `
persons:
  p1:
    sex: F
    label: "A: B # C" # コメント
    condition: '要支援2'
`;
  const { ast } = parseCaregram(input);
  assert.equal(ast.persons.p1.label, "A: B # C");
  assert.equal(ast.persons.p1.condition, "要支援2");
});

test("既定値と label のフォールバック", () => {
  const { ast } = parseCaregram(`
persons:
  a: {}
  b: { kinship: "長女" }
  c: { kinship: "長男", label: "太郎" }
households:
  - id: h1
    members: [a]
relations:
  - { type: "parent", from: [a], to: [b, c] }
ecomaps:
  - { from: b, to: a, line: abuse }
`);
  assert.equal(ast.persons.a.sex, "U");
  assert.equal(ast.persons.a.label, "a");
  assert.equal(ast.persons.a.self, false);
  assert.equal(ast.persons.a.deceased, false);
  assert.equal(ast.persons.a.deathMark, "cross");
  assert.equal(ast.persons.b.label, "長女");
  assert.equal(ast.persons.c.label, "太郎");
  assert.equal(ast.households[0].style, "dashed");
  assert.equal(ast.households[0].kind, "co_residence");
  assert.equal(ast.households[0].fill, "rgba(9,105,218,0.03)");
  assert.equal(ast.ecomaps[0].direction, "from_to");
  assert.equal(ast.ecomaps[0].intensity, "medium");
});

test("世帯の塗りつぶし fill を指定でき、既定値と不正値を扱う", () => {
  const { ast } = parseCaregram(`
persons:
  a: {}
  b: {}
households:
  - { id: h1, members: [a], fill: "#eef6ff" }
  - { id: h2, members: [b], fill: "none" }
  - { id: h3, members: [a], fill: "rgba(9, 105, 218, 0.1)" }
`);
  assert.equal(ast.households[0].fill, "#eef6ff");
  assert.equal(ast.households[1].fill, "none");
  assert.equal(ast.households[2].fill, "rgba(9, 105, 218, 0.1)");

  const errors = getErrors(`
persons:
  a: {}
households:
  - { id: h1, members: [a], fill: "url(#evil)" }
  - { id: h2, members: [a], fill: "" }
`);
  assert.ok(errors.some((e) => e.startsWith("households[0].fill:")));
  assert.ok(errors.some((e) => e.startsWith("households[1].fill:")));
});

test("型不正・未定義項目・未対応の値をパス付きで報告する", () => {
  const errors = getErrors(`
version: 2
meta:
  case_id: 1
persons:
  p1:
    sex: X
    age: "84"
    self: "true"
    unknown_field: 1
  p2:
    deceased: true
    died_age: -1
    death_mark: square
households:
  - id: ""
    style: dotted
    kind: other
    members: "p1"
    fill: "url(#evil)"
  - id: h1
    members: [p1]
  - id: h1
    members: [p1]
relations:
  - { type: married, from: [p1, p2], to: [p1], direction: nope, intensity: low }
  - { type: divorced, from: [p1], to: [p2], direction: none }
  - { type: parent, from: [p1], to: [p2], intensity: high }
  - { type: conflict, from: [p1], to: [p2] }
ecomaps:
  - { from: [p1], to: p2, line: huge, direction: anywhere }
  - { from: p1, to: p2, extra: 1, intensity: high }
  - { from: p1, to: p2, line: conflict, intensity: high, direction: from_to }
`);
  assert.ok(errors.some((e) => e.startsWith("version:")));
  assert.ok(errors.some((e) => e.startsWith("meta.case_id:")));
  assert.ok(errors.some((e) => e.startsWith("persons.p1.sex:")));
  assert.ok(errors.some((e) => e.startsWith("persons.p1.age:")));
  assert.ok(errors.some((e) => e.startsWith("persons.p1.self:")));
  assert.ok(errors.some((e) => e.startsWith("persons.p1.unknown_field:")));
  assert.ok(errors.some((e) => e.startsWith("persons.p2.died_age:")));
  assert.ok(errors.some((e) => e.startsWith("persons.p2.death_mark:")));
  assert.ok(errors.some((e) => e.startsWith("households[0].id:")));
  assert.ok(errors.some((e) => e.startsWith("households[0].style:")));
  assert.ok(errors.some((e) => e.startsWith("households[0].kind:")));
  assert.ok(errors.some((e) => e.startsWith("households[0].members:")));
  assert.ok(errors.some((e) => e.startsWith("households[0].fill:")));
  assert.ok(errors.some((e) => e.startsWith("households[2].id:")));
  assert.ok(errors.some((e) => e.startsWith("relations[0].from:")));
  assert.ok(errors.some((e) => e.startsWith("relations[0].direction:")));
  assert.ok(errors.some((e) => e.startsWith("relations[0].intensity:")));
  assert.ok(errors.some((e) => e.startsWith("relations[1].direction:")));
  assert.ok(errors.some((e) => e.startsWith("relations[2].intensity:")));
  assert.ok(errors.some((e) => e.startsWith("relations[3].type:")));
  assert.ok(errors.some((e) => e.startsWith("ecomaps[0].from:")));
  assert.ok(errors.some((e) => e.startsWith("ecomaps[0].line:")));
  assert.ok(errors.some((e) => e.startsWith("ecomaps[0].direction:")));
  assert.ok(errors.some((e) => e.startsWith("ecomaps[1].extra:")));
  assert.ok(errors.some((e) => e.startsWith("ecomaps[1].intensity:")));
});

test("YAML 構文エラーと重複キーを検出する", () => {
  const syntax = getErrors("persons: [\n");
  assert.ok(syntax[0].startsWith("YAML構文エラー"));
  const duplicate = getErrors("persons:\n  p1: {}\n  p1: {}\n");
  assert.ok(duplicate[0].startsWith("YAML構文エラー"));
});

test("未定義 ID 参照と死亡マークの注意を警告し、描画は継続する", () => {
  const input = `
persons:
  p1: { deceased: true, age: 80 }
  p2: { death_mark: black }
households:
  - id: h1
    members: [p1, missing]
relations:
  - { type: parent, from: [p1], to: [missing] }
ecomaps:
  - { from: p1, to: missing, line: weak }
`;
  const { ast, warnings } = parseCaregram(input);
  assert.ok(warnings.some((w) => w.startsWith("persons.p1:")));
  assert.ok(warnings.some((w) => w.startsWith("persons.p2.death_mark:")));
  assert.ok(warnings.some((w) => w.startsWith("households[0].members:")));
  assert.ok(warnings.some((w) => w.startsWith("relations[0].to:")));
  assert.ok(warnings.some((w) => w.startsWith("ecomaps[0].to:")));
  const svg = renderCaregramSVG(ast);
  assert.ok(svg.includes("p1"));
});

test("レンダラーが人物記号・虐待矢印・エコマップ線を描画する", () => {
  const { ast } = parseCaregram(`
meta:
  as_of: 2026-12-28
persons:
  p1: { sex: F, deceased: true, died_age: 81, death_mark: black, label: "夫" }
  p2: { sex: M, death_mark: cross, deceased: true, label: "父" }
  p3: { sex: F, age: 55, self: true, label: "本人", kinship: "母", role: [KP2, care_main], condition: "要支援2", residence: "自宅", dist: "市内" }
relations:
  - { type: parent, from: [p1, p2], to: [p3] }
ecomaps:
  - { from: p3, to: p1, line: strong, direction: to_from, note: "毎日 <支援>" }
  - { from: p3, to: p2, line: stress, direction: both, note: "葛藤" }
  - { from: p2, to: p1, line: abuse, direction: from_to, intensity: high, note: "虐待" }
  - { from: p2, to: p3, line: conflict, direction: to_from, intensity: low, note: "葛藤矢印" }
`);
  const svg = renderCaregramSVG(ast);
  assert.ok(svg.includes("cg-arrow-red"));
  assert.ok(svg.includes("cg-arrow-dark"));
  assert.ok(svg.includes('stroke="#cf222e"'));
  assert.ok(svg.includes("毎日 &lt;支援&gt;"));
  assert.ok(svg.includes("葛藤"));
  assert.ok(svg.includes("虐待"));
  assert.ok(!svg.includes("凡例（エコマップ）"));
  assert.ok(!svg.includes("基準日:"));
  assert.ok(svg.includes('fill="#24292f"'));
  assert.ok(svg.includes("主"));
  assert.ok(!svg.includes("主介護"));
  assert.ok(svg.includes("★2"));
  assert.ok(svg.includes(">母</text>"));
  assert.ok(svg.includes("55歳"));
  assert.ok(svg.includes("要支援2 / 自宅 / 市内"));
  assert.ok(svg.includes("享年81"));
  assert.ok(svg.includes("marker-end=\"url(#cg-arrow-dark)\""));
  assert.ok(svg.includes("marker-start=\"url(#cg-arrow-dark)\""));
  assert.ok(svg.includes("marker-end=\"url(#cg-arrow-red)\""));
  assert.ok(!svg.includes('fill="#e6f2ff"'));
  assert.ok(!svg.includes('stroke="#0969da"'));
});

test("kinship のフォントサイズは1.2倍、はみ出る場合は1.0倍", () => {
  const { ast } = parseCaregram(`
persons:
  p1: { sex: F, self: true, kinship: "本人" }
  p2: { sex: M, kinship: "夫" }
relations:
  - { type: married, from: [p2], to: [p1] }
`);
  const svg = renderCaregramSVG(ast);
  const fontSizeOf = (kinship: string): string | undefined => {
    for (const match of svg.matchAll(
      /font-size="([\d.]+)"[^>]*>([^<]+)<\/text>/g,
    )) {
      if (match[2] === kinship) return match[1];
    }
    return undefined;
  };
  assert.equal(fontSizeOf("夫"), "14.40");
  assert.equal(fontSizeOf("本人"), "12.00");
});

test("エコマップは常に曲線で描画され、人物記号と関係直線に重ならない", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const layout = computeLayout(ast);
  const svg = renderCaregramSVG(ast);
  const curves = extractEcomapCurves(svg);
  assert.equal(curves.length, ast.ecomaps.length);

  const relationLines = [
    ...svg.matchAll(
      /<line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/g,
    ),
  ].map((match) => ({
    a: { x: Number(match[1]), y: Number(match[2]) },
    b: { x: Number(match[3]), y: Number(match[4]) },
  }));

  curves.forEach((curve, index) => {
    const ecomap = ast.ecomaps[index];
    assert.ok(!/[A-Za-z]/.test(curve.d.replace(/[MCQZ]/g, "")));
    assert.ok(curve.d.length > 0);
    assert.ok(/ C /.test(curve.d));
    const samples = sampleSvgPath(curve.d);
    for (const [id, node] of Object.entries(layout.nodes)) {
      if (id === ecomap.from || id === ecomap.to) continue;
      const minimum = Math.min(
        ...samples.map((point) =>
          Math.hypot(point.x - node.x, point.y - node.y),
        ),
      );
      assert.ok(
        minimum > 38,
        `${ecomap.from}->${ecomap.to} が人物 ${id} に近すぎます (${minimum})`,
      );
    }

    const tolerance = 1.5;
    let overlapLength = 0;
    for (let i = 0; i < samples.length - 1; i += 1) {
      const s1 = samples[i];
      const s2 = samples[i + 1];
      for (const relation of relationLines) {
        const horizontal = Math.abs(relation.a.y - relation.b.y) < 0.75;
        const vertical = Math.abs(relation.a.x - relation.b.x) < 0.75;
        if (
          horizontal &&
          Math.abs(s1.y - relation.a.y) <= tolerance &&
          Math.abs(s2.y - relation.a.y) <= tolerance
        ) {
          overlapLength += Math.max(
            0,
            Math.min(
              Math.max(relation.a.x, relation.b.x),
              Math.max(s1.x, s2.x),
            ) -
              Math.max(
                Math.min(relation.a.x, relation.b.x),
                Math.min(s1.x, s2.x),
              ),
          );
        } else if (
          vertical &&
          Math.abs(s1.x - relation.a.x) <= tolerance &&
          Math.abs(s2.x - relation.a.x) <= tolerance
        ) {
          overlapLength += Math.max(
            0,
            Math.min(
              Math.max(relation.a.y, relation.b.y),
              Math.max(s1.y, s2.y),
            ) -
              Math.max(
                Math.min(relation.a.y, relation.b.y),
                Math.min(s1.y, s2.y),
              ),
          );
        }
      }
    }
    assert.ok(
      overlapLength < 1.5,
      `${ecomap.from}->${ecomap.to} が関係直線と重なっています (${overlapLength})`,
    );
  });

  const legendPaths = [
    ...svg.matchAll(/<path\b[^>]*data-role="ecomap-legend"[^>]*\/>/g),
  ];
  assert.equal(legendPaths.length, 0);
});

test("エコマップは人物の補足情報を可能な限り避ける", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const svg = renderCaregramSVG(ast);
  const curves = extractEcomapCurves(svg);
  const personTexts = new Set<string>();
  for (const person of Object.values(ast.persons)) {
    if (
      person.label.trim() !== "" &&
      !(person.kinship && person.label === person.kinship)
    ) {
      personTexts.add(person.label);
    }
    const parts: string[] = [];
    if (person.deceased && person.diedAge !== undefined) {
      parts.push(`享年${person.diedAge}`);
    } else if (!person.deceased && person.age !== undefined) {
      parts.push(`${person.age}歳`);
    }
    for (const role of person.roles) {
      if (/^KP(\d+)?$/.test(role)) continue;
      parts.push(role === "care_main" ? "主" : role === "care_sub" ? "副" : role);
    }
    if (person.condition) parts.push(person.condition);
    if (person.residence) parts.push(person.residence);
    if (person.dist) parts.push(person.dist);
    if (parts.length > 0) personTexts.add(parts.join(" / "));
  }

  const boxes: Array<{ text: string; minX: number; maxX: number; minY: number; maxY: number }> = [];
  for (const match of svg.matchAll(
    /<text x="([\d.-]+)" y="([\d.-]+)" text-anchor="middle" font-size="([\d.]+)"[^>]*>([^<]+)<\/text>/g,
  )) {
    const text = match[4].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    if (!personTexts.has(text)) continue;
    const x = Number(match[1]);
    const y = Number(match[2]);
    const size = Number(match[3]);
    const width = [...text].length * size;
    boxes.push({
      text,
      minX: x - width / 2,
      maxX: x + width / 2,
      minY: y - size,
      maxY: y + size * 0.3,
    });
  }
  assert.ok(boxes.length >= Object.keys(ast.persons).length);

  const segmentRectOverlap = (
    a: Point,
    b: Point,
    rect: { minX: number; maxX: number; minY: number; maxY: number },
  ): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;
    const clip = (p: number, q: number): boolean => {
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
    return t1 >= t0 ? (t1 - t0) * Math.hypot(dx, dy) : 0;
  };

  curves.forEach((curve, index) => {
    const samples = sampleSvgPath(curve.d);
    for (const box of boxes) {
      let overlap = 0;
      for (let i = 0; i < samples.length - 1; i += 1) {
        overlap += segmentRectOverlap(samples[i], samples[i + 1], box);
      }
      assert.ok(
        overlap < 1,
        `${ast.ecomaps[index].from}->${ast.ecomaps[index].to} が補足情報「${box.text}」と重なっています (${overlap})`,
      );
    }
  });
});

test("エコマップの端点は人物中心方向に沿い、曲線は全体中心から外向きに弧を描く", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const layout = computeLayout(ast);
  const center = {
    x: layout.width / 2,
    y: layout.height / 2,
  };
  const svg = renderCaregramSVG(ast);
  const curves = extractEcomapCurves(svg);
  assert.equal(curves.length, ast.ecomaps.length);

  const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
  const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;

  curves.forEach((curve, index) => {
    const ecomap = ast.ecomaps[index];
    const from = layout.nodes[ecomap.from];
    const to = layout.nodes[ecomap.to];
    const { p0, c1, c2, p3 } = parseCubicEndpoints(curve.d);
    const startTangent = { x: c1.x - p0.x, y: c1.y - p0.y };
    const startRadial = { x: p0.x - from.x, y: p0.y - from.y };
    const endTangent = { x: p3.x - c2.x, y: p3.y - c2.y };
    const endRadial = { x: p3.x - to.x, y: p3.y - to.y };

    assert.ok(
      Math.abs(cross(startTangent, startRadial)) /
        (Math.hypot(startTangent.x, startTangent.y) *
          Math.hypot(startRadial.x, startRadial.y)) <
        0.02,
    );
    assert.ok(dot(startTangent, startRadial) > 0);
    assert.ok(
      Math.abs(cross(endTangent, endRadial)) /
        (Math.hypot(endTangent.x, endTangent.y) *
          Math.hypot(endRadial.x, endRadial.y)) <
        0.02,
    );
    assert.ok(dot(endTangent, endRadial) < 0);

    const samples = sampleSvgPath(curve.d);
    const mid = samples[Math.floor(samples.length / 2)];
    const chord = { x: to.x - from.x, y: to.y - from.y };
    const centerSide = cross(chord, { x: center.x - from.x, y: center.y - from.y });
    const curveSide = cross(chord, { x: mid.x - from.x, y: mid.y - from.y });
    if (Math.abs(centerSide) > 1) {
      assert.ok(
        centerSide * curveSide < 0,
        `${ecomap.from}->${ecomap.to} が全体中心と反対側に弧を描いていません`,
      );
    }
  });
});

test("エコマップの note は from 側の 1/3、to_from では to 側の 1/3 に配置する", () => {
  const { ast } = parseCaregram(`
version: 1
persons:
  a: { sex: F }
  b: { sex: M }
relations:
  - { type: married, from: [a], to: [b] }
ecomaps:
  - { from: a, to: b, line: normal, direction: none, note: "none-note" }
  - { from: a, to: b, line: normal, direction: from_to, note: "from-to-note" }
  - { from: a, to: b, line: normal, direction: to_from, note: "to-from-note" }
  - { from: a, to: b, line: normal, direction: both, note: "both-note" }
`);
  const svg = renderCaregramSVG(ast);
  const curves = extractEcomapCurves(svg);
  assert.equal(curves.length, ast.ecomaps.length);

  ast.ecomaps.forEach((ecomap, index) => {
    const { p0, c1, c2, p3 } = parseCubicEndpoints(curves[index].d);
    const t = ecomap.direction === "to_from" ? 2 / 3 : 1 / 3;
    const mt = 1 - t;
    const expected = {
      x:
        mt ** 3 * p0.x +
        3 * mt * mt * t * c1.x +
        3 * mt * t * t * c2.x +
        t ** 3 * p3.x,
      y:
        mt ** 3 * p0.y +
        3 * mt * mt * t * c1.y +
        3 * mt * t * t * c2.y +
        t ** 3 * p3.y,
    };
    const match = new RegExp(
      `<text x="([\\d.-]+)" y="([\\d.-]+)"[^>]*>${ecomap.note}</text>`,
    ).exec(svg);
    assert.ok(match, `${ecomap.note} のラベルが見つかりません`);
    const actual = { x: Number(match[1]), y: Number(match[2]) };
    assert.ok(
      Math.abs(actual.x - expected.x) <= 0.2,
      `${ecomap.note}: x が期待位置と異なります (${actual.x} != ${expected.x})`,
    );
    assert.ok(
      Math.abs(actual.y - (expected.y + 3.5)) <= 0.2,
      `${ecomap.note}: y が期待位置と異なります (${actual.y} != ${expected.y + 3.5})`,
    );
  });
});

test("世帯はアメーバ状の閉曲線で members だけを囲み、fill を反映する", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const layout = computeLayout(ast);
  const bounds = {
    minX: 50,
    minY: 50,
    maxX: layout.width - 50,
    maxY: layout.height - 40,
  };

  for (const household of ast.households) {
    const memberIds = new Set(household.members);
    const members = household.members
      .map((id) => layout.nodes[id])
      .filter(Boolean)
      .map((node) => ({ x: node.x, y: node.y }));
    const others = Object.entries(layout.nodes)
      .filter(([id]) => !memberIds.has(id))
      .map(([, node]) => ({ x: node.x, y: node.y }));
    const outline = buildHouseholdOutline(members, others, bounds);
    assert.ok(outline.path.includes(" C "));
    assert.ok(outline.path.endsWith("Z"));
    assert.ok(!/\bL\b/.test(outline.path));
    for (const [id, node] of Object.entries(layout.nodes)) {
      const inside = isInsideEvenOdd({ x: node.x, y: node.y }, outline.loops);
      assert.equal(
        inside,
        memberIds.has(id),
        `${household.id}: ${id} の内包状態が不正です`,
      );
    }
  }

  const svg = renderCaregramSVG(ast);
  assert.ok(!/<rect[^>]*rx="12"/.test(svg));
  const householdPaths = [
    ...svg.matchAll(/<path\b[^>]*data-role="household"[^>]*\/>/g),
  ];
  assert.equal(householdPaths.length, ast.households.length);

  const parsed = parseCaregram(`
persons:
  a: { sex: F }
  b: { sex: M }
households:
  - { id: h1, members: [a], fill: "#ffeeaa" }
  - { id: h2, members: [b], fill: "none" }
`);
  const filledSvg = renderCaregramSVG(parsed.ast);
  assert.ok(
    /data-id="h1"[^>]*fill="#ffeeaa"/.test(filledSvg) ||
      /fill="#ffeeaa"[^>]*data-id="h1"/.test(filledSvg),
  );
  assert.ok(
    /data-id="h2"[^>]*fill="none"/.test(filledSvg) ||
      /fill="none"[^>]*data-id="h2"/.test(filledSvg),
  );
});

test("世帯の label は囲みの線上に白背景付きで中央配置される", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const svg = renderCaregramSVG(ast);

  for (const household of ast.households) {
    if (!household.label) continue;
    const pathMatch = new RegExp(
      `<path data-role="household" data-id="${household.id}" d="([^"]+)"`,
    ).exec(svg);
    assert.ok(pathMatch, `${household.id}: 世帯枠の path が見つかりません`);
    const loops = sampleSvgSubpaths(pathMatch[1], 48);
    assert.ok(loops.length > 0, `${household.id}: 囲みループが空です`);
    let topPoint = loops[0][0];
    for (const loop of loops) {
      for (const point of loop) {
        if (point.y < topPoint.y) topPoint = point;
      }
    }

    const match = new RegExp(
      `<g data-role="household-label" data-id="${household.id}">` +
        `<rect x="([\\d.-]+)" y="([\\d.-]+)" width="([\\d.-]+)" height="([\\d.-]+)" rx="2" fill="#ffffff" />` +
        `<text x="([\\d.-]+)" y="([\\d.-]+)" text-anchor="middle" font-size="([\\d.]+)"[^>]*>${household.label}</text></g>`,
    ).exec(svg);
    assert.ok(match, `${household.id}: 世帯ラベル要素が見つかりません`);

    const rectCenterX = Number(match[1]) + Number(match[3]) / 2;
    const rectCenterY = Number(match[2]) + Number(match[4]) / 2;
    const textX = Number(match[5]);
    const textY = Number(match[6]);
    const fontSize = Number(match[7]);

    const minDistToCurve = Math.min(
      ...loops.flatMap((loop) =>
        loop.map((p) =>
          Math.hypot(p.x - rectCenterX, p.y - rectCenterY),
        ),
      ),
    );
    assert.ok(
      minDistToCurve <= 0.3,
      `${household.id}: ラベル中心が囲みの線上にありません (距離=${minDistToCurve.toFixed(3)})`,
    );
    assert.ok(Math.abs(rectCenterY - topPoint.y) <= 0.3);
    assert.ok(Math.abs(textX - rectCenterX) <= 0.2);
    assert.ok(
      Math.abs(textY - (rectCenterY + fontSize * 0.38)) <= 0.2,
      `${household.id}: ラベルのベースラインが囲みの線からずれています`,
    );
  }
});

test("世帯枠は members の label や dist などの補足情報も枠内に含める", () => {
  const assertMemberTextsInside = (dsl: string) => {
    const { ast } = parseCaregram(dsl);
    const svg = renderCaregramSVG(ast);
    const layout = computeLayout(ast);
    const loopsById = new Map<string, Point[][]>();

    for (const household of ast.households) {
      const pathMatch = new RegExp(
        `<path data-role="household" data-id="${household.id}" d="([^"]+)"`,
      ).exec(svg);
      assert.ok(pathMatch, `${household.id}: 世帯枠の path が見つかりません`);
      const loops = sampleSvgSubpaths(pathMatch[1], 48);
      loopsById.set(household.id, loops);

      for (const loop of loops) {
        const radius = minimumCurveRadius(loop);
        assert.ok(
          radius >= 24,
          `${household.id}: 曲線のアールが小さすぎます (${radius.toFixed(2)}px)`,
        );
      }

      const memberIds = new Set(household.members);
      for (const [id, pos] of Object.entries(layout.nodes)) {
        assert.equal(
          isInsideEvenOdd({ x: pos.x, y: pos.y }, loops),
          memberIds.has(id),
          `${household.id}: ${id} の内包状態が不正です`,
        );
      }

      for (const id of household.members) {
        const person = ast.persons[id];
        const pos = layout.nodes[id];
        if (!person || !pos) continue;
        const showLabel =
          person.label.trim() !== "" &&
          !(person.kinship && person.label === person.kinship);
        const texts: Array<{
          text: string;
          size: number;
          x: number;
          baselineY: number;
        }> = [];
        const kpMatch = person.roles
          .map((role) => /^KP(\d+)?$/.exec(role))
          .find(Boolean);
        if (kpMatch) {
          texts.push({
            text: kpMatch[1] ? `★${kpMatch[1]}` : "★",
            size: 14,
            x: pos.x + 22 + 8,
            baselineY: pos.y - 22 - 2,
          });
        }
        if (showLabel) {
          texts.push({
            text: person.label,
            size: 12,
            x: pos.x,
            baselineY: pos.y + 22 + 18,
          });
        }
        const subParts: string[] = [];
        if (person.deceased) {
          if (person.diedAge !== undefined) {
            subParts.push(`享年${person.diedAge}`);
          }
        } else if (person.age !== undefined) {
          subParts.push(`${person.age}歳`);
        }
        for (const role of person.roles) {
          if (/^KP(\d+)?$/.test(role)) continue;
          subParts.push(
            role === "care_main" ? "主" : role === "care_sub" ? "副" : role,
          );
        }
        if (person.condition) subParts.push(person.condition);
        if (person.residence) subParts.push(person.residence);
        if (person.dist) subParts.push(person.dist);
        if (subParts.length > 0) {
          texts.push({
            text: subParts.join(" / "),
            size: 10.5,
            x: pos.x,
            baselineY: pos.y + 22 + (showLabel ? 33 : 18),
          });
        }

        for (const { text, size, x, baselineY } of texts) {
          const width = [...text].length * size;
          const corners: Point[] = [
            { x: x - width / 2, y: baselineY - size },
            { x: x + width / 2, y: baselineY - size },
            { x: x - width / 2, y: baselineY + size * 0.3 },
            { x: x + width / 2, y: baselineY + size * 0.3 },
          ];
          for (const corner of corners) {
            assert.equal(
              isInsideEvenOdd(corner, loops),
              true,
              `${household.id}: ${id} の「${text}」が世帯枠からはみ出しています`,
            );
          }
        }
      }
    }

    return loopsById;
  };

  const sampleLoops = assertMemberTextsInside(SAMPLE_DSL);
  const mainLoops = sampleLoops.get("h_main");
  const sonLoops = sampleLoops.get("h_son");
  assert.ok(mainLoops && sonLoops);
  for (const mainLoop of mainLoops) {
    for (const point of mainLoop) {
      assert.equal(
        isInsideEvenOdd(point, sonLoops),
        false,
        "隣接する世帯の囲みが重なっています",
      );
    }
  }
  for (const sonLoop of sonLoops) {
    for (const point of sonLoop) {
      assert.equal(
        isInsideEvenOdd(point, mainLoops),
        false,
        "隣接する世帯の囲みが重なっています",
      );
    }
  }

  assertMemberTextsInside(`
version: 1
persons:
  a: { sex: F, age: 84, label: "とても長いラベルテスト", dist: "市内から車で45分" }
households:
  - { id: h1, members: [a], label: "独居世帯" }
`);

  assertMemberTextsInside(`
version: 1
persons:
  a: { sex: F, age: 84, role: [KP1], label: "本人", dist: "徒歩5分" }
households:
  - { id: h_kp, members: [a], label: "KP世帯" }
`);
});

test("3人世帯はメンバー全体を包む広い角丸三角形になり、内側がくびれない", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const layout = computeLayout(ast);
  const household = ast.households.find((h) => h.id === "h_son");
  assert.ok(household);
  assert.deepEqual(household.members, ["c1", "s1", "g1"]);

  const memberIds = new Set(household.members);
  const members = household.members
    .map((id) => layout.nodes[id])
    .filter(Boolean)
    .map((node) => ({ x: node.x, y: node.y }));
  const others = Object.entries(layout.nodes)
    .filter(([id]) => !memberIds.has(id))
    .map(([, node]) => ({ x: node.x, y: node.y }));
  const outline = buildHouseholdOutline(members, others, {
    minX: 50,
    minY: 50,
    maxX: layout.width - 50,
    maxY: layout.height - 44,
  });
  assert.equal(outline.loops.length, 1);
  const loop = outline.loops[0];
  assert.ok(loop.length >= 3);

  const widthAt = (y: number): number => {
    const crossings: number[] = [];
    for (let i = 0; i < loop.length; i += 1) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        crossings.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    if (crossings.length < 2) return 0;
    return Math.max(...crossings) - Math.min(...crossings);
  };

  const topY = Math.min(layout.nodes.c1.y, layout.nodes.s1.y);
  const bottomY = layout.nodes.g1.y;
  for (const ratio of [1 / 3, 1 / 2, 2 / 3]) {
    const y = topY + (bottomY - topY) * ratio;
    assert.ok(
      widthAt(y) > 180,
      `三角形の内側が細くくびれています (y=${y}: width=${widthAt(y)})`,
    );
  }
});

test("世帯の囲みはメンバー間の辺も直線にならず曲線になる", () => {
  const members = [
    { x: 0, y: 0 },
    { x: 170, y: 0 },
    { x: 85, y: 150 },
  ];
  const outline = buildHouseholdOutline(members, [], {
    minX: -500,
    minY: -500,
    maxX: 700,
    maxY: 700,
  });
  const loop = outline.loops[0];
  assert.ok(loop);
  const upper = loop
    .filter((p) => p.x >= 40 && p.x <= 130 && p.y < 0)
    .sort((a, b) => a.x - b.x);
  assert.ok(upper.length >= 3);
  const a = upper[0];
  const b = upper[upper.length - 1];
  const chordLengthSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  let maxDeviation = 0;
  for (const p of upper) {
    const t =
      ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / chordLengthSq;
    const projected = {
      x: a.x + t * (b.x - a.x),
      y: a.y + t * (b.y - a.y),
    };
    maxDeviation = Math.max(
      maxDeviation,
      Math.hypot(p.x - projected.x, p.y - projected.y),
    );
  }
  assert.ok(
    maxDeviation > 2,
    `辺が直線に近すぎます (chord からのずれ: ${maxDeviation})`,
  );

  let maxTurn = 0;
  for (let i = 0; i < loop.length; i += 1) {
    const prev = loop[(i - 1 + loop.length) % loop.length];
    const current = loop[i];
    const next = loop[(i + 1) % loop.length];
    const angleA = Math.atan2(current.y - prev.y, current.x - prev.x);
    const angleB = Math.atan2(next.y - current.y, next.x - current.x);
    let turn = Math.abs(angleB - angleA);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    maxTurn = Math.max(maxTurn, (turn * 180) / Math.PI);
  }
  assert.ok(
    maxTurn < 20,
    `囲みに角が立ちすぎています (最大の向きの変化: ${maxTurn.toFixed(1)}°)`,
  );
});

test("世帯の囲みを描く曲線のアールは24pxより小さくならない", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const layout = computeLayout(ast);
  const cases: Array<{ label: string; members: Point[]; others: Point[] }> =
    ast.households.map((household) => {
      const memberIds = new Set(household.members);
      return {
        label: household.id,
        members: household.members
          .map((id) => layout.nodes[id])
          .filter(Boolean)
          .map((node) => ({ x: node.x, y: node.y })),
        others: Object.entries(layout.nodes)
          .filter(([id]) => !memberIds.has(id))
          .map(([, node]) => ({ x: node.x, y: node.y })),
      };
    });
  cases.push(
    {
      label: "単独メンバー",
      members: [{ x: 0, y: 0 }],
      others: [],
    },
    {
      label: "3人メンバー",
      members: [
        { x: 0, y: 0 },
        { x: 170, y: 0 },
        { x: 85, y: 150 },
      ],
      others: [],
    },
    {
      label: "非メンバーを避ける囲み",
      members: [
        { x: 0, y: 0 },
        { x: 170, y: 0 },
      ],
      others: [{ x: 85, y: 90 }],
    },
  );

  for (const { label, members, others } of cases) {
    const outline = buildHouseholdOutline(members, others, {
      minX: -600,
      minY: -600,
      maxX: 900,
      maxY: 900,
    });
    const loops = sampleSvgSubpaths(outline.path, 48);
    assert.equal(loops.length, outline.path.match(/\bZ\b/g)?.length ?? 0);
    for (const loop of loops) {
      const radius = minimumCurveRadius(loop);
      assert.ok(
        radius >= 24,
        `${label}: 曲線のアールが小さすぎます (最小半径: ${radius.toFixed(2)}px)`,
      );
    }
  }
});

test("隣接する世帯の囲みは重ならず、広がりすぎない", () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const layout = computeLayout(ast);
  const loopsByHousehold = new Map<string, ReturnType<typeof buildHouseholdOutline>["loops"]>();
  for (const household of ast.households) {
    const memberIds = new Set(household.members);
    const members = household.members
      .map((id) => layout.nodes[id])
      .filter(Boolean)
      .map((node) => ({ x: node.x, y: node.y }));
    const others = Object.entries(layout.nodes)
      .filter(([id]) => !memberIds.has(id))
      .map(([, node]) => ({ x: node.x, y: node.y }));
    const outline = buildHouseholdOutline(members, others, {
      minX: 50,
      minY: 50,
      maxX: layout.width - 50,
      maxY: layout.height - 44,
    });
    assert.equal(outline.loops.length, 1);
    loopsByHousehold.set(household.id, outline.loops);
  }

  const mainLoops = loopsByHousehold.get("h_main");
  const sonLoops = loopsByHousehold.get("h_son");
  assert.ok(mainLoops && sonLoops);
  const cross = (a: Point, b: Point, c: Point): number =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const segmentsCross = (a: Point, b: Point, c: Point, d: Point): boolean => {
    const d1 = cross(a, b, c);
    const d2 = cross(a, b, d);
    const d3 = cross(c, d, a);
    const d4 = cross(c, d, b);
    return (
      ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
    );
  };
  for (const mainLoop of mainLoops) {
    for (const sonLoop of sonLoops) {
      for (let i = 0; i < mainLoop.length; i += 1) {
        const a = mainLoop[i];
        const b = mainLoop[(i + 1) % mainLoop.length];
        for (let j = 0; j < sonLoop.length; j += 1) {
          const c = sonLoop[j];
          const d = sonLoop[(j + 1) % sonLoop.length];
          assert.ok(
            !segmentsCross(a, b, c, d),
            "隣接する世帯の囲みが交差しています",
          );
        }
      }
      for (const point of mainLoop) {
        assert.equal(
          isInsideEvenOdd(point, sonLoops),
          false,
          "隣接する世帯の囲みが重なっています",
        );
      }
      for (const point of sonLoop) {
        assert.equal(
          isInsideEvenOdd(point, mainLoops),
          false,
          "隣接する世帯の囲みが重なっています",
        );
      }
    }
  }
});

test("世帯の囲みは非メンバーの人物記号から広めの余白を空けて避ける", () => {
  const members = [
    { x: 0, y: 0 },
    { x: 170, y: 0 },
  ];
  const others = [{ x: 85, y: 90 }];
  const outline = buildHouseholdOutline(members, others, {
    minX: -500,
    minY: -500,
    maxX: 700,
    maxY: 700,
  });
  assert.ok(outline.loops.length >= 1);
  for (const loop of outline.loops) {
    for (const point of loop) {
      const gap = Math.hypot(point.x - others[0].x, point.y - others[0].y);
      assert.ok(gap >= 60, `非メンバーとの余白が不足しています (${gap})`);
    }
  }
  for (const member of members) {
    assert.equal(
      isInsideEvenOdd(member, outline.loops),
      true,
      "メンバーが囲みの外に出ています",
    );
  }
  assert.equal(
    isInsideEvenOdd(others[0], outline.loops),
    false,
    "非メンバーが囲みの内側に含まれています",
  );
});

test("ecomaps の有無にかかわらず凡例を描画しない", () => {
  const { ast } = parseCaregram(`
persons:
  p1: { sex: F }
  p2: { sex: M }
relations:
  - { type: married, from: [p1], to: [p2] }
`);
  const svg = renderCaregramSVG(ast);
  assert.ok(!svg.includes("凡例（エコマップ）"));
  assert.ok(!svg.includes('data-role="ecomap-legend"'));

  const withEcomap = parseCaregram(`
meta:
  as_of: 2026-12-28
persons:
  p1: { sex: F }
  p2: { sex: M }
relations:
  - { type: married, from: [p1], to: [p2] }
ecomaps:
  - { from: p1, to: p2, line: strong }
`).ast;
  const svgWithEcomap = renderCaregramSVG(withEcomap);
  assert.ok(!svgWithEcomap.includes("凡例（エコマップ）"));
  assert.ok(!svgWithEcomap.includes('data-role="ecomap-legend"'));
  assert.ok(!svgWithEcomap.includes("基準日:"));
});

test("ID と作成日を左下に描画し、SVG の余白を詰めた正方形にする", () => {
  const { ast } = parseCaregram(`
meta:
  case_id: CASE-042
  as_of: 2026-12-28
persons:
  p1: { sex: F }
`);
  const svg = renderCaregramSVG(ast);
  const vbMatch = /viewBox="([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)"/.exec(svg);
  assert.ok(vbMatch, "viewBox が見つかりません");
  const vbX = Number(vbMatch[1]);
  const vbY = Number(vbMatch[2]);
  const vbW = Number(vbMatch[3]);
  const vbH = Number(vbMatch[4]);
  assert.equal(vbW, vbH);
  assert.ok(vbW < 640, `余白が詰められていません (${vbW})`);

  const match = /<text x="([^"]+)" y="([^"]+)"[^>]*>ID: CASE-042  \|  作成日: 2026-12-28<\/text>/.exec(
    svg,
  );
  assert.ok(match, "ID と作成日のテキストが見つかりません");
  assert.ok(Math.abs(Number(match[1]) - (vbX + 16)) < 0.2);
  assert.ok(Math.abs(Number(match[2]) - (vbY + vbH - 14)) < 0.2);

  // 小さな夫婦図でも余白を詰めて幅を最大限使う
  const coupleSvg = renderCaregramSVG(
    parseCaregram(`
persons:
  p1: { sex: F, age: 80, self: true, kinship: "本人" }
  p2: { sex: M, age: 82, kinship: "夫" }
relations:
  - { type: married, from: [p2], to: [p1] }
`).ast,
  );
  const coupleVb = /viewBox="[\d.-]+ [\d.-]+ ([\d.-]+) ([\d.-]+)"/.exec(
    coupleSvg,
  );
  assert.ok(coupleVb);
  assert.equal(coupleVb[1], coupleVb[2]);
  assert.ok(Number(coupleVb[1]) < 300, `夫婦図の余白が大きすぎます (${coupleVb[1]})`);
});

test("DSL の render.show_meta で meta 情報の出力を切り替えられる", () => {
  const defaultAst = parseCaregram(`
meta:
  case_id: CASE-042
  as_of: 2026-12-28
persons:
  p1: { sex: F }
`).ast;
  const hiddenAst = parseCaregram(`
meta:
  case_id: CASE-042
  as_of: 2026-12-28
render:
  show_meta: false
persons:
  p1: { sex: F }
`).ast;
  const shownAst = parseCaregram(`
meta:
  case_id: CASE-042
  as_of: 2026-12-28
render:
  show_meta: true
persons:
  p1: { sex: F }
`).ast;

  assert.equal(defaultAst.showMeta, true);
  assert.equal(hiddenAst.showMeta, false);
  assert.equal(shownAst.showMeta, true);

  const withMeta = renderCaregramSVG(shownAst);
  const withoutMeta = renderCaregramSVG(hiddenAst);
  assert.ok(renderCaregramSVG(defaultAst).includes("ID: CASE-042"));
  assert.ok(withMeta.includes("ID: CASE-042"));
  assert.ok(withMeta.includes("作成日: 2026-12-28"));
  assert.ok(!withoutMeta.includes("ID: CASE-042"));
  assert.ok(!withoutMeta.includes("作成日: 2026-12-28"));

  const sizeWith = Number(/viewBox="[\d.-]+ [\d.-]+ ([\d.-]+)/.exec(withMeta)?.[1]);
  const sizeWithout = Number(/viewBox="[\d.-]+ [\d.-]+ ([\d.-]+)/.exec(withoutMeta)?.[1]);
  assert.ok(sizeWithout < sizeWith, `meta 非表示で余白が縮小されていません (${sizeWithout} >= ${sizeWith})`);

  assert.throws(
    () =>
      parseCaregram(`
render:
  show_meta: "false"
persons:
  p1: { sex: F }
`),
    (err: unknown) =>
      err instanceof CaregramParseError &&
      err.errors.some((e) => e.startsWith("render.show_meta:")),
  );
});

test("DSL の render.image で画像タイプを指定でき、既定は png", () => {
  const defaultAst = parseCaregram(`
persons:
  p1: { sex: F }
`).ast;
  const pngAst = parseCaregram(`
render:
  image: png
persons:
  p1: { sex: F }
`).ast;
  const svgAst = parseCaregram(`
render:
  image: svg
persons:
  p1: { sex: F }
`).ast;

  assert.equal(defaultAst.imageType, "png");
  assert.equal(pngAst.imageType, "png");
  assert.equal(svgAst.imageType, "svg");

  const errors = getErrors(`
render:
  image: jpeg
persons:
  p1: { sex: F }
`);
  assert.ok(errors.some((e) => e.startsWith("render.image:")));

  const typeErrors = getErrors(`
render:
  image: 1
persons:
  p1: { sex: F }
`);
  assert.ok(typeErrors.some((e) => e.startsWith("render.image:")));
});

test("DSL の meta.anonymized は真偽値で指定し、省略時は false", () => {
  const defaultAst = parseCaregram(`
persons:
  p1: { sex: F }
`).ast;
  const anonymizedAst = parseCaregram(`
meta:
  anonymized: true
persons:
  p1: { sex: F }
`).ast;
  const notAnonymizedAst = parseCaregram(`
meta:
  anonymized: false
persons:
  p1: { sex: F }
`).ast;

  assert.equal(defaultAst.anonymized, false);
  assert.equal(anonymizedAst.anonymized, true);
  assert.equal(notAnonymizedAst.anonymized, false);

  const errors = getErrors(`
meta:
  anonymized: "true"
persons:
  p1: { sex: F }
`);
  assert.ok(errors.some((e) => e.startsWith("meta.anonymized:")));
});

test("旧 meta.show / meta.grid / meta.image は render への移行を案内するエラーになる", () => {
  for (const [key, value, replacement] of [
    ["show", "false", "render.show_meta"],
    ["grid", "narrow", "render.grid"],
    ["image", "png", "render.image"],
  ] as const) {
    const errors = getErrors(`
meta:
  ${key}: ${value}
persons:
  p1: { sex: F }
`);
    assert.ok(
      errors.some(
        (e) => e.startsWith(`meta.${key}:`) && e.includes(replacement),
      ),
      `meta.${key} の廃止エラーに ${replacement} への案内が含まれていません`,
    );
  }
});

test("共有 URL の #v1: 形式で圧縮・復元できる", async () => {
  const hash = await encodeCaregram(SAMPLE_DSL);
  assert.ok(hash.startsWith("v1:"));
  const restored = await decodeCaregram(`#${hash}`);
  assert.equal(restored, SAMPLE_DSL);
});

const GRID_STEP_X = 120;
const GRID_STEP_Y = 120;

function gridPosition(layout: LayoutResult, id: string): { col: number; row: number } {
  const xs = Object.values(layout.nodes).map((n) => n.x);
  const ys = Object.values(layout.nodes).map((n) => n.y);
  const node = layout.nodes[id];
  assert.ok(node, `人物 ${id} が配置されていません`);
  return {
    col: Math.round((node.x - Math.min(...xs)) / GRID_STEP_X),
    row: Math.round((node.y - Math.min(...ys)) / GRID_STEP_Y),
  };
}

function assertNoPersonOverlap(layout: LayoutResult, label: string): void {
  const entries = Object.entries(layout.nodes);
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const [idA, a] = entries[i];
      const [idB, b] = entries[j];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(
        distance >= 60,
        `${label}: ${idA} と ${idB} が重なっています (${distance})`,
      );
      const ga = gridPosition(layout, idA);
      const gb = gridPosition(layout, idB);
      assert.ok(
        ga.col !== gb.col || ga.row !== gb.row,
        `${label}: ${idA} と ${idB} が同じグリッドマスです`,
      );
    }
  }
}

test("layout セクションを相対指定として解析し、検証する", () => {
  const { ast, warnings } = parseCaregram(`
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
  - { person: c2, relative_to: c1, direction: right }
`);
  assert.deepEqual(warnings, []);
  assert.deepEqual(ast.layout, [
    { person: "c1", relativeTo: "p1", direction: "right", steps: 2 },
    { person: "c1", relativeTo: "p1", direction: "down", steps: 1 },
    { person: "c2", relativeTo: "c1", direction: "right", steps: 1 },
  ]);

  const json = JSON.stringify({
    persons: { a: {}, b: {} },
    layout: [
      { person: "b", relative_to: "a", direction: "left", steps: 2 },
      { person: "b", relative_to: "a", direction: "down" },
    ],
  });
  const parsedJson = parseCaregram(json);
  assert.deepEqual(parsedJson.ast.layout, [
    { person: "b", relativeTo: "a", direction: "left", steps: 2 },
    { person: "b", relativeTo: "a", direction: "down", steps: 1 },
  ]);

  const warned = parseCaregram(`
persons: { a: {} }
layout:
  - { person: a, relative_to: missing, direction: right }
  - { person: missing2, relative_to: a, direction: down }
`);
  assert.ok(warned.warnings.some((w) => w.startsWith("layout[0].relative_to:")));
  assert.ok(warned.warnings.some((w) => w.startsWith("layout[1].person:")));

  const errors = getErrors(`
persons: { a: {}, b: {} }
layout:
  - { person: a, relative_to: b, dx: 1, dy: 1 }
  - { person: a, relative_to: b, direction: diagonal }
  - { person: a, relative_to: b, direction: right, extra: true }
  - { person: b, relative_to: a, direction: down, steps: 0 }
  - { person: b, relative_to: a, direction: up, steps: 1.5 }
  - { person: a, relative_to: a, direction: right }
  - { person: a, relative_to: b, direction: right }
  - { person: a, relative_to: b, direction: left }
`);
  assert.ok(
    errors.some(
      (e) =>
        e.startsWith("layout[0]: dx / dy は廃止されました") &&
        e.includes("direction"),
    ),
  );
  assert.ok(errors.some((e) => e.startsWith("layout[1].direction:")));
  assert.ok(errors.some((e) => e.startsWith("layout[2].extra:")));
  assert.ok(errors.some((e) => e.startsWith("layout[3].steps:")));
  assert.ok(errors.some((e) => e.startsWith("layout[4].steps:")));
  assert.ok(errors.some((e) => e.startsWith("layout[5].relative_to:")));
  assert.ok(errors.some((e) => e.startsWith("layout[7].direction:")));

  assert.ok(
    getErrors("layout: { person: a }").some((e) => e.startsWith("layout:")),
  );
});

test("結婚・離婚・再婚・死別の配偶者は同じ行で隣並びになる", () => {
  const { ast } = parseCaregram(`
persons:
  p1: { sex: F, self: true }
  p2: { sex: M, deceased: true }
  p3: { sex: M }
  p4: { sex: F }
  p5: { sex: M }
  p6: { sex: F }
relations:
  - { type: married, from: [p2], to: [p1] }
  - { type: married, from: [p1], to: [p3] }
  - { type: divorced, from: [p4], to: [p5] }
  - { type: separated, from: [p5], to: [p6] }
`);
  const layout = computeLayout(ast);
  const positions = Object.fromEntries(
    Object.keys(ast.persons).map((id) => [id, gridPosition(layout, id)]),
  );
  // 死別 (p2) と再婚 (p3) は p1 と同じ行で左右に隣接
  assert.equal(positions.p2.row, positions.p1.row);
  assert.equal(positions.p3.row, positions.p1.row);
  assert.equal(Math.abs(positions.p2.col - positions.p1.col), 1);
  assert.equal(Math.abs(positions.p3.col - positions.p1.col), 1);
  // 離婚 (p4-p5) と別居 (p5-p6) も同じ行で隣接
  assert.equal(positions.p4.row, positions.p5.row);
  assert.equal(positions.p6.row, positions.p5.row);
  assert.equal(Math.abs(positions.p4.col - positions.p5.col), 1);
  assert.equal(Math.abs(positions.p6.col - positions.p5.col), 1);
  assertNoPersonOverlap(layout, "配偶者隣接");
});

test("子は親権者側へ寄せず、親ペアの中央を基準に兄弟順で横並びになる", () => {
  const input = `
persons:
  p1: { sex: F, self: true }
  p2: { sex: M }
  c1: { sex: F }
  c2: { sex: M }
relations:
  - { type: divorced, from: [p1], to: [p2] }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
`;
  const { ast } = parseCaregram(input);
  const layout = computeLayout(ast);
  const p1 = gridPosition(layout, "p1");
  const p2 = gridPosition(layout, "p2");
  const c1 = gridPosition(layout, "c1");
  const c2 = gridPosition(layout, "c2");
  assert.equal(p1.row, p2.row);
  assert.equal(c1.row, p1.row + 1);
  assert.equal(c2.row, c1.row);
  assert.ok(c1.col < c2.col);
  assert.equal(
    (c1.col + c2.col) / 2,
    (p1.col + p2.col) / 2,
    "子が片方の親側へ寄っています",
  );
  assertNoPersonOverlap(layout, "離婚後の子配置");

  // 親の記述順を入れ替えても子の左右位置は変わらない（親権による偏りがない）
  const swapped = parseCaregram(input.replace(
    "from: [p1, p2], to: [c1, c2]",
    "from: [p2, p1], to: [c1, c2]",
  )).ast;
  const swappedLayout = computeLayout(swapped);
  assert.equal(gridPosition(swappedLayout, "c1").col, c1.col);
  assert.equal(gridPosition(swappedLayout, "c2").col, c2.col);
});

test("layout の相対指定は架空グリッドのマス数を守り、連鎖にも対応する", () => {
  const { ast } = parseCaregram(`
persons:
  a: {}
  b: {}
  c: {}
  d: {}
layout:
  - { person: b, relative_to: a, direction: right, steps: 2 }
  - { person: b, relative_to: a, direction: down }
  - { person: c, relative_to: b, direction: down }
  - { person: d, relative_to: a, direction: left, steps: 2 }
`);
  const layout = computeLayout(ast);
  const a = gridPosition(layout, "a");
  const b = gridPosition(layout, "b");
  const c = gridPosition(layout, "c");
  const d = gridPosition(layout, "d");
  assert.deepEqual(b, { col: a.col + 2, row: a.row + 1 });
  assert.deepEqual(c, { col: b.col, row: b.row + 1 });
  assert.deepEqual(d, { col: a.col - 2, row: a.row });
  assertNoPersonOverlap(layout, "相対指定");

  const svg = renderCaregramSVG(ast);
  assert.ok(svg.includes("<svg"));
});

test("相対指定が同じマスを指しても人物同士は重ならない", () => {
  const { ast } = parseCaregram(`
persons:
  a: {}
  b: {}
  c: {}
layout:
  - { person: b, relative_to: a, direction: right }
  - { person: b, relative_to: a, direction: down }
  - { person: c, relative_to: a, direction: right }
  - { person: c, relative_to: a, direction: down }
`);
  const layout = computeLayout(ast);
  assertNoPersonOverlap(layout, "衝突解消");
  // 先に指定された b は相対指定を維持し、競合する c は近傍の空きマスへ退避する
  const a = gridPosition(layout, "a");
  const b = gridPosition(layout, "b");
  const c = gridPosition(layout, "c");
  assert.deepEqual(b, { col: a.col + 1, row: a.row + 1 });
  assert.equal(Math.abs(c.col - b.col) + Math.abs(c.row - b.row), 1);
});
