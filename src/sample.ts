export const SAMPLE_DSL = `version: 1
meta:
  as_of: 2026-12-28
  case_id: CASE-042
  anonymized: true

render:
  show_meta: true
  grid: narrow
  image: png

persons:
  p1: { sex: F, age: 84, self: true, kinship: "本人", condition: "要支援2" }
  p2: { sex: M, age: 86, deceased: true, died_age: 81, kinship: "夫" }
  c1: { sex: M, age: 58, role: [KP, care_sub], dist: "市内30分", kinship: "長男" }
  c2: { sex: F, age: 55, role: [care_main], label: "本人の子", kinship: "長女" }
  s1: { sex: F, age: 56, kinship: "長男妻" }
  g1: { sex: M, age: 26, dist: "県外", kinship: "孫" }
  n1: { sex: F, age: 72, kinship: "知人", label: "近所の人", dist: "隣" }

households:
  - id: h_main
    kind: co_residence
    members: [p1, c2]
    style: dashed
    fill: "#eef6ff"
    label: "同居世帯"
  - id: h_son
    kind: household
    members: [c1, s1, g1]
    style: dashed
    label: "長男世帯"

relations:
  - { type: married, from: [p2], to: [p1], note: "1962" }
  - { type: parent, from: [p1, p2], to: [c1, c2] }
  - { type: married, from: [c1], to: [s1] }
  - { type: parent, from: [c1, s1], to: [g1] }

ecomaps:
  - { from: c2, to: p1, line: strong, direction: to_from, note: "毎日・主介護" }
  - { from: c1, to: p1, line: normal, direction: to_from, note: "月2回" }
  - { from: g1, to: p1, line: weak, note: "年1回" }
  - { from: c2, to: c1, line: conflict, direction: from_to, intensity: low, note: "葛藤" }
  - { from: n1, to: p1, line: normal, direction: from_to, note: "見守り・挨拶" }

layout:
  - { person: p2, relative_to: p1, direction: left }
  - { person: n1, relative_to: p1, direction: left }
`;
