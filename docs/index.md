# Caregram ドキュメント

Caregram は、ケアマネジメント向けのジェノグラムを DSL から作成し、SVG として表示・出力する静的 Web アプリケーションです。

## 仕様

- [Caregram DSL](dsl.md): データ形式と人物・世帯・関係の記法
- [Caregram ツール](tools.md): エディター、描画、共有、SVG・PNG・EMF 出力
- [開発の経緯と設計の背景](design-background.md): 要件定義書をもとにした開発経緯と、参照する三つの知識体系

HL7 FHIR のリソースと Caregram DSL の概念上の対応は、[FHIR 対応の解説書](fhir-mapping.md)を参照してください。

仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下で利用できます。

## Web アプリ

GitHub Pages で公開されるアプリから、DSL を編集して図を作成できます。

- [Caregram アプリ](https://jp-one.github.io/caregram/)
- [Caregram ドキュメント](https://jp-one.github.io/caregram/docs/)

## ローカルでドキュメントを閲覧

Python を用意し、リポジトリのルートで MkDocs を起動します。

```bash
python -m pip install mkdocs-material
mkdocs serve
```

ブラウザで `http://127.0.0.1:8000/` を開きます。
