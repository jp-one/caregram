# Caregram DSL と HL7 FHIR の概念上の対応

この解説書では、Caregram DSL の人物・関係・介護ロールを HL7 FHIR の `RelatedPerson` と `FamilyMemberHistory` に照らして説明します。FHIR は医療情報を交換するためのリソース、参照、データ型、コード体系などを定めますが、Caregram はその一部の概念を項目設計の参考にしているだけです。ここで示すのは概念上の比較であり、Caregram が FHIR リソースを実装・出力するという意味ではありません。

Caregram が参照するジェノグラム慣行・GEDCOM・FHIR の選択理由と、要件定義書に記録された開発経緯は[開発の経緯と設計の背景](design-background.md)を、DSL の構文は[DSL 仕様](dsl.md)、描画と出力の仕様は[ツール仕様](tools.md)を参照してください。

## 1. 対応づけの考え方

Caregram は、医療・福祉ジェノグラムとエコマップをブラウザで描くため、人物と関係を ID で結ぶ DSL として定義されています。FHIR は医療情報を交換するためのリソースや参照、コード体系を定めています。目的とデータ構造が異なるため、Caregram の各項目は FHIR 要素に一対一で置き換えられるとは限りません。

| Caregram の要素 | FHIR で関連する概念 | 対応範囲と差分 |
| --- | --- | --- |
| `persons` の人物 ID | `RelatedPerson` 等のリソース ID・参照という考え方 | DSL 内で人物を定義・参照します。FHIR のリソース ID や参照 URL ではなく、患者リソースとの参照関係もありません |
| `sex` | `FamilyMemberHistory.sex` 等の性別情報 | `M` / `F` / `U` は Caregram の図形を選ぶ値です。FHIR の値や意味体系との同一性は保証せず、性自認を包括的に表す項目でもありません |
| `age`、`deceased`、`died_age` | 家族歴で扱う年齢・死亡情報 | 図中の年齢や死亡表示に必要な値に限っています。FHIR の `Age` や `deceased[x]` 等を完全に表現するものではありません |
| `relations` | `RelatedPerson.relationship`、`FamilyMemberHistory.relationship` | 続柄に関係する概念を参考にしつつ、親子・婚姻などを人物 ID 間の DSL 固有の関係として描きます。FHIR の `CodeableConcept` や用語コードには変換しません |
| `ecomaps` | 直接対応する FHIR 要素なし | 人物間の関わりの強さ・ストレス・葛藤・虐待・支援の向きを表す図示用の補足線です。FHIR の関係や支援計画のリソースには変換しません |
| `kinship`、`condition`、`residence`、`death_mark` | 家族歴・状態に関する概念の参考 | 図の補足表示や死亡記号を選ぶための自由文字列・値です。FHIR のコード体系や構造化データではありません |
| `role` | 患者に関連する人の役割を整理する考え方 | `care_main` / `care_sub` は「主」「副」の補足、`KP` はキーパーソン記号として表示します。これらは Caregram の任意のラベルであり、FHIR 標準コードへの対応付けや検証はありません |
| `households` | 直接対応する単一の FHIR 要素なし | 同居する人物を囲む図形を描画します。世帯枠自体は FHIR リソースとしての世帯やグループではありません |
| 関係線、エコマップ線、本人の二重枠、配置 | FHIR のリソース要素ではない表示上の情報 | ジェノグラム・エコマップの表現慣行に基づく描画です。FHIR データから図を生成する機能はありません |

## 2. `RelatedPerson` と `FamilyMemberHistory`

`RelatedPerson` は患者と関係する人物を表すリソースで、患者との関係などを記述します。Caregram の人物・介護者の記述と重なる概念はありますが、Caregram の人物定義をそのまま `RelatedPerson` として扱うことはできません。たとえば、`role: [KP, care_main]` はキーパーソン記号と「主」のラベルとして図に表示する値です。FHIR の `relationship` に使うコードや、FHIR 標準の介護者ロールコードを表すとは限りません。

`FamilyMemberHistory` は患者の家族歴を記録するリソースです。家族との続柄や性別、年齢、死亡状態など、Caregram の人物属性と重なる情報を扱います。一方、Caregram の目的は家族歴記録に限らず、同居枠や婚姻・別居なども含む関係図の描画です。そのため、ジェノグラム全体を `FamilyMemberHistory` の単一リソースとして表すことは想定していません。

## 3. 対象外と相互運用性

Caregram は、特定の FHIR バージョンへの準拠を宣言していません。詳細な用語コード、プロファイル、拡張、参照 URL、FHIR の履歴管理を扱わず、FHIR JSON/XML の読み込み・書き出し、FHIR サーバーとの通信、適合性検証も行いません。FHIR と連携するには、対象とする FHIR バージョンやプロファイル、用語コードへの対応と変換規則を別途定義する必要があります。

GEDCOM の `INDI`（個人）・`FAM`（家族単位）も、ID 参照構造の比較対象にはなりますが、Caregram は GEDCOM の形式やタグ体系を実装していません。
