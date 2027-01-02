# OpenCode ハイブリッド運用規約（Caregram / 無料枠クラウド × Ollama 半固定）

本ドキュメントは、Caregram リポジトリにおける OpenCode v2 の「無料枠クラウド（動的） × Ollama（半固定）」ハイブリッド構成の運用規約です。
設定の正本は **`opencode.jsonc`** のみとし（旧 `opencode.json` は併用しない）、ルート `AGENTS.md` の規約を最優先とした上で本規約を適用します。

---

## 1. 環境前提とモデル運用方針

| 項目 | 前提・方針 |
| --- | --- |
| エディタ | VS Code（統合ターミナルから OpenCode を実行） |
| ハードウェア | Intel Iris（内蔵GPU） / RAM 32GB |
| 対象スタック | **TypeScript**（`src/`・`api-src/`・`tests/`）、**Vite**（`base: "/caregram/"`）、**esbuild**（`api/index.js`）、**MkDocs**（`mkdocs-material` / `mkdocs.yml` / `docs/`）、**GitHub Pages**（`.github/workflows/deploy.yml`）、**Vercel**（`vercel.json`） |
| ビルド・検証 | `npm test`（`tsx --test tests/*.test.ts`）、`npm run build`（`tsc && tsc -p tsconfig.api.json && npm run build:api && vite build`）、`mkdocs build --strict` |
| 起動時の既定モード | `default_agent: "hybrid"`（`build` は OpenCode 標準のまま未上書きで保持し、`Tab` 等で切り替え可能） |
| クラウド無料枠（テキスト/コード） | `DYNAMIC_FREE_PRIMARY` → `hybrid` / `plan` / `reviewer` / `tuner` に動的反映 |
| クラウド無料枠（画像→DSL） | `DYNAMIC_FREE_VISION` → `vision-dsl` に動的反映。**モデル名（例: `-vl-`）では判断せず、OpenCode カタログの `capabilities.input` に `image/png` または `image` を含むことを必ず確認**（例: `opencode/nemotron-3.5-super-vl-free` はカタログ上 `text` のみの非対応） |
| Ollama ローカルモデル | `explore` / `worker-fast` に `ollama/qwen3.5:9b` を単一常駐で半固定（`vision`・`tools`・`thinking` 対応）。**勝手な `ollama pull` / `ollama rm` は絶対に行わない** |
| Ollama 接続先 | `opencode.jsonc` の `providers.ollama.settings.baseURL`（`http://host.docker.internal:11434/v1`）を保持 |

### Intel Iris / RAM 32GB 制約

- **多重常駐の回避**: Ollama モデルは原則として 1 モデルのみ常駐させる。`explore` と `worker-fast` の両方に **`ollama/qwen3.5:9b`**（約 6.6GB / Q4_K_M / `completion,vision,tools,thinking` / 262k ctx）を共有割り当てし、切り替え時の再ロードを防ぐ。
  - 参考: `qwen2.5-coder:7b` は本環境の OpenCode 委譲スモークテストで `tool_calls` を返さなかったため不採用。
- **長文コンテキストの回避**: Ollama へ渡す入力は「対象ファイル（必要な行範囲）」「エラー抜粋」「要約」に絞る。長文ログやリポジトリ全体をそのまま渡さない。
- **Embedding 専用モデル・大型モデルの除外**: `nomic-embed-text:latest` / `bge-m3:latest` はエージェント用途に使用しない。`phi4:14b` は `tools` 非対応のため回避する。`gpt-oss:20b` / `devstral-small-2:latest`（約 15.2GB）/ `qwen3:30b-a3b`（約 18.6GB）はメモリ圧迫・応答遅延が大きいため通常時は使用しない。
- **代替 Ollama 候補（`tuner` 調整時のみ検討）**:
  - 速度優先（軽量探索）: `ollama/qwen2.5:3b`（約 1.9GB / `tools` 対応、画像非対応）
  - ローカル画像対応バランス: `ollama/qwen3.5:9b`（約 6.6GB / 既定）、`ollama/gemma4:e4b`（約 6.6GB / `vision,tools,audio`）、`ollama/gemma4:12b`（約 8.0GB / `vision,tools,audio`）
  - 画像抽出専用（軽量〜中量・`explore` / `worker-fast` には割り当てない）: `ollama/granite3.2-vision:2b`（約 2.4GB / `vision,tools` 対応）、`ollama/minicpm-v:8b`（約 5.5GB / `vision` のみ）、`ollama/qwen2.5vl:7b`（約 6.0GB / `vision` のみ）。いずれも画像→DSL 抽出精度は未検証のため、採用時は `docs/genogram-examples/images/ex-001.png` で `vision-dsl` による検証を行う
  - 実装精度優先（テキストのみ）: `ollama/qwen2.5-coder:14b`（約 9.0GB / `tools` 対応）

### 画像→Caregram DSL の実測メモ（2027-01-02 時点）

`docs/genogram-examples/images/ex-001.png`（363×384 RGB）で検証した結果：

| モデル | 区分 | 結果 |
| --- | --- | --- |
| `opencode/deepseek-v4.1-flash-free` | クラウド無料枠 | `input` に `image/png` あり。記号・日本語ラベル・同居破線枠（母＋子）まで正確に抽出（長文参照を重ねると無料枠上限に達しやすいため `vision-dsl` は 1 ターン抽出を基本とする） |
| `opencode/mimo-v2.6-flash-free` | クラウド無料枠 | `input` に `image/png` あり。記号・日本語ラベル・同居破線枠の除外対象（父を除外）まで正確に抽出。`deepseek-v4.1-flash-free` の代替候補 |
| `opencode/nemotron-3.5-super-vl-free` | クラウド無料枠 | 名前は `-vl-` だがカタログ上 `input: ["text"]`。画像入力拒否（`vision-dsl` に不採用） |
| `ollama/qwen3.5:9b` | ローカル | 約 37 秒（コールドロード込み）。日本語ラベル・離婚斜線は良好、破線枠の対象範囲は要目視確認（オフライン/フォールバック用途） |

### 無料枠モデルの動的更新

- OpenCode の設定スキーマ（`provider/model` 形式）を満たすため、`.opencode/scripts/sync-free-model.mjs` で `opencode.jsonc` のコメント・書式を保持したまま `DYNAMIC_FREE_PRIMARY` と `DYNAMIC_FREE_VISION` を更新します。
- 主なコマンド:
  - 候補一覧（画像対応ラベル付き）: `node .opencode/scripts/sync-free-model.mjs --list`
  - 事前確認: `node .opencode/scripts/sync-free-model.mjs --dry-run`
  - 更新実行: `node .opencode/scripts/sync-free-model.mjs`
  - 個別指定: `node .opencode/scripts/sync-free-model.mjs --model <id> --vision-model <id>`
  - カタログ参照スキップ（オフライン）: `node .opencode/scripts/sync-free-model.mjs --no-catalog --dry-run`

---

## 2. エージェント役割分担と委譲ルール

| エージェント | 種別 / モデル | 主な役割 | `edit` | `shell` |
| --- | --- | --- | --- | --- |
| `hybrid` | primary（既定） / `DYNAMIC_FREE_PRIMARY` | ハイブリッド司令塔。TypeScript 跨ぎ修正・Vite/esbuild ビルド・MkDocs / GitHub Pages / Vercel 整合・結果統合・最終 diff 確認 | `allow` | `allow` |
| `plan` | primary / `DYNAMIC_FREE_PRIMARY` | 編集なしでの方針設計・タスク分解・影響範囲整理 | `deny` | `deny` |
| `explore` | subagent / `ollama/qwen3.5:9b` | 3 ファイル以上の TS / MD / YAML 検索・構造把握・影響範囲調査 | `deny` | `deny` |
| `worker-fast` | subagent / `ollama/qwen3.5:9b` | TypeScript 単体テスト雛形（`tests/*.test.ts`）・JSDoc/コメント・MkDocs Markdown 整形・局所修正 | `allow` | `allow` |
| `vision-dsl` | subagent / `DYNAMIC_FREE_VISION` | 公開・匿名化済みのジェノグラム/エコマップ PNG から Caregram DSL（YAML v1）下書き＋曖昧点を抽出 | `deny` | `deny` |
| `reviewer` | subagent / `DYNAMIC_FREE_PRIMARY` | 任意実行の差分レビュー（ユーザー確認後にのみ実行） | `deny` | `allow` |
| `tuner` | primary / `DYNAMIC_FREE_PRIMARY` | `opencode.jsonc` 診断・プロジェクト適合（調査・質問・提案・更新）・無料枠（テキスト＆画像対応）再選定・スモークテスト・ロールバック判断 | `allow` | `allow` |

> **OpenCode v2 スキーマ補足**: `opencode.jsonc` では非推奨の `agent` / `prompt` / `permission`（`bash`）や `mode` ではなく、v2 正式キーの `default_agent` / `agents` / `system` / `permissions`（`{ action, resource, effect }`、シェル操作は `action: "shell"`）を使用します。`build` は OpenCode 標準のまま未上書きとし、`hybrid` を既定モード（`default_agent: "hybrid"`）として追加しています。

### 委譲ルール

- **3 ファイル以上の調査** → `explore` へ絞り込んだクエリで委譲する。
- **小さな定型作業**（テスト雛形・コメント・MkDocs Markdown 整形・局所修正） → `worker-fast` へ対象ファイルを絞って委譲する。
- **ジェノグラム / エコマップ PNG → Caregram DSL 下書き** → `vision-dsl` へ公開・匿名化済み画像パスと参照すべき仕様（`docs/dsl.md` / `src/sample.ts`）を渡して委譲し、返された YAML の保存・パース確認・`npm test` 実行は `hybrid` が行う。
- **重要コア・跨ぎ変更**（`src/parser.ts`・`src/layout.ts`・`src/geometry.ts`・`src/renderer.ts`・`api-src/share.ts`、`vercel.json`・`.github/workflows/deploy.yml`・`mkdocs.yml` の構造変更） → `hybrid` が担当する。
- **フォールバック規約**: Ollama 側でタイムアウト・tool call 失敗・出力崩れが起きた場合は再試行せず `hybrid` が引き継ぐ。クラウド画像モデルで画像入力拒否・障害が起きた場合は、匿名化済み画像に限り `ollama/qwen3.5:9b` を暫定利用するかユーザーへ報告する。

---

## 3. `reviewer` の運用ルール（任意・確認制）

- 原則として **自動実行しない**。
- 作業完了時に以下のいずれかに該当する場合のみ、実行するかどうかをユーザーに短く確認する（軽微な修正では打診自体を省略する）：
  1. TypeScript の複数ファイル跨ぎ変更（特に `src/parser.ts`・`src/layout.ts`・`src/geometry.ts`・`src/renderer.ts`）
  2. Caregram DSL 仕様・共有 API 契約（`api-src/share.ts`）・`vercel.json`・`.github/workflows/deploy.yml`・`mkdocs.yml` の変更
  3. 認証・外部通信・秘密情報・権限・画像プライバシーに関する変更
  4. `worker-fast` による実装・テスト追加、または `vision-dsl` による大量 DSL 生成結果の取り込み
- ユーザーが明示的に指示した場合（または `@reviewer` を指定した場合）のみ実行する。
- レビュー指摘は `Critical`（必須）/ `Warn`（推奨）/ `Info`（任意）の 3 区分で返す。

---

## 4. `tuner` の運用・実行手順

`tuner` はモードを分けず、**プロジェクト適合** と **AI モデル調整** を以下の一連のフローで担当する。

1. **現状・プロジェクト確認（読み取りのみ）**
   - リポジトリのトップ構成および設定・規約ファイル（例: `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `tsconfig*.json`, `vite.config.*`, `mkdocs.yml`, `README.md`, `AGENTS.md`, `.devcontainer/`, `.github/workflows/`, `vercel.json`, `netlify.toml`, `Dockerfile`, `.opencode/`, `.vscode/tasks.json`, 画像・ドキュメントディレクトリ等）を読み取る（3 ファイル以上の探索は必要に応じて `explore` へ絞り込んで委譲してよい）
   - `opencode.jsonc` を正本として読み込む（不要な `opencode.json` が残っている場合は警告）
   - `ollama list`（コンテナ環境では `curl -sS http://host.docker.internal:11434/api/tags`）で `capabilities`（`vision`・`tools`）とサイズを確認
   - `ollama ps`（同 `curl -sS http://host.docker.internal:11434/api/ps`）で常駐モデル数を確認（原則 1 以下）
   - `opencode models`（必要時 `--standalone`）と OpenCode カタログ（`https://models.opencode.ai/experimental/v2.0/api.json?type=chat,image`）を照合し、テキスト＆画像（`image/png` または `image`）の無料枠候補を確認する（`-vl-` の名称だけで判定しない）
2. **差分整理と質問・提案**
   - 現在の `opencode.jsonc`（`tuner` や他エージェントの記述・スモークテスト対象）と実際のプロジェクト内容を比較し、ズレや未確定事項がある場合（特に「プロジェクトに合わせたチューナーにして」等の指示や対話実行時）は、編集前に以下を簡潔に質問・提案して回答・承認を得る：
     - **開発環境・制約**: OS / DevContainer / エディタ、Ollama 接続先・GPU/RAM 制約
     - **言語・フレームワーク・主要コマンド**: 対象ディレクトリ、ビルド / テスト / Lint コマンド
     - **画像・マルチメディアの有無**: vision サブエージェントの要否、スモークテストに使える公開・匿名化済みサンプル画像の有無、プライバシー制約
     - **ドキュメントの有無**: 配置・形式・厳格ビルド / Lint コマンド
     - **リリース先・CI/CD**: 公開先、ビルド / デプロイ確認項目、破壊的変更チェック観点
     - **変更スコープ**: `tuner` のみ更新するか、他エージェント・`.opencode/hybrid-ollama-policy.md`・`.opencode/scripts/sync-free-model.mjs`・`.vscode/tasks.json` も合わせて更新するか
   - 「AIモデルをチューニングして」等でモデル調整のみを求められた場合や、非対話実行・設定上のズレがない場合は確認待ちで止まらず 3 へ進み、プロジェクト設定のズレに気づいた場合は完了報告に簡潔な提案を添える
3. **バックアップと更新**
   - 変更前に必ず `opencode.jsonc.bak` を作成する（`cp opencode.jsonc opencode.jsonc.bak`）
   - プロジェクト設定の変更はユーザー承認済みの範囲に限定し、モデル調整は問題点を **3 つ以内**・1 回につき **1〜2 項目のみ** に絞る（`DYNAMIC_FREE_PRIMARY` / `DYNAMIC_FREE_VISION` 割り当て、Ollama 割り当て、`description`、権限、コンテキスト抑制、`steps` 上限）
   - OpenCode v2 スキーマ・JSONC コメント保持のため、モデル更新は `.opencode/scripts/sync-free-model.mjs` を使用する
4. **スモークテスト**
   - 設定検証: JSONC パース・v2 スキーマ・`opencode --standalone debug agents`・`opencode.json` 非残存確認
   - 同期検証: `node .opencode/scripts/sync-free-model.mjs --dry-run`（スクリプト存在時）
   - プロジェクト健全性: 現在のプロジェクトに応じた確認コマンド（Caregram では `npm test`、ビルド・ドキュメント設定に影響がある場合は `npm run build` と `mkdocs build --strict`）
   - 委譲検証: `explore`（検索）と `worker-fast`（軽量タスク・`tool_calls`）を 1 回確認
   - 画像検証: 画像対応が必要な場合のみ、公開・匿名化済みサンプル画像（Caregram では `docs/genogram-examples/images/ex-001.png`）で vision の画像入力可否（拒否メッセージを弾くこと）と抽出結果・構文を検証
5. **結果評価・ロールバック・報告・履歴記録**
   - 失敗または劣化が見られた場合は、直前候補または `opencode.jsonc.bak` へロールバックする
   - 完了時に以下を簡潔に報告する：
     - プロジェクト適合状況（および未適用の提案があればその要点）
     - 採用した `DYNAMIC_FREE_PRIMARY` / `DYNAMIC_FREE_VISION` モデル ID（カタログ画像対応ステータス付き）
     - Ollama 割り当て（`explore` / `worker-fast`、常駐数、ローカル画像代替）
     - 検証結果（JSONC・同期・テスト・委譲・画像検証）
     - ロールバック手順
   - 設定・規約を変更した場合は、リポジトリの作業履歴規約（例: ルート `AGENTS.md` の `npm run agent:log`）に従って記録する

---

## 5. 安全・プライバシー・Git 管理ルール

- ルート `AGENTS.md` の規約を最優先し、依頼範囲外の変更は行わない。
- `ollama pull` / `ollama rm` を自動実行しない。新規モデルの導入が必要な場合は提案にとどめる。
- 秘密情報・API キー・トークン・`.env` の内容や、**実在の患者・利用者識別情報を含む文書・画像** を設定ファイル・作業履歴・Ollama・クラウドモデルへ絶対に含めない（画像スモークテストは `docs/genogram-examples/images/` の公開・匿名化済み図のみ使用）。
- `opencode.jsonc.bak`（および旧 `opencode.json.bak`）は `.gitignore` で除外する。
- 設定を元に戻す場合は以下で復元する：
  ```sh
  cp opencode.jsonc.bak opencode.jsonc
  ```
