export const SAMPLE_DSL = `meta:
  as_of: 2026-12-28
  case_id: CASE-042
  anonymized: true

persons:
  p1: { sex: F, age: 84, self: true, label: "本人(A)" }
  p2: { sex: M, age: 86, deceased: true, died_age: 81, label: "夫" }
  c1: { sex: M, age: 58, role: [KP, care_sub], dist: "市内30分", label: "長男" }
  c2: { sex: F, age: 55, role: [care_main], label: "長女" }
  s1: { sex: F, age: 56, label: "長男妻" }
  g1: { sex: M, age: 26, dist: "県外", label: "孫" }

households:
  h_main:
    members: [p1, c2]
    style: dashed
    label: "同居世帯"
  h_son:
    members: [c1, s1]
    style: dashed
    label: "長男世帯"

relations:
  p2 --(married:1962, deceased)--> p1
  p1, p2 -> [c1, c2]
  c1 --(married)--> s1
  c1 -> [g1]
  c2 -.(conflict:low).-> c1
`;
