# Caregram DSL と HL7 FHIR の概念上の対応

この解説書では、Caregram DSL の人物・関係・介護ロールを HL7 FHIR の `RelatedPerson` と `FamilyMemberHistory` に照らして説明します。ここで示すのは概念上の対応であり、Caregram が FHIR リソースを実装・出力するという意味ではありません。Caregram の構文は[DSL 仕様](dsl.md)、描画とツールの仕様は[ツール仕様](tools.md)を参照してください。

## 1. 対応づけの考え方

Caregram は、医療・福祉ジェノグラムをブラウザで描くため、人物と関係を ID で結ぶ DSL として定義されています。FHIR は医療情報を交換するためのリソースや参照、コード体系を定めています。目的とデータ構造が異なるため、Caregram の各項目は FHIR 要素に一対一で置き換えられるとは限りません。

| Caregram の要素 | FHIR で関連する概念 | 対応範囲と差分 |
| --- | --- | --- |
| `persons` の人物 ID | `RelatedPerson` などのリソース ID と参照 | DSL 内で人物を定義・参照します。FHIR のリソース ID や参照 URL ではありません |
| `sex` | `FamilyMemberHistory.sex` などの性別情報 | `M` / `F` / `U` は図形記号を選ぶ値です。FHIR の性別コードやその意味・値体系との同一性は保証しません |
| `age`、`deceased`、`died_age` | `FamilyMemberHistory` の年齢・死亡情報 | 図中の年齢や死亡表示に必要な値に限っています。FHIR の年齢要素や死亡情報を完全に表すものではありません |
| `relations` | `RelatedPerson.relationship`、`FamilyMemberHistory.relationship` | 親子・婚姻などを人物 ID 間の関係として描きます。DSL 固有の記法であり、FHIR の `CodeableConcept` や用語コードには変換しません |
| `role` | `RelatedPerson` に関連する関係・役割の情報 | `care_main`、`care_sub`、`KP` などを図の補足として表示します。FHIR 標準コードとの対応付けやコード検証はありません |
| `households` | 直接対応する単一の FHIR 要素なし | 同居する人物を囲む図形を描画します。枠自体は FHIR リソースとしての世帯やグループを表しません |
| 関係線、本人の二重枠、配置 | FHIR のデータ要素ではない表示上の情報 | 医療・福祉ジェノグラムの表記です。FHIR データから図を生成する機能はありません |

## 2. `RelatedPerson` と `FamilyMemberHistory`

`RelatedPerson` は患者と関係する人物を表すリソースです。Caregram の人物・介護者の記述と重なる概念はありますが、Caregram の人物定義をそのまま `RelatedPerson` として扱うことはできません。たとえば、`role: [KP, care_main]` は図に表示する文字列であり、FHIR の関係コードや役割コードではありません。

`FamilyMemberHistory` は患者の家族歴を記録するリソースです。家族との続柄や性別、年齢、死亡情報など、Caregram の人物属性と重なる情報を含みます。一方、Caregram の目的は家族歴記録に限らず、同居枠や婚姻・別居なども含む関係図の描画です。そのため、ジェノグラム全体を `FamilyMemberHistory` の単一リソースとして表すことは想定していません。

## 3. 対象外と相互運用性

Caregram は、FHIR の詳細な用語コード、プロファイル、拡張、参照 URL、履歴管理を扱いません。また、FHIR JSON/XML の読み込み・書き出し、FHIR サーバーとの通信、FHIR 適合性検証も行いません。FHIR と連携するには、対象とする FHIR バージョンやプロファイル、用語コードへの対応を別途定義する必要があります。

GEDCOM の `INDI`（個人）・`FAM`（家族単位）も、ID 参照構造の比較対象にはなりますが、Caregram は GEDCOM の形式やタグ体系を実装していません。
