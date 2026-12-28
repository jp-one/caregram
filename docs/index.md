# Caregram ドキュメント

Caregram は、ケアマネジメント向けのジェノグラムを DSL から作成し、SVG として表示・出力する静的 Web アプリケーションです。

## 仕様書

[Caregram 仕様書](specification.md)では、機能、データ形式、描画、共有、公開に関する仕様を説明します。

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
