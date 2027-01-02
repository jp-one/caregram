# Caregram

Privacy-first genogram in Caregram 記述言語 & static SVG renderer for care management.

## 公開サイト
- [Caregram アプリ](https://jp-one.github.io/caregram/)
- [Caregram ドキュメント](https://jp-one.github.io/caregram/docs/)

## 特徴
- **完全静的（GitHub Pages対応）**: サーバー送信なし。ブラウザ内のみでパース・SVG描画を行います。
- **YAML / JSON 入力**: 標準 YAML 1.2 を主形式、JSON を副形式として、ジェノグラムとエコマップを1枚の図に描画します。`render.image` で `png`（等倍）/ `svg` を指定できます。`meta.anonymized` が `false` の場合は未匿名化の警告を表示します。
- **URLハッシュ共有**: `CompressionStream('deflate-raw')` + base64url で `#v1:...` に圧縮・埋め込み。
- **共有API（Vercel Functions）**: `/api?d=v1:...&format=dsl|svg|png` で記述言語 / SVG / PNG を返却。
- **Viewerモード**: `?view=only#v1:...` でエディタを隠して図のみ表示。
- **帳票向け出力**: `render.image`（`png` 等倍 / `svg`、既定 `png`）に従ったプレビュー、MHT（共有URLリンク＋画像埋め込み）に対応。未匿名化時は保存前と MHT 内に警告を表示。
- **AI 相談向けコンテキスト**: Chrome の「Gemini に相談」がページ内容として読めるよう、AI 向けの記述言語仕様を画面に見えない形でページ内に埋め込みます。同じ内容は [AI向け記述言語ガイド](docs/ai-dsl-guide.md) にも掲載しています。
- **クリップボードから全文貼り付け**: 記述言語の見出し右端のアイコンで、AI が生成した記述内容をクリップボードから検証して全文置換できます。

## 使い方
1. エディターのサンプルを参考に Caregram 記述言語（YAML / JSON）を入力すると、プレビューが自動更新されます。
2. 描画に成功した記述言語とエディター／プレビューの区切り位置はブラウザ内のローカルデータベース（IndexedDB）に自動保存され、リロード後も前回の状態を表示します。
3. **リセット**で保存済みの記述言語と区切り位置を初期状態に戻せます。
4. **ファイル保存**では、共有URLへのリンクと `render.image` に従った画像を含む単一 MHT ファイルを保存できます。
5. Chrome の「Gemini に相談」でケースを相談して記述言語を提案してもらい、生成されたコードブロックをコピーして記述言語の見出し右端の貼り付けアイコンを押すと、全文を置き換えられます。AI 向けの仕様と出力ルールはページ内の非表示コンテキストとして渡されます。ページを共有すると編集中の記述言語も Google に送られるため、相談前に個人情報を匿名化してください。

## 仕様書
- [Caregram 記述言語仕様](docs/dsl.md)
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
プロジェクトルートの [opencode.jsonc](opencode.jsonc) で、ローカル Ollama（`http://host.docker.internal:11434/v1`）を優先し、クラウド無料枠は必要なときだけ使う構成を設定しています（旧 `opencode.json` は使用しません）。`hybrid` と通常のサブエージェントはローカル LLM を使い、クラウド無料枠は `plan` / `tuner` の手動実行と、品質劣化時に `tuner` が提案する明示的エスカレーションに限定します。詳しい運用規約は [.opencode/hybrid-ollama-policy.md](.opencode/hybrid-ollama-policy.md) を参照してください。

1. ホスト側で Ollama を起動し、利用するモデル（既定: `qwen3.5:9b`）を取得します。
2. Dev Container 内で VS Code タスクまたはターミナルから OpenCode を起動します（クラウド無料枠モデルの同期も同時に行いたい場合は `OpenCode: Start Hybrid (Sync -> Run)` を選択）。同期スクリプトが更新するのは `plan` / `tuner` のクラウド枠のみで、ローカル担当は `ollama/qwen3.5:9b` に固定されます。
   ```sh
   node .opencode/scripts/sync-free-model.mjs
   opencode
   ```
   - 設定を変更してバックグラウンドサービスに反映したい場合は `opencode reload` を実行します。
   - 候補モデルの確認（画像入力対応のチェック含む）は `node .opencode/scripts/sync-free-model.mjs --list`、事前確認は `--dry-run` が使えます。
   - モデル使用状況の集計は `node .opencode/scripts/collect-model-usage.mjs --days 7`、または VS Code タスク `OpenCode: Model Usage Summary` で取得できます（プロンプトやファイル内容は含みません）。結果を `usage-analyst` に渡して要約します。

#### `tuner`（設定・モデル・プロジェクト適合）
- 既定モードは `hybrid` ですが、初回やプロジェクト構成が変わったときは先に `tuner` を実行しておくと、リポジトリ内容と AI モデル構成をまとめて整えられます。
- プロジェクト構成の確認・質問・提案と、AI モデル構成の診断・調整を一連のフローで担当します。
- `collect-model-usage.mjs` の集計を `usage-analyst` に要約させ、実際のモデル使用状況を確認してから調整します。
- ローカルモデルで品質が悪い場合は `hybrid` から `tuner` へ相談し、**クラウドとローカルのどちらを使うべきかを都度比較して提案**します。承認なしにクラウド無料枠へフォールバックしません。
- **VS Code タスク / 対話で使う場合**: タスク `OpenCode: Run Tuner` を実行すると、`tuner` が対話モード（`opencode mini`）で「プロジェクトに合わせてチューニングして」を開始します。
  ```sh
  opencode mini --agent tuner --prompt "プロジェクトに合わせてチューニングして"
  ```
  - 通常の `opencode` 画面から `Tab` キーで `tuner` を選んで依頼することもできます。
  - 現在のリポジトリ内容と設定にズレがある場合は、開発環境・言語・コマンド・画像・ドキュメント・リリース先・変更範囲を確認して質問・提案します。
- **モデル調整のみ非対話で実行する場合**:
  ```sh
  opencode run --agent tuner "AIモデルをチューニングして"
  ```
- 変更前には自動で `opencode.jsonc.bak` を作成します。設定を元に戻す場合は `cp opencode.jsonc.bak opencode.jsonc` を実行してください。
- `ollama pull` / `ollama rm` は自動実行されません。実在の個人情報・患者識別情報や機密情報を含む文書・画像はクラウドモデルへ送らないでください（画像検証は `docs/genogram-examples/images/` の公開・匿名化済みサンプルのみ使用）。

#### `hybrid`（既定の開発モード）
- 起動時の既定エージェント（`default_agent: "hybrid"`）で、本体も `ollama/qwen3.5:9b` を使います。OpenCode 標準の `build` は上書きせず残しているため、`Tab` キーで切り替えられます。
- 設計、TypeScript の複数ファイル跨ぎ修正、Vite / esbuild ビルド、MkDocs / GitHub Pages / Vercel の整合確認、最終差分確認と検証（`npm test` / `npm run build` / 必要時 `mkdocs build --strict`）を担当します。
- 用途に応じてサブエージェントへ委譲します。いずれもローカル Ollama を既定にします。
  - `explore`（Ollama）: 3ファイル以上の検索・構造把握（読み取り専用）
  - `worker-fast`（Ollama）: 単体テスト雛形・コメント・Markdown 整形・局所修正
  - `vision-dsl`（Ollama・画像対応）: 公開・匿名化済み PNG サンプル画像からの Caregram 記述言語（YAML v1）下書き抽出
  - `reviewer`（Ollama・任意・確認後のみ実行）: 差分レビュー（`Critical` / `Warn` / `Info`）
  - `usage-analyst`（Ollama）: モデル使用状況の集計 JSON から要約とチューニング候補を作成
- ローカルモデルで品質不足（テスト失敗の繰り返し、誤修正、出力崩れ、判断不能）が続く場合は、再試行を重ねず `tuner` へ渡す依頼文を提示します。クラウドを使うかローカルを使うかは、その都度 `tuner` が理由付きで提案します。
- 編集せずに設計・方針整理だけ行いたい場合は `Tab` キーで `plan` に切り替えてください。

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
- [Caregram 記述言語仕様](docs/dsl.md)と[ツール仕様](docs/tools.md)は [Creative Commons Attribution 4.0 International](docs/LICENSE-CC-BY-4.0)（CC BY 4.0）の下で利用できます。

## リポジトリ・開発者
- リポジトリ: https://github.com/jp-one/caregram
- 開発者: https://github.com/jp-one
