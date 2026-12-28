# Caregram DSL

この仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下でライセンスされています。
著作権者: [jp-one](https://github.com/jp-one)。リポジトリ: <https://github.com/jp-one/caregram>

Caregram DSL は、医療・福祉ジェノグラムに必要な情報に絞った独自形式です。アプリケーションは DSL をブラウザ内で解析し、ジェノグラムを描画します。

## 1. 文書構造

文書は `meta`、`persons`、`households`、`relations` の各セクションで構成します。各セクションは省略可能です。

```yaml
meta:
  case_id: CASE-001
  as_of: 2026-12-28

persons:
  p1: { sex: F, age: 84, self: true, label: "本人" }
  p2: { sex: M, deceased: true, died_age: 81, label: "夫" }
  c1: { sex: U, role: [care_main], dist: "市内", label: "子" }

households:
  h1:
    members: [p1, c1]
    style: dashed
    label: "同居世帯"

relations:
  p2 --(married)--> p1
  p1, p2 -> [c1]
```

この形式は YAML 全般ではなく、アプリケーションが解釈する限定的な DSL です。特に人物の属性は `{ key: value }` 形式で記述してください。

## 2. メタ情報

`meta` のキーと値は文字列として読み取ります。`case_id` は SVG の ID、`as_of` は作成日として図の上部に表示します。それ以外のメタ情報は解析結果には保持されますが、図には表示しません。

## 3. 人物

人物は `persons` 内で一意な ID をキーに定義します。ID は関係記述から参照します。
属性オブジェクトは1行でも複数行でも記述できます。

```yaml
persons:
  p1: {
    sex: F,
    age: 84,
    self: true,
    label: "本人"
  }
```

| 属性 | 型・値 | 既定値・表示 |
| --- | --- | --- |
| `sex` | `M`、`F`、`U` | 省略時またはそれ以外は `U`。`M` は四角、`F` は円、`U` は三角で表示 |
| `label` | 文字列 | 省略時は人物 ID |
| `age` | 数値 | 生存人物の図形内に表示 |
| `self` | `true` / `false` | `true` の人物を青い二重枠で表示 |
| `deceased` | `true` / `false` | `true` の人物に死亡を示す斜線を表示 |
| `died_age` | 数値 | 故人のラベルに享年として表示 |
| `role` | 配列 | `care_main` は「主介護」、`care_sub` は「副介護」、その他は値をそのまま表示 |
| `dist` | 文字列 | 役割とともに図形の下に表示 |

`role` と `dist` は図形下の補足情報として表示します。

## 4. 世帯

世帯は `households` 内に定義します。`members` は人物 ID の配列です。世帯内の人物を囲む枠を描画します。

| 属性 | 値 | 既定値・表示 |
| --- | --- | --- |
| `members` | 人物 ID の配列 | 省略時は空。定義された人物を枠に含める |
| `label` | 文字列 | 省略可能。指定時は枠の上に表示 |
| `style` | `solid` / `dashed` | 省略時は `dashed`。`solid` は実線、それ以外は破線 |

## 5. 関係

`relations` には、次の形式で関係を記述します。

| 種類 | 記法 | 表示 |
| --- | --- | --- |
| 婚姻 | `p1 --(married)--> p2` | 実線 |
| 離婚 | `p1 --(divorced)--> p2` | 実線と中央の二重斜線 |
| 別居 | `p1 --(separated)--> p2` | 破線 |
| 親子 | `p1, p2 -> [c1, c2]` | 親から子へ世代をつなぐ線 |
| 葛藤 | `p1 -.(conflict:low).-> p2` | 赤色の破線 |

婚姻関係の括弧内に `divorced` または `separated` が含まれる場合、それぞれ離婚・別居として扱います。それ以外は婚姻として扱います。関係の注記は解析されますが、図には表示されません。

## 6. コメント

`#` 以降は行末までコメントとして扱われます。`#` を含む値はコメントとして切り落とされるため、値に `#` は使用できません。

## 7. 標準との関係

Caregram DSL は、FHIR や GEDCOM のリソース／ファイル形式ではなく、それらとの適合性や相互運用性を保証しません。HL7 FHIR の `RelatedPerson` / `FamilyMemberHistory` との概念上の対応は[FHIR 対応の解説書](fhir-mapping.md)を参照してください。

人物・家族単位を ID で結ぶ設計は GEDCOM の `INDI`・`FAM` にも似ていますが、GEDCOM のタグ体系や系譜史料向けの情報は扱いません。

## 8. 具体例

次の例は、本人、死亡した配偶者、主介護者である子、同居世帯を表します。`KP` はこの DSL では任意のロール文字列です。

```yaml
persons:
  p1: { sex: F, age: 84, self: true, label: "本人" }
  p2: { sex: M, deceased: true, died_age: 81, label: "夫" }
  c1: { sex: F, age: 55, role: [KP, care_main], label: "長女" }

households:
  h1:
    members: [p1, c1]
    style: dashed
    label: "同居世帯"

relations:
  p2 --(married)--> p1
  p1, p2 -> [c1]
```

模式図（実際の SVG では人物の位置を自動計算します）:

```text
       □× 夫 ───── ○◎ 本人
              │
        ┌- - -┼- - - - - ┐
        │     │          │
        │  ○ 長女        │
        │ KP / 主介護    │
        └- - 同居世帯 - - ┘
```

`□` は男性、`○` は女性、`◎` は本人を示す二重枠、`×` は死亡記号の模式表現です。破線枠は同居世帯を表し、夫はその枠に含まれません。実際の描画では人物に年齢・ラベル・ロールを表示し、死亡した人物には斜線を重ねます。
