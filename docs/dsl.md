# Caregram DSL

この仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下でライセンスされています。
著作権者: [jp-one](https://github.com/jp-one)。リポジトリ: <https://github.com/jp-one/caregram>

Caregram DSL は、医療・福祉ジェノグラムとエコマップに必要な情報に絞った独自形式です。アプリケーションは DSL をブラウザ内で解析し、ジェノグラムとエコマップを描画します。

## 1. 文書形式

文書は **YAML 1.2** で記述します。**JSON** も同じデータモデルへの入力として受け付けます。

- YAML のコメント `#` はクォート外のみ有効です。クォート内の `:`、`#`、エスケープ、複数行文字列は YAML 1.2 の規則に従って扱います
- 型は YAML / JSON のネイティブ型を使います。真偽値は `true` / `false`、数値は整数、文字列は必要に応じてクォートします
- `version` は `1` のみ対応します（省略時は `1`）。版数は v1 のままで、共有 URL のハッシュは `#v1:` 形式です

### 1.1 エラーと警告

- 構文エラー、型不正、未定義の項目、重複 ID、未対応の値は、行番号または YAML / JSON のパス付きでエラーとして報告します（例: `persons.p1.age: 0 以上の整数で指定してください`）
- 未定義の人物 ID を参照した場合は警告として報告し、描画時はその端点をスキップします
- 入力にエラーがある間は図を更新せず、ステータス欄にエラーを表示します

## 2. 文書構造

文書は `meta`、`persons`、`households`、`relations`、`ecomaps` の各セクションで構成します。各セクションは省略可能です。

```yaml
version: 1
meta:
  case_id: CASE-001
  as_of: 2026-12-28

persons:
  p1: { sex: F, age: 84, self: true, label: "本人" }
  p2: { sex: M, deceased: true, died_age: 81, label: "夫" }
  c1: { sex: F, age: 55, role: [care_main], label: "長女" }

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
```

- `relations` は**ジェノグラムの関係線**（人物 ↔ 人物）です
- `ecomaps` は**エコマップの関係線**（人物 ↔ 人物）です
- どちらも `persons` の人物 ID のみを参照します。エコマップ用の資源ノードや別セクションはありません
- 同じセクションの重複や、`persons` 内の ID 重複はエラーです

## 3. 構成要素

この章では `meta`、`persons`、`households`、`relations`、`ecomaps` の各項目を定義します。記号や文字などの表現・描画の方法は「4. 記号カタログ（実務網羅セット）と実装範囲」で説明します。

### 3.1 メタ情報

`meta` はキーと文字列値のオブジェクトです。`case_id` はケースを識別する ID、`as_of` は図の基準日を表します。それ以外のメタ情報は解析結果には保持されます。値は文字列で記述してください。

### 3.2 人物

人物は `persons` 内で一意な ID をキーに定義し、`relations` / `ecomaps` / `households` から参照します。

| 属性 | 型・値 | 既定値・内容 |
| --- | --- | --- |
| `sex` | `M`、`F`、`U` | 省略時は `U`。人物の性別区分 |
| `label` | 文字列 | 省略時は `kinship`、それもなければ人物 ID |
| `age` | 0 以上の整数 | 年齢 |
| `self` | `true` / `false` | 省略時は `false`。本人かどうか |
| `deceased` | `true` / `false` | 省略時は `false`。故人かどうか |
| `died_age` | 0 以上の整数 | 享年 |
| `role` | 文字列の配列 | 省略時は空。`care_main` は主介護者、`care_sub` は副介護者、`KP` はキーパーソン、`KP1` / `KP2` / `KP3` は順位付きキーパーソン、その他は任意の役割ラベル |
| `dist` | 文字列 | 距離・連絡時間などの補足情報 |
| `kinship` | 文字列 | 本人に対する続柄 |
| `condition` | 文字列 | 健康・障害・要支援区分などの状態 |
| `residence` | 文字列 | 居住形態・施設入所など |
| `death_mark` | `black` / `cross` | 省略時は `cross`。`deceased: true` のときの死亡記号の種類 |

- `role` にキーパーソンを表す値（`KP`、`KP1` など）を含める場合、順位を付けるときは `KP1` / `KP2` / `KP3` のように記述します

### 3.3 世帯

`households` は世帯を表すオブジェクトの配列です。

| 属性 | 型・値 | 既定値・内容 |
| --- | --- | --- |
| `id` | 文字列 | 必須。世帯ごとに一意 |
| `members` | 人物 ID の配列 | 省略時は空。世帯に含まれる人物 |
| `label` | 文字列 | 世帯のラベル |
| `style` | `solid` / `dashed` | 省略時は `dashed`。世帯のスタイル区分 |
| `kind` | `co_residence` / `household` | 省略時は `co_residence`。同居と世帯の意味区分 |
| `fill` | CSS カラーまたは `none` | 省略時は `rgba(9,105,218,0.03)`。世帯の囲みの塗りつぶし。`#rrggbb`、`rgb()`、`rgba()`、`hsl()`、`hsla()`、色名、`none` を指定可能 |

### 3.4 ジェノグラムの関係線（relations）

`relations` は人物間の家族関係を記述します。**このセクションのみが世代配置の計算に使われます。**

| フィールド | 型・値 | 既定値 | 内容 |
| --- | --- | --- | --- |
| `type` | 下記の関係型 | 必須 | 関係の種類 |
| `from` | 人物 ID の配列 | 必須 | 起点の人物 |
| `to` | 人物 ID の配列 | 必須 | 終点の人物 |
| `note` | 文字列 | — | 関係の注記 |

| `type` | 意味 | `from` / `to` |
| --- | --- | --- |
| `married` | 婚姻 | 1 : 1 |
| `divorced` | 離婚 | 1 : 1 |
| `separated` | 別居 | 1 : 1 |
| `parent` | 親子 | 1..n : 1..n |

`married` / `divorced` / `separated` は `from` と `to` の人物を同じ世代に揃えます。`parent` は `from` を親、`to` を子として世代を下へ伝播します。葛藤・ストレス・虐待は `relations` ではなく `ecomaps` に記述します。

### 3.5 エコマップの関係線（ecomaps）

`ecomaps` は人物同士の関わり・支援・ストレス・葛藤・虐待などを記述します。**配置計算には使われません。**

| フィールド | 型・値 | 既定値 | 内容 |
| --- | --- | --- | --- |
| `from` | 人物 ID（単一） | 必須 | 線の起点。1 つの ID のみ指定可能 |
| `to` | 人物 ID（単一） | 必須 | 線の終点。1 つの ID のみ指定可能 |
| `line` | 下記の関係線種 | `normal` | 関係の種類 |
| `direction` | `none` / `from_to` / `to_from` / `both` | `line` による | 働きかけ・支援の流れ。`from_to` は `from` から `to`、`to_from` は `to` から `from`、`both` は両方向 |
| `intensity` | `low` / `medium` / `high` | `medium` | 葛藤・虐待の強さ。`conflict` / `abuse` でのみ指定可能 |
| `note` | 文字列 | — | 関係の説明文（頻度・内容など） |

| `line` | 意味 |
| --- | --- |
| `strong` | 強い・密接な関係 |
| `normal` | 通常の関係 |
| `weak` | 弱い・希薄な関係 |
| `stress` | ストレス・対立 |
| `conflict` | 葛藤 |
| `abuse` | 虐待 |

`conflict` / `abuse` の `direction` の既定値は `from_to` で、それ以外の `line` では `none` です。`conflict` / `abuse` 以外に `intensity` を指定した場合はエラーです。関係がない場合は `ecomaps` に記述しません。

## 4. 記号カタログ（実務網羅セット）と実装範囲

事例集と参照資料から抽出した語彙を、仕様上のカタログとして定義します。**「仕様に定義」と「最小必須セットとして実装」は別**であり、記号や文字・線などの表現・描画方法と実装範囲は下記のとおりです。

### 4.1 人物記号

| 表現 | 推奨表示 | 最小実装 |
| --- | --- | --- |
| `sex: M` / `F` / `U` | 四角 / 円 / 三角 | ○ |
| `self: true` | 二重枠と青系の強調 | ○（表現は 1 種に固定） |
| `deceased` + `death_mark: cross` | `×` | ○（既定） |
| `deceased` + `death_mark: black` | 黒塗り | ○ |
| `deceased` + `death_mark: square` | 黒四角 | 将来 |
| `kinship` | 人物の図形内に表示 | ○ |
| `label` | 人物の図形外（下方）に表示。`kinship` と同一の場合は重複表示しない | ○ |
| `role` | 文字列の配列。`care_main` は「主」、`care_sub` は「副」、その他は値をそのまま表示 | ○（テキスト表示） |
| `age` / `died_age` | 補足情報として人物の図形外に表示（生存人物は年齢、故人は享年） | ○ |
| `condition` / `residence` / `dist` | 補足情報として人物の図形外に表示 | ○（テキスト表示） |
| キーパーソン（`role` の `KP` / `KP1` 等） | 人物の図形の右肩に `★`。順番があれば `★1`、`★2`、`★3` | ○（専用記号の最小実装） |
| 虐待者・被虐待者の専用記号 | 専用ラベル・記号 | 将来 |

- 補足情報は `age` / `died_age`、`role`、`condition`、`residence`、`dist` の順に `/` で区切って表示します
- `kinship` と `label` が同じ場合は、図形内の `kinship` のみ表示し、図形外の `label` は重複表示しません
- `KP` / `KP1` などのキーパーソン指定は `★` 記号として表示し、補足情報の `role` 文字列には含めません
- `deceased: true` で `age` のみ指定され `died_age` がない場合は警告を表示し、年齢は図示しません
- `death_mark` は `deceased: true` のときのみ有効です
- `sex` は図形選択の値であり、性自認を網羅する分類ではありません

### 4.2 ジェノグラム関係線

| 表現 | 意味 | 表示 | 最小実装 |
| --- | --- | --- | --- |
| `married` | 婚姻 | 実線 | ○ |
| `divorced` | 離婚 | 実線と中央の二重斜線 | ○ |
| `separated` | 別居 | 破線 | ○ |
| `parent` | 親子 | 親から子へ世代をつなぐ線 | ○ |
| 再婚・内縁・養子・連れ子・里親・双子 | 再婚・内縁・養子などの家族関係 | 専用の結合・分岐記号 | 将来 |

### 4.3 エコマップ線

| 表現 | 意味 | 最小実装 |
| --- | --- | --- |
| `line: strong` / `normal` / `weak` / `stress` | 強い / 通常 / 希薄 / ストレス | ○ |
| `line: conflict` | 葛藤（赤色の破線と矢印） | ○ |
| `line: abuse` | 虐待（赤色の矢印） | ○ |
| `direction: from_to` / `to_from` / `both` | 支援・働きかけの向き | ○ |
| `intensity: low` / `medium` / `high` | 葛藤・虐待の強さ | ○ |
| `note` | 線沿いの説明文 | ○ |
| `positive` / `close` | 肯定的・親密な関係 | 将来 |
| `distant` | 希薄な関係 | 将来 |
| `cut_off` | 絶縁 | 将来 |
| `control` | 支配 | 将来 |
| `care` | 支援・介護の向き | 将来 |
| 線の資料別バリエーション（線数・×印・色分け） | 表現の揺れ | 将来（仕様には語彙として記載） |

- `strong` は太い曲線、`normal` は通常の曲線、`weak` は破線の曲線、`stress` は滑らかな波形の曲線で表示します
- `conflict` は赤色の破線の曲線と矢印、`abuse` は赤色の曲線と矢印で表示し、`intensity` に応じて線の太さを変えます。エコマップの線は常に曲線で表し、直線区間では描画しません
- `note` は線の中点付近に白背景付きのラベルとして表示します
- エコマップの始点と終点は人物記号の境界上に置き、人物の中心からその端点へ伸びる放射方向に沿って曲線が出入りするように描画します
- 曲線は図全体の中心点から見て外側へふくらむ円弧状に描画し、全体の中心点を基準に円に沿うようにします
- 線は人物記号の境界の間を曲線で結び、他の人物記号に重ならない経路を選びます。`relations` の水平直線・垂直直線と完全に重ならないようにし、必要に応じて交差を避けます
- `ecomaps` が 1 件以上ある場合は、図の下部に線種の凡例と、`meta.as_of` があれば基準日を表示します
- 色は補助にとどめ、白黒印刷でも線の形で意味を判別できるようにします

### 4.4 世帯枠とメタ情報

- 世帯は四角ではなく、`members` の人物記号だけを囲むアメーバ状の閉曲線で表示します。メンバー以外の人物記号は囲みの内側に含めず、必要に応じて囲みを凹ませたり分けたりします
- `style: solid` は実線、`style: dashed`（既定）は破線です
- `fill` で囲みの塗りつぶしを指定できます。省略時は薄い青の半透明、`none` で塗りなしになります
- 世帯の `label` は囲みの上に表示します
- `kind` は `co_residence`（同居）と `household`（世帯）の意味区分です
- `meta.case_id` と `meta.as_of` は図の上部に `ID: ...`、`作成日: ...` として表示します。凡例を表示する場合は、`meta.as_of` を基準日としても表示します

### 4.5 最小必須セットの境界

**実装する**: YAML 1.2 主入力と JSON 副入力、型検証とパス付きエラー報告、`meta` / `persons` / `households` / `relations` / `ecomaps`、人物 12 属性、世帯 6 属性、ジェノグラム関係 4 型、エコマップ 6 線種（`strong` / `normal` / `weak` / `stress` / `conflict` / `abuse`）・3 方向・強度・線沿い説明文、キーパーソン記号（`★` / `★1` / `★2` / `★3`）、2 レイヤー統合描画、簡易凡例。

**仕様のみ定義し、実装しない**: 4.1〜4.3 の「将来」項目、エコマップ単独描画、エコマップ線の資料別表現の切り替え。

## 5. 検証規則

- エラー: YAML / JSON 構文エラー、型不正、未定義の項目名、重複する世帯 ID、未対応の値、`version` が 1 以外、`households` の不正な `fill`、`relations` への `conflict` / `abuse` など未対応の関係型、`relations` への `direction` / `intensity` 指定、`ecomaps` の `from` / `to` が配列や空値、`ecomaps` の `conflict` / `abuse` 以外への `intensity` 指定
- 警告: 未定義の人物 ID 参照、`deceased: true` で `age` のみ指定、`deceased` が `true` でない人物への `death_mark` 指定
- 未定義 ID の端点は描画しません。警告があっても描画とステータス表示は継続します

## 6. 標準・慣行との関係

Caregram DSL は、医療・福祉ジェノグラムの表現慣行、GEDCOM、HL7 FHIR の考え方を用途に応じて参照した独自形式です。各標準への適合性や相互運用性は保証しません。

- **ジェノグラム慣行**からは、性別記号、本人の二重枠、生死、婚姻・別居・離婚、同居世帯、キーパーソン・介護ロールを参考にします。性別記号は図形選択であり、性自認を網羅する分類ではありません
- **エコマップ慣行**からは、人物間の関係の強さを線の太さ・破線・ギザギザ線で表すこと、支援の向きを矢印で示すこと、凡例と基準日を添えることを参考にします。エコマップは簡易的な表現として、人物間の関係線のみを扱います
- **GEDCOM 5.5.1 / 7.0** からは、個人 `INDI` と家族単位 `FAM` を識別子で定義・参照する構造を参考にします。人物 ID と関係参照はありますが、GEDCOM のレコード形式、タグ体系、家系史料向けの詳細は実装しません
- **HL7 FHIR** からは、`RelatedPerson` / `FamilyMemberHistory` が扱う人物・続柄・性別・年齢・死亡などの概念を項目設計の参考にします。FHIR のコード体系やリソース形式を DSL に取り込むものではありません

家族関係は `relations`、エコマップの関係性（支援・ストレス・葛藤・虐待を含む）は `ecomaps`、介護ロールは人物の `role`、同居範囲は `households` に分けて記述します。続柄から介護ロールを推測したり、同居枠を家族関係そのものとして扱ったり、関係性から虐待などを自動推定したりしません。

三つの参照元から採用する要素・対象外とする要素、および開発の経緯は[開発の経緯と設計の背景](design-background.md)に、FHIR の概念との対応は[FHIR 対応の解説書](fhir-mapping.md)に記載しています。

## 7. 具体例

次の例は、本人、死亡した配偶者、主介護者である子、同居世帯、エコマップの関係を表します。

```yaml
version: 1
meta:
  case_id: CASE-042
  as_of: 2026-12-28

persons:
  p1: { sex: F, age: 84, self: true, label: "本人", condition: "要支援2" }
  p2: { sex: M, deceased: true, died_age: 81, label: "夫" }
  c1: { sex: F, age: 55, role: [KP, care_main], kinship: "長女", label: "長女" }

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

JSON でも同じ内容を記述できます。

```json
{
  "version": 1,
  "meta": { "case_id": "CASE-042", "as_of": "2026-12-28" },
  "persons": {
    "p1": { "sex": "F", "age": 84, "self": true, "label": "本人", "condition": "要支援2" },
    "p2": { "sex": "M", "deceased": true, "died_age": 81, "label": "夫" },
    "c1": { "sex": "F", "age": 55, "role": ["KP", "care_main"], "kinship": "長女", "label": "長女" }
  },
  "households": [
    { "id": "h1", "members": ["p1", "c1"], "style": "dashed", "fill": "#eef6ff", "label": "同居世帯" }
  ],
  "relations": [
    { "type": "married", "from": ["p2"], "to": ["p1"] },
    { "type": "parent", "from": ["p1", "p2"], "to": ["c1"] }
  ],
  "ecomaps": [
    { "from": "c1", "to": "p1", "line": "strong", "direction": "to_from", "note": "毎日・主介護" },
    { "from": "p1", "to": "c1", "line": "normal", "direction": "both", "note": "電話" },
    { "from": "c1", "to": "p2", "line": "conflict", "direction": "from_to", "intensity": "low", "note": "葛藤" }
  ]
}
```

模式図（実際の SVG では人物の位置を自動計算します）:

```text
       □× 夫 ───── ○◎ 本人
              │        ╲（strong・毎日・主介護）
     .-~-~-~-~┼-~-~-~-~-.
    (          │           ○★ 長女  )
    (     ○ 長女           55歳 / 主)
     `-~-~-~-~-~-~-~-~-~-'
  凡例（エコマップ）: 強い関係 / 通常の関係 / 弱い関係 / ストレス・対立 / 葛藤 / 虐待
```

`□` は男性、`○` は女性、`◎` は本人を示す二重枠、`×` は死亡記号（`death_mark: cross` の既定）の模式表現です。`★` は人物図形の右肩に表示するキーパーソン記号、図形内の `長女` は `kinship`、図形外の `55歳 / 主` は補足情報です。曲線の囲みは同居世帯を表し、`fill` で塗りつぶしを指定できます。エコマップの線は人物間を曲線で結び、`note` は線沿いに表示されます。

## 8. 旧記法からの変更点

DSL の版数は v1 のままとし、共有 URL のハッシュも `#v1:` 形式を維持します。ただし旧来の行指向記法は受け付けず、以下の構造化記法に置き換えました。

| 旧記法 | 新記法 |
| --- | --- |
| `p1: { sex: F, age: 84, self: true, label: "本人" }` | 同左（YAML のフロー形式） |
| `deceased: true`（斜線固定） | `deceased: true` ＋ `death_mark: cross`（既定）／ `black` |
| `label` に続柄・疾患を埋め込み | `kinship` / `condition` / `residence` に分離 |
| `p2 --(married:1962, deceased)--> p1` | `- { type: married, from: [p2], to: [p1], note: "1962" }` |
| `p1, p2 -> [c1, c2]` | `- { type: parent, from: [p1, p2], to: [c1, c2] }` |
| `c2 -.(conflict:low).-> c1` | `ecomaps` に `{ from: c2, to: c1, line: conflict, direction: from_to, intensity: low }` |
| エコマップの表現なし | `ecomaps` に `from`, `to`, `line`, `direction`, `intensity`, `note` を記述 |

旧記法で作られた共有 URL は、本文が新構文として解釈されないため復元できません。
