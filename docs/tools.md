# Caregram ツール

この仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下でライセンスされています。
著作権者: [jp-one](https://github.com/jp-one)。リポジトリ: <https://github.com/jp-one/caregram>

Caregram は、[Caregram DSL](dsl.md) からジェノグラムを作成するブラウザ内完結の静的 Web アプリケーションです。DSL の解析と描画はブラウザ内で行い、アプリケーションから外部サーバーへ送信しません。

## 1. エディターと描画

- DSL の入力内容を約 120 ms の間隔で解析し、プレビューを更新します。
- 初期表示ではサンプルデータを表示します。
- 描画結果には人物、世帯枠、親子・婚姻・離婚・別居・葛藤の関係を表示します。
- 人物数と世帯数、および描画・復元エラーをステータス欄に表示します。
- 親子関係に基づいて世代を配置し、婚姻・離婚・別居関係の人物は同じ世代に揃えます。
- 世代は上から下へ配置します。人物および世帯の位置は自動計算されます。
- 関係の端点として指定した ID が人物定義に存在しない場合、その端点を描画しません。
- 人物や関係の値に対する包括的な入力検証機能はありません。

## 2. 表示と出力

- Viewer 表示では DSL エディターを隠し、図のみを表示します。ボタンで編集表示に戻せます。
- SVG 保存では現在の描画結果を SVG 形式で保存します。
- PNG 保存では白背景の PNG を 2 倍の解像度で生成します。
- EMF 保存では現在の描画結果を Enhanced Metafile として生成し、ダウンロードします。

## 3. 共有 URL

- 共有 URL には DSL を `deflate-raw` で圧縮し、Base64 URL-safe 形式にした `#v1:<データ>` を付与します。
- `?view=only` を付けると、共有 URL を Viewer 表示で開けます。
- ハッシュのバージョンは `v1:` のみ対応します。
- ハッシュから DSL を復元できない場合はエラーを表示し、サンプルデータを表示します。
- 共有 URL のハッシュには DSL の内容が含まれます。URL を共有する前に個人を特定できる情報を匿名化してください。

## 4. Excel 2010 への挿入

Excel 2010 は SVG の直接挿入に対応しないため、エディターの「EMF保存」ボタンで EMF をダウンロードして挿入します。次のマクロを実行し、保存したファイルを選択します。図はアクティブセルの左上に配置されます。

```vb
Sub InsertCaregramEMF()
    Dim filePath As Variant

    filePath = Application.GetOpenFilename("Enhanced Metafile (*.emf),*.emf")
    If VarType(filePath) = vbBoolean Then Exit Sub

    ActiveSheet.Shapes.AddPicture _
        Filename:=CStr(filePath), _
        LinkToFile:=msoFalse, _
        SaveWithDocument:=msoTrue, _
        Left:=ActiveCell.Left, _
        Top:=ActiveCell.Top, _
        Width:=-1, _
        Height:=-1
End Sub
```

## 5. 技術・公開

- フロントエンドは TypeScript と Vite で構成します。
- GitHub Pages 向けに Vite のアプリをビルドし、同じ公開成果物の `/docs/` に MkDocs の静的サイトを配置します。
- ローカルでは `npm run dev` でアプリを、`mkdocs serve` で仕様書を確認できます。
