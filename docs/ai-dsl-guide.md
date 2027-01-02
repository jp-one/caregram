# Caregram 記述言語 AI向けガイド

このガイドは、Chrome の「Gemini に相談」などブラウザーの AI が Caregram 記述言語を理解して提案するための要約です。利用者が読むマニュアルとしても利用できます。正式な仕様は [Caregram 記述言語](dsl.md) を参照してください。

## AI への出力ルール

Caregram 記述言語の提案や修正を求められたときは、次に従ってください。

- 変更後の **完全な YAML 文書を 1 つだけ** `yaml` のコードブロックで出力する。差分や断片だけを出力しない
- 回答には完全な YAML 文書を `yaml` のコードブロックで 1 つだけ置き、それ以外の YAML 断片を置かない
- このガイドにないセクション・項目・値を使わない。不明な情報は省略するか、一般的な仮の値を使う
- `meta.case_id` と `meta.as_of` は必須で、必ず指定する。`case_id` は日本語で指定してよい
- `relations` / `ecomaps` / `households` / `layout` が参照する人物 ID は、必ず `persons` に定義する
- 実名など個人を特定できる情報を書かない。`本人`、`長女`、`夫` などの役割名と匿名化した ID を使う
- 匿名化した提案では `meta.anonymized: true` を指定する
- 回答の冒頭で短く要点を説明し、最後に完全な YAML 文書の `yaml` コードブロックを置く

## 1. 文書形式

- YAML 1.2 で記述する。JSON も受け付けるが、提案では YAML を使う
- トップレベルの項目は `version`、`meta`、`render`、`persons`、`households`、`relations`、`ecomaps`、`layout` のみ
- `version` は `1` のみ指定できる
- `meta` は必須で、`case_id` と `as_of` を必ず指定する。`meta` 以外のセクションは省略できる
- 未知の項目名、型不正、未対応の値はエラーになる
- `meta.show`、`meta.grid`、`meta.image` は廃止済みで、指定するとエラーになる

```yaml
version: 1
meta:
  case_id: ケース-001
  as_of: 2026-12-28
render: {}
persons: {}
households: []
relations: []
ecomaps: []
layout: []
```

## 2. meta と render

### meta

`meta` は必須のオブジェクト。`case_id` と `as_of` を必ず指定する。`case_id` は日本語で指定してよい。`anonymized` 以外の値はすべて文字列で指定する。

| キー | 型 | 必須 | 内容 |
| --- | --- | --- | --- |
| `case_id` | 文字列 | 必須 | ケースを識別する ID。日本語で指定してよい |
| `as_of` | 文字列 | 必須 | 図の基準日 |
| `anonymized` | `true` / `false` | — | 匿名化済みかどうか。省略時は `false` |
| その他 | 文字列 | — | 任意のメタ情報 |

### render

| キー | 値 | 既定値 | 内容 |
| --- | --- | --- | --- |
| `show_meta` | `true` / `false` | `true` | 図に ID・作成日を出力するか |
| `grid` | `narrow` / `wide` | `narrow` | 人物グリッド 1 マスの大きさ |
| `image` | `png` / `svg` | `png` | プレビュー画像の種類 |

## 3. persons（人物）

`persons` は人物 ID をキーにしたオブジェクト。`id` は文書内で一意な文字列にする。

| 項目 | 型・値 | 既定値 | 内容 |
| --- | --- | --- | --- |
| `sex` | `M` / `F` / `U` | `U` | 性別区分。男性 `M`、女性 `F`、不明 `U` |
| `age` | 0 以上の整数 | — | 年齢 |
| `self` | `true` / `false` | `false` | 本人かどうか |
| `deceased` | `true` / `false` | `false` | 故人かどうか |
| `died_age` | 0 以上の整数 | — | 享年。故人には `age` ではなく `died_age` を指定する |
| `death_mark` | `black` / `cross` | `cross` | 故人の記号。`deceased: true` のときだけ有効 |
| `kinship` | 文字列 | — | 本人に対する続柄。人物図形の中に表示する |
| `label` | 文字列 | `kinship`、なければ ID | 図形外に表示するラベル。続柄がない人物にのみ使う |
| `role` | 文字列の配列 | `[]` | 役割。`care_main`（主介護者）、`care_sub`（副介護者）、`KP`（キーパーソン）、`KP1` / `KP2` / `KP3`（順位付きキーパーソン）、その他は任意の文字列 |
| `condition` | 文字列 | — | 健康・障害・要支援区分など |
| `residence` | 文字列 | — | 居住形態・施設入所など |
| `dist` | 文字列 | — | 距離・連絡時間などの補足 |

- `kinship` がある人物には `label` を重複して指定しない
- `role` に `KP` や `KP1` などのキーパーソンを含める

## 4. households（世帯）

`households` は世帯オブジェクトの配列。

| 項目 | 型・値 | 必須 | 内容 |
| --- | --- | --- | --- |
| `id` | 空でない文字列 | 必須 | 世帯 ID。文書内で一意にする |
| `members` | 人物 ID の配列 | — | 世帯に含まれる人物。省略時は `[]` |
| `label` | 文字列 | — | 世帯のラベル |
| `style` | `solid` / `dashed` | — | 囲み線の種類。既定値は `dashed` |
| `kind` | `co_residence` / `household` | — | 同居か世帯かの区分。既定値は `co_residence` |
| `fill` | CSS カラーまたは `none` | — | 囲みの塗り。`#rrggbb`、`rgb(...)`、`rgba(...)`、`hsl(...)`、`hsla(...)`、色名、`none`。既定値は薄い青の半透明 |

世帯は人物の配置計算に影響しない。メンバーには必ず定義済みの人物 ID を指定する。

## 5. relations（ジェノグラムの関係線）

`relations` は人物間の家族関係の配列。**自動配置の世代計算に使われるのは `relations` だけ**。

| 項目 | 型・値 | 必須 | 内容 |
| --- | --- | --- | --- |
| `type` | `married` / `divorced` / `separated` / `parent` | 必須 | 関係の種類 |
| `from` | 人物 ID の配列（1 件以上） | 必須 | 起点 |
| `to` | 人物 ID の配列（1 件以上） | 必須 | 終点 |
| `note` | 文字列 | — | 注記 |

| `type` | 意味 | `from` / `to` の人数 |
| --- | --- | --- |
| `married` | 婚姻 | 1 対 1。それぞれ 1 人だけ |
| `divorced` | 離婚 | 1 対 1。それぞれ 1 人だけ |
| `separated` | 別居 | 1 対 1。それぞれ 1 人だけ |
| `parent` | 親子 | `from` が親、`to` が子。複数人を指定できる |

- `married` / `divorced` / `separated` は `from` を左、`to` を右として同じ世代に並べる
- `parent` は `from` を親の世代、`to` を子の世代として下の行に置く
- `to` 配列の順番がきょうだいの左右順になる
- 葛藤・ストレス・虐待は `relations` に書かず、`ecomaps` に書く
- 再婚は同じ人物に対する複数の `married` で表す
- 死別は `married` と配偶者の `deceased: true` で表す

## 6. ecomaps（エコマップの関係線）

`ecomaps` は人物同士の支援・ストレス・葛藤などを表す配列。配置計算には使われない。

| 項目 | 型・値 | 必須 | 内容 |
| --- | --- | --- | --- |
| `from` | 人物 ID（単一） | 必須 | 線の起点。配列にしない |
| `to` | 人物 ID（単一） | 必須 | 線の終点。配列にしない |
| `line` | `strong` / `normal` / `weak` / `stress` / `conflict` / `abuse` | — | 関係線の種類。既定値は `normal` |
| `direction` | `none` / `from_to` / `to_from` / `both` | — | 働きかけの向き。`from_to` は from から to、`to_from` は to から from、`both` は双方向 |
| `intensity` | `low` / `medium` / `high` | — | 葛藤・虐待の強さ。`line` が `conflict` または `abuse` のときだけ指定できる |
| `note` | 文字列 | — | 頻度・内容などの説明文 |

| `line` | 意味 |
| --- | --- |
| `strong` | 強い・密接な関係 |
| `normal` | 通常の関係 |
| `weak` | 弱い・希薄な関係 |
| `stress` | ストレス・対立 |
| `conflict` | 葛藤 |
| `abuse` | 虐待 |

- `direction` の既定値は、`conflict` / `abuse` では `from_to`、それ以外では `none`
- `conflict` / `abuse` 以外に `intensity` を指定するとエラーになる
- 関係がない組み合わせは `ecomaps` に書かない

## 7. layout（人物の相対配置）

通常は `relations` から自動配置されるため、`layout` は必要なときだけ使う。

| 項目 | 型・値 | 必須 | 内容 |
| --- | --- | --- | --- |
| `person` | 人物 ID（単一） | 必須 | 移動する人物 |
| `relative_to` | 人物 ID（単一） | 必須 | 基準にする人物 |
| `direction` | `up` / `down` / `left` / `right` | 必須 | 移動する向き |
| `steps` | 1 以上の整数 | — | 移動するマス数。既定値は `1` |

- 1 件で指定できるのは上下左右の 1 方向だけ。斜めに移動するには左右 1 件と上下 1 件を分けて書く
- 同じ `person` と `relative_to` に対して、左右または上下の指定を重複させない
- `person` と `relative_to` に同じ人物を指定しない
- `dx` / `dy` は廃止済み。使うとエラーになる
- 配偶者は同じ行で隣り合う必要があり、きょうだいは同じ行・左右順・間隔を保つ必要がある
- すべての `parent` 関係で、親の行は子の行より上にある必要がある
- これらの絶対条件と矛盾する `layout` はエラーになる

## 8. エラーと警告

- エラーになると図は更新されない
- 主なエラー: YAML / JSON 構文エラー、型不正、未知の項目、重複した世帯 ID、未対応の値、`version` が 1 以外、`relations` への `conflict` / `abuse` の指定、`ecomaps` の `from` / `to` を配列や空にした指定、`ecomaps` の `conflict` / `abuse` 以外への `intensity` 指定、廃止された `dx` / `dy`、絶対条件と矛盾する `layout`
- 警告になっても描画は継続する。主な警告: 未定義の人物 ID の参照、`deceased: true` で `age` だけを指定、`deceased: true` でない人物への `death_mark` 指定
- エラーや警告を減らすため、人物 ID の参照と `layout` の制約をよく確認する

## 9. 完全な例

### ジェノグラムとエコマップ

```yaml
version: 1
meta:
  case_id: ケース-042
  as_of: 2026-12-28
  anonymized: true

render:
  show_meta: true
  grid: narrow
  image: png

persons:
  p1: { sex: F, age: 84, self: true, kinship: "本人", condition: "要支援2" }
  p2: { sex: M, deceased: true, died_age: 81, kinship: "夫" }
  c1: { sex: F, age: 55, role: [KP, care_main], kinship: "長女" }

households:
  - id: h1
    members: [p1, c1]
    style: dashed
    fill: "#eef6ff"
    label: "同居世帯"

relations:
  - { type: married, from: [p2], to: [p1] }
  - { type: parent, from: [p1, p2], to: [c1] }

ecomaps:
  - { from: c1, to: p1, line: strong, direction: to_from, note: "毎日・主介護" }
  - { from: p1, to: c1, line: normal, direction: both, note: "電話" }
  - { from: c1, to: p2, line: conflict, direction: from_to, intensity: low, note: "葛藤" }
```

### 相対配置の指定

```yaml
version: 1
meta:
  case_id: ケース-101
  as_of: 2026-12-28
  anonymized: true

persons:
  p1: { sex: F, age: 84, self: true, kinship: "本人" }
  p2: { sex: M, deceased: true, died_age: 81, kinship: "夫" }
  c1: { sex: F, age: 55, kinship: "長女", role: [KP, care_main] }

relations:
  - { type: married, from: [p2], to: [p1] }
  - { type: parent, from: [p1, p2], to: [c1] }

layout:
  - { person: p2, relative_to: p1, direction: left }
  - { person: c1, relative_to: p1, direction: right }
  - { person: c1, relative_to: p1, direction: down }
```
