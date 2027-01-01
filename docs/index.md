# Caregram ドキュメント

Caregram は、ケアマネジメント向けのジェノグラムとエコマップを DSL から作成し、SVG として表示・出力する静的 Web アプリケーションです。

## 仕様

- [Caregram DSL](dsl.md): YAML / JSON のデータ形式と人物・世帯・ジェノグラム関係・エコマップ関係の記法
- [人物レイアウトの設計](layout-design.md): 人物配置の決定順序・絶対条件・具体例・実装との対応（補足資料）
- [Caregram ツール](tools.md): エディター、描画、共有、SVG・PNG・MHT 出力
- [開発の経緯と設計の背景](design-background.md): 要件定義書をもとにした開発経緯と、参照する三つの知識体系

HL7 FHIR のリソースと Caregram DSL の概念上の対応は、[FHIR 対応の解説書](fhir-mapping.md)を参照してください。

仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下で利用できます。

## 参考資料

- [Vercel への接続・デプロイ手順](vercel-deploy.md): 共有 API（`api/index.js`）を API 専用の Vercel プロジェクト（既定: `caregram`）に接続・公開する手順
- [日本の医療・福祉分野におけるジェノグラム事例 100件](genogram-examples/index.md)
- [ジェノグラムの書き方・事例集 参照先リンク集](genogram-examples/genogram_links.md)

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
