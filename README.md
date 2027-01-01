# Caregram

Privacy-first genogram DSL & static SVG renderer for care management.

## 公開サイト
- [Caregram アプリ](https://jp-one.github.io/caregram/)
- [Caregram ドキュメント](https://jp-one.github.io/caregram/docs/)

## 特徴
- **完全静的（GitHub Pages対応）**: サーバー送信なし。ブラウザ内のみでパース・SVG描画を行います。
- **YAML / JSON 入力**: 標準 YAML 1.2 を主形式、JSON を副形式として、ジェノグラムとエコマップを1枚の図に描画します。
- **URLハッシュ共有**: `CompressionStream('deflate-raw')` + base64url で `#v1:...` に圧縮・埋め込み。
- **共有API（Vercel Functions）**: `/api?d=v1:...&format=dsl|svg|png` で DSL / SVG / PNG を返却。
- **Viewerモード**: `?view=only#v1:...` でエディタを隠して図のみ表示。
- **帳票向け出力**: SVG / 高解像度PNG（2x） / MHT（共有URLリンク＋SVG）ダウンロード対応。

## 使い方
1. エディターのサンプルを参考に Caregram DSL（YAML / JSON）を入力すると、プレビューが自動更新されます。
2. 描画に成功した DSL とエディター／プレビューの区切り位置はブラウザ内のローカルデータベース（IndexedDB）に自動保存され、リロード後も前回の状態を表示します。
3. **リセット**で保存済みの DSL と区切り位置を初期状態に戻せます。
4. **ファイル保存**（共有URLへのリンクとSVGを含む単一 MHT ファイル）、**SVG保存**、または**PNG保存**で図をダウンロードできます。
5. **ドキュメント**は別タブで開きます。

## 仕様書
- [Caregram DSL 仕様](docs/dsl.md)
- [Caregram ツール仕様](docs/tools.md)
- Dev Container 外では MkDocs Material を `python -m pip install mkdocs-material` でインストールし、`mkdocs serve` でローカル閲覧できます
- GitHub Pages ではアプリと同じサイトの `/docs/` で閲覧できます

## 開発環境の起動（VS Code + Docker Compose）
### VS Code Dev Containers
1. 拡張機能 **Dev Containers** をインストール
2. このフォルダを VS Code で開く
3. コマンドパレットから `Dev Containers: Reopen in Container` を実行
4. **実行とデバッグ**から `Caregram: Vite + MkDocs` を選び、開始

アプリは `http://127.0.0.1:5173/caregram/`、仕様書は `http://127.0.0.1:8000/` で確認できます。個別に起動する場合は `Caregram: Vite` または `Caregram: MkDocs` を選択してください。

### OpenCode + Ollama
プロジェクトルートの `opencode.json` で Ollama を設定しています。ホスト側で Ollama を起動し、利用するモデルを取得してから Dev Container 内で OpenCode を起動してください。OpenCode が利用可能な Ollama モデルを自動検出します。

## AIエージェントの作業履歴
- Copilot、Antigravity、OpenCode は共通の [AGENTS.md](AGENTS.md) に従い、作業完了時に `.agents/history/` へ1件1ファイルで要約を記録します。
- 履歴にはJST日時とタイトルを見出しにし、概要に加えて具体的な変更内容も記載します。
- 手動で追加する場合: `npm run agent:log -- --agent opencode --title "タイトル" --request "依頼の要約" --result "結果の要約" --details "具体的な変更内容" --files "変更ファイル" --checks "実行した確認"`
- `--details` の複数行は変更点ごとの箇条書きになります。患者・利用者を特定できる情報、ケア内容、認証情報などは記録しないでください。

## ビルド・GitHub Pages 公開
- `npm run build` で `dist/` を生成
- GitHub リポジトリの **Settings > Pages > Source** を **GitHub Actions** に設定
- `main` ブランチへ push すると `.github/workflows/deploy.yml` により自動デプロイされます
- リポジトリ名が `caregram` 以外の場合は `vite.config.ts` の `base` を変更してください

## ライセンス
- ソースコードやツール類は [MIT License](LICENSE) の下で利用できます。
- [Caregram DSL 仕様](docs/dsl.md)と[ツール仕様](docs/tools.md)は [Creative Commons Attribution 4.0 International](docs/LICENSE-CC-BY-4.0)（CC BY 4.0）の下で利用できます。

## リポジトリ・開発者
- リポジトリ: https://github.com/jp-one/caregram
- 開発者: https://github.com/jp-one
