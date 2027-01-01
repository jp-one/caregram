# Vercel への接続・デプロイ手順

この仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下でライセンスされています。
著作権者: [jp-one](https://github.com/jp-one)。リポジトリ: <https://github.com/jp-one/caregram>

Caregram の共有 API（`api/index.js`）を **API 専用**の Vercel プロジェクト（既定のプロジェクト名: `caregram`）にデプロイし、`https://<プロジェクト名>.vercel.app/api` で DSL・SVG・PNG を URL パラメータにより切り替えるための手順書です。API の仕様については [Caregram ツール](tools.md#32-apivercel-functions-dsl-svg-png) を参照してください。

## 1. 全体構成

- **フロントエンド・仕様書**: 従来どおり GitHub Pages（`https://jp-one.github.io/caregram/`）で配信します。
- **共有 API（API 専用）**: Vercel プロジェクト `caregram`（または GitHub Actions 変数 `VERCEL_PROJECT_NAME` の値）の `https://<プロジェクト名>.vercel.app/api` で配信します。
- **固定エンドポイント URL**: Caregram 本体の「API共有URL」ダイアログに表示・利用されるエンドポイント URL はビルド時に固定されます。
  - GitHub Actions（`.github/workflows/deploy.yml`）では `VERCEL_PROJECT_NAME` 変数があればその値、未設定時は `caregram` を `VITE_VERCEL_PROJECT_NAME` としてビルドに渡します。
  - ローカル開発・ビルド時にも環境変数 `VITE_VERCEL_PROJECT_NAME` で差し替えできます（未指定時は `caregram`）。
- **バンドル済み関数**: API のソースは `api-src/share.ts` で管理し、`npm run build:api`（`esbuild`）で単一の ESM ファイル `api/index.js` にバンドルした状態でコミットします。
  - 理由: `package.json` が `"type": "module"` のため、Vercel の Node.js ESM 実行環境では拡張子なしの相対 import（`../src/parser` など）が `ERR_MODULE_NOT_FOUND` になります。事前バンドルして外部依存をパッケージ（`@resvg/resvg-js`、`yaml`）のみにすることで、実行時のモジュール解決エラーを防ぎます。
- **ステートレス運用**: DSL は `?d=v1:...` クエリパラメータで渡されるため、データベースや Google Drive の設定は不要です。

## 2. 事前準備（API バンドルの更新）

`api-src/share.ts` または `src/parser.ts` / `src/renderer.ts` / `src/share.ts` を変更したあとは、GitHub へ push する前に必ず再バンドルします（`npm run build` にも含まれています）。

```bash
npm run build:api
npm test
```

生成された `api/index.js` を含めて GitHub リポジトリ（例: `main` ブランチ）へ push します。

## 3. GitHub リポジトリを Vercel に接続・インポート

1. [Vercel](https://vercel.com/) のアカウントを作成し、GitHub アカウントと連携します。
2. ダッシュボードで **Add New...** → **Project** を選択します。
3. **Import Git Repository** の一覧から対象リポジトリ（例: `jp-one/caregram`）の **Import** をクリックします。
   - 一覧に表示されない場合は **Adjust GitHub App Permissions** から対象リポジトリへのアクセスを許可します。
4. **Configure Project** 画面で以下のように設定します（`vercel.json` にも同じ API 専用設定を記載済みです）。

| 項目 | 設定値 | 備考 |
| --- | --- | --- |
| **Project Name** | `caregram`（任意名も可） | `https://<Project Name>.vercel.app/api` になります |
| **Framework Preset** | **Other** | `vercel.json` の `"framework": null` に対応（Vite フロントエンドをビルドしません） |
| **Root Directory** | `./` | リポジトリルートのままにします |
| **Install Command** | `npm install`（既定） | `@resvg/resvg-js` と Noto Sans JP フォントを取得します |
| **Build Command** | 空（オーバーライドなし） | `vercel.json` の `"buildCommand": null` に対応（`api/index.js` をそのままデプロイします） |
| **Output Directory** | 空（オーバーライドなし） | `vercel.json` の `"outputDirectory": null` に対応（`No Output Directory` エラーを防止します） |

5. **Settings** → **General** → **Node.js Version** を LTS（20.x 以上）に設定します。
6. **Deploy** をクリックします。

> **別名のプロジェクト名を使う場合（GitHub Actions 変数）**
>
> GitHub リポジトリの **Settings** → **Secrets and variables** → **Actions** → **Variables** に `VERCEL_PROJECT_NAME` を追加すると、GitHub Pages 公開時のビルドで `https://<VERCEL_PROJECT_NAME>.vercel.app/api` が固定エンドポイント URL として埋め込まれます。未設定の場合は `caregram` が使われます。

> **既存プロジェクトを API 専用に切り替える場合**
>
> **Settings** → **General** → **Build & Development Settings** で **Framework Preset** を **Other**、**Build Command** と **Output Directory** を空にして保存し、最新のコミットを **Redeploy** してください。

## 4. `vercel.json` の設定内容

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": null,
  "buildCommand": null,
  "outputDirectory": null,
  "functions": {
    "api/index.js": {
      "includeFiles": "node_modules/@expo-google-fonts/noto-sans-jp/{400Regular,600SemiBold,700Bold}/*.ttf"
    }
  }
}
```

- `framework` / `buildCommand` / `outputDirectory` を `null` にすることで、GitHub Pages 向けの Vite フロントエンド（`vite.config.ts` の `base: "/caregram/"`）を Vercel 側でビルドせず、`/api` 専用プロジェクトとして稼働させます。
- `includeFiles` により PNG 生成に必要な Noto Sans JP の 3 ウェイト（合計約 16.5 MB）だけを関数に同梱します。

## 5. 環境変数（任意）

| 設定場所 | 変数名 | 用途 | 既定値 |
| --- | --- | --- | --- |
| GitHub Actions Variables | `VERCEL_PROJECT_NAME` | Caregram 本体の共有 API エンドポイント URL に使う Vercel プロジェクト名 | `caregram` |
| Vercel Environment Variables | `CAREGRAM_FONT_PATH` | PNG 生成に使う TTF / OTF フォントのパス（カンマ区切りで複数指定可） | `@expo-google-fonts/noto-sans-jp` の `400Regular` / `600SemiBold` / `700Bold` を自動使用 |

Vercel の環境変数を変更した場合は **Deployments** から **Redeploy** を実行すると反映されます。

## 6. デプロイ後の動作確認

### エラー応答の疎通確認（パラメータ省略）

```bash
curl -i "https://caregram.vercel.app/api"
```

HTTP `400` と `{"error":"クエリパラメータ d (v1:...) が必要です"}` が返れば、`api/index.js` は正常に起動しています。

### 形式ごとの確認

`d=v1:...` を実際の圧縮データに置き換えて確認します。

```bash
# DSL（text/plain; charset=utf-8）
curl -i "https://caregram.vercel.app/api?d=v1:...&format=dsl"

# SVG（image/svg+xml; charset=utf-8）
curl -i "https://caregram.vercel.app/api?d=v1:...&format=svg"

# PNG（image/png・2倍解像度）
curl -sS -o caregram.png -D - "https://caregram.vercel.app/api?d=v1:...&format=png&scale=2"

# ダウンロード指定（Content-Disposition: attachment）
curl -sS -OJ "https://caregram.vercel.app/api?d=v1:...&format=png&download=1"
```

確認ポイント:

- `format=dsl` で `Content-Type: text/plain; charset=utf-8` が返ること
- `format=svg` で `Content-Type: image/svg+xml; charset=utf-8` が返ること
- `format=png` で `Content-Type: image/png` が返り、日本語ラベルとキーパーソン記号（`★`）が文字化けせず描画されること

## 7. Caregram 本体との連携

1. [Caregram アプリ](https://jp-one.github.io/caregram/) を開きます。
2. 右上の **API共有URL** をクリックします（エンドポイント URL は固定表示されます）。
3. 返却形式（`SVG` / `PNG` / `DSL`）、PNG 倍率（`1x`〜`4x`）、ダウンロード指定を選んで **URLをコピー** または **新しいタブで開く** を実行します。

## 8. CLI からデプロイする方法（任意）

GitHub 連携を使わずローカルからデプロイする場合は Vercel CLI を利用できます。

```bash
npm install -g vercel
vercel login
vercel          # プレビュー環境にデプロイ
vercel --prod   # 本番環境にデプロイ
```

## 9. 運用上の注意・トラブルシューティング

- **`ERR_MODULE_NOT_FOUND` が出る**: `api/` 配下に拡張子なし import を持つ `.ts` ファイルが残っていないか確認し、`npm run build:api` で再生成した `api/index.js` を push してください。
- **PNG で日本語が豆腐（□）になる**: `vercel.json` の `functions["api/index.js"].includeFiles` が有効になっているか、ビルドログに `@expo-google-fonts/noto-sans-jp` の `.ttf` ファイルが含まれているか確認してください。
- **関数サイズが大きくなる**: `vercel.json` では必要な 3 ウェイト（`400Regular` / `600SemiBold` / `700Bold`、合計約 16.5 MB）のみを同梱するよう指定しています。全ウェイトを同梱しないよう注意してください。
- **URL の長さ**: 長大な DSL は URL 上限に近づくことがあります。`d` の上限は 64 KiB、展開後 DSL の上限は 512 KiB です。
- **プライバシー**: 共有 URL のクエリパラメータに圧縮済み DSL が含まれます。URL を共有する前に個人を特定できる情報を匿名化してください。API は `Cache-Control: private, max-age=3600` と `Referrer-Policy: no-referrer` を返し、共有キャッシュやリファラへの流出を抑えています。
- **Deployment Protection（認証）**: Vercel のチーム設定で **Deployment Protection** が有効だと、外部の `<img>` タグや `curl` からアクセスした際に認証画面が返ることがあります。公開 API として利用する場合は、Production の保護設定を確認してください。
