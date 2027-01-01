# OpenCode ハイブリッド運用規約（無料枠クラウド × Ollama 半固定）

本ドキュメントは、本リポジトリにおける OpenCode の「無料枠クラウド（動的） × Ollama（半固定）」ハイブリッド構成の運用規約です。
既存の `.opencode/AGENTS.md`（存在する場合）およびルート `AGENTS.md` の規約を最優先とし、本規約はその補助・モデル運用ルールとして適用します。

---

## 1. 環境前提とモデル運用方針

| 項目 | 前提・方針 |
| --- | --- |
| エディタ | VS Code（統合ターミナルから OpenCode を実行） |
| ハードウェア | Intel Iris（内蔵GPU） / RAM 32GB |
| 主な言語 | JavaScript, Python, Kotlin |
| クラウド無料枠モデル | `build` / `plan` / `tuner` / `reviewer` に割り当て。日次で変更される前提のため特定モデル ID を固定せず、論理プレースホルダー `DYNAMIC_FREE_PRIMARY`（実運用では `opencode.json` に現在有効な無料枠モデル ID を動的反映）で管理 |
| Ollama ローカルモデル | `explore` / `worker-fast` に半固定。既存の `ollama list`（コンテナ環境では `http://host.docker.internal:11434/api/tags`）の範囲内で割り当て、**勝手な `ollama pull` / `ollama rm` は絶対に行わない**（新規 pull 案がある場合は提案のみ） |
| Ollama 接続先 | `opencode.jsonc` の `providers.ollama.settings.baseURL`（`http://host.docker.internal:11434/v1`）を保持 |

### Intel Iris / RAM 32GB 制約

- **多重常駐の回避**: Ollama モデルは原則として 1 モデルのみ常駐させる。初期構成では `explore` と `worker-fast` の両方に `ollama/qwen2.5-coder:7b`（約 4.7GB / Q4_K_M / tool calling 対応）を共有割り当てし、切り替え時のモデル再ロードを防ぐ。
- **長文コンテキストの回避**: Ollama へ渡す入力は「対象ファイル（必要な行範囲）」「エラー抜粋」「要約」に絞る。長文ログやリポジトリ全体をそのまま渡さない。
- **Embedding 専用モデル・大型モデルの除外**: `nomic-embed-text:latest` / `bge-m3:latest` はエージェント用途に使用しない。`phi4:14b` は tool calling 非対応のため回避する。`gpt-oss:20b` / `devstral-small-2:latest` / `qwen3:30b-a3b` はメモリ圧迫・応答遅延が大きいため通常時は使用しない。
- **代替 Ollama 候補（`tuner` 調整時のみ検討）**:
  - 速度優先（軽量探索）: `ollama/qwen2.5:3b`（約 1.9GB / tools 対応）
  - 読解バランス優先: `ollama/qwen3.5:9b`（約 6.6GB / tools 対応）
  - 実装精度優先: `ollama/qwen2.5-coder:14b`（約 9.0GB / tools 対応）

### 無料枠クラウドモデルの動的更新

- `DYNAMIC_FREE_PRIMARY` は「その時点で利用可能な最適の無料枠クラウドモデル」を指す論理名です。
- OpenCode の設定スキーマ（`provider/model` 形式）を満たすため、`opencode.json` には `opencode models` で確認した有効な無料枠モデル ID を書き込み、`.opencode/scripts/sync-free-model.mjs` で日次・必要に応じて更新します。

---

## 2. エージェント役割分担と委譲ルール

| エージェント | 種別 / モデル | 主な役割 | `edit` | `bash` |
| --- | --- | --- | --- | --- |
| `build` | primary / 無料枠動的 (`DYNAMIC_FREE_PRIMARY`) | 司令塔。設計・Kotlin の複数ファイル跨ぎ修正・サブエージェント結果統合・最終 diff 確認 | `allow` | `allow` |
| `plan` | primary / 無料枠動的 (`DYNAMIC_FREE_PRIMARY`) | 編集なしでの方針設計・タスク分解・影響範囲整理 | `deny` | `deny` |
| `explore` | subagent / Ollama 半固定 (`ollama/qwen2.5-coder:7b`) | 3 ファイル以上の検索・構造把握・影響範囲調査 | `deny` | `deny` |
| `worker-fast` | subagent / Ollama 半固定 (`ollama/qwen2.5-coder:7b`) | JS/Python のテスト雛形・コメント追記・整形・局所修正 | `allow` | `allow` |
| `reviewer` | subagent / 無料枠動的 (`DYNAMIC_FREE_PRIMARY`) | 任意実行の差分レビュー（ユーザー確認後にのみ実行） | `deny` | `allow` |
| `tuner` | primary / 無料枠動的 (`DYNAMIC_FREE_PRIMARY`) | 設定診断・無料枠再選定・委譲ルール最適化 | `allow` | `allow` |

> **OpenCode v2 スキーマ補足**: `opencode.json` では非推奨の `agent` / `prompt` / `permission`（`bash`）ではなく、v2 正式キーの `agents` / `system` / `permissions`（`{ action, resource, effect }`、シェル操作は `action: "shell"`）を使用します。

### 委譲ルール

- 3 ファイル以上の調査・構造把握が必要な場合、`build` / `plan` は `explore` へ絞り込んだクエリで委譲する。
- JS / Python の定型作業（テスト雛形・コメント追記・整形・局所修正）で入力を小さく絞れる場合は `worker-fast` へ委譲する。
- Kotlin の複数ファイル跨ぎ修正・アーキテクチャ設計・サブエージェント成果の統合・最終 `git diff` 確認は `build` が担当する。
- **フォールバック規約**: Ollama 側でタイムアウト、tool call 失敗、出力崩れが起きた場合は無理に再試行せず、即座に Primary（`build`）へ戻して処理を引き継ぐ。

---

## 3. `reviewer` の運用ルール（任意・確認制）

- 原則として **自動実行しない**。
- 作業完了時に以下のいずれかに該当する場合のみ、実行するかどうかをユーザーに短く確認する（軽微な修正では打診自体を省略する）：
  1. Kotlin の複数ファイル跨ぎ変更
  2. 既存ロジック・API 契約・DB / スキーマ変更
  3. 認証・外部通信・秘密情報・権限に関する変更
  4. `worker-fast` による実装・テスト追加
- ユーザーが明示的に指示した場合（または `@reviewer` を指定した場合）のみ実行する。
- レビュー指摘は以下の 3 区分で返す：
  - `Critical`（必須）: バグ、仕様逸脱、セキュリティ/データ破損リスク
  - `Warn`（推奨）: 保守性低下、境界条件漏れ、テスト不足
  - `Info`（任意）: 軽微な改善提案・補足
- 修正を続行するかどうかも、方針提示後にユーザーへ確認する。

---

## 4. `tuner` のトリガー規約と自己チューニング手順

ユーザーから **「AIモデルをチューニングして」**（または同等の指示）を受けた場合、`tuner` は確認待ちで止まらず以下の手順を順に実行する。

1. **現状確認**
   - `opencode.json`（および `opencode.jsonc`）を読み込む
   - `ollama list`（ホスト経由コンテナ環境では `curl -sS http://host.docker.internal:11434/api/tags`）を確認
   - `ollama ps`（同 `curl -sS http://host.docker.internal:11434/api/ps`）で常駐モデル数を確認
   - `opencode models`（必要に応じて `--standalone`）で利用可能な無料枠モデル一覧を確認
2. **バックアップ作成**
   - 変更前に必ず `opencode.json.bak` を作成する（`cp opencode.json opencode.json.bak`）
3. **局所調整**
   - 問題点を **3 つ以内** に絞る
   - 1 回につき **1〜2 項目のみ** 調整する（モデル割り当て、`description`、権限、コンテキスト抑制、`steps` 上限）
4. **スモークテスト**
   - JS / Python / Kotlin の軽量タスクとサブエージェント委譲のスモークテストを 1 回実行する
   - 必要であれば `opencode --standalone debug agents` でエージェント定義・権限反映を確認する
5. **結果評価・ロールバック・報告**
   - 失敗または劣化が見られた場合は、直前候補または `opencode.json.bak` へロールバックする
   - 完了時に以下を簡潔に報告する：
     - 採用した無料枠モデル ID
     - Ollama 割り当て（`explore` / `worker-fast`）
     - 検証結果（構文チェック・スモークテスト）
     - ロールバック手順

---

## 5. 安全・Git 管理ルール

- 既存の `.opencode/AGENTS.md`（存在する場合）およびルート `AGENTS.md` の規約を最優先し、依頼範囲外の変更は行わない。
- `ollama pull` / `ollama rm` を自動実行しない。新規モデルの導入が必要な場合は提案にとどめる。
- 秘密情報・API キー・トークン・`.env` の内容や個人識別情報を設定ファイル・作業履歴・Ollama プロンプトへ含めない。
- `opencode.json.bak` は一時バックアップとして扱うため、`.gitignore` への追記を推奨する：
  ```gitignore
  opencode.json.bak
  ```
- 設定を元に戻す場合は以下で復元する：
  ```sh
  cp opencode.json.bak opencode.json
  ```
