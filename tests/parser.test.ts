import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCaregram, encodeCaregram } from "../src/encode";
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

test("サンプル DSL を新仕様として解析できる", () => {
  const { ast, warnings } = parseCaregram(SAMPLE_DSL);
  assert.deepEqual(warnings, []);
  assert.equal(ast.version, 1);
  assert.equal(ast.meta.case_id, "CASE-042");
  assert.equal(Object.keys(ast.persons).length, 6);
  assert.equal(ast.households.length, 2);
  assert.equal(ast.relations.length, 4);
  assert.equal(ast.ecomaps.length, 4);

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
  assert.equal(ast.ecomaps[0].direction, "from_to");
  assert.equal(ast.ecomaps[0].intensity, "medium");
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

test("レンダラーが人物記号・虐待矢印・エコマップ線と凡例を描画する", () => {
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
  assert.ok(svg.includes("凡例（エコマップ）"));
  assert.ok(svg.includes("基準日: 2026-12-28"));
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
});

test("ecomaps が空なら凡例を描画しない", () => {
  const { ast } = parseCaregram(`
persons:
  p1: { sex: F }
  p2: { sex: M }
relations:
  - { type: married, from: [p1], to: [p2] }
`);
  const svg = renderCaregramSVG(ast);
  assert.ok(!svg.includes("凡例（エコマップ）"));
});

test("共有 URL の #v1: 形式で圧縮・復元できる", async () => {
  const hash = await encodeCaregram(SAMPLE_DSL);
  assert.ok(hash.startsWith("v1:"));
  const restored = await decodeCaregram(`#${hash}`);
  assert.equal(restored, SAMPLE_DSL);
});
