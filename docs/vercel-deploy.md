# Vercel への接続・デプロイ手順

この仕様書は [Creative Commons Attribution 4.0 International](LICENSE-CC-BY-4.0)（CC BY 4.0）の下でライセンスされています。
著作権者: [jp-one](https://github.com/jp-one)。リポジトリ: <https://github.com/jp-one/caregram>

Caregram の共有 API（`api/share.ts`）を Vercel Functions にデプロイし、DSL・SVG・PNG を URL パラメータで切り替える共有 URL を公開するための手順書です。API の仕様については [Caregram ツール](tools.md#32-apivercel-functions-dsl-svg-png) を参照してください。

## 1. 全体構成

- **フロントエンド・仕様書**: 従来どおり GitHub Pages（`https://jp-one.github.io/caregram/`）で配信します。
- **共有 API**: Vercel Functions の `https://<your-project>.vercel.app/api/share` で配信します。
- **ステートレス運用**: DSL は `?d=v1:...` クエリパラメータで渡されるため、データベースや Google Drive の設定は不要です。

## 2. 事前準備

1. 最新の変更（`api/share.ts`、`src/share.ts`、`vercel.json`、`tsconfig.api.json`、`package.json` など）が GitHub リポジトリへ push されていることを確認します。
2. [Vercel](https://vercel.com/) のアカウントを作成し、GitHub アカウントと連携します。
3. デプロイするブランチ（例: `main`）を確認します。

## 3. GitHub リポジトリを Vercel に接続・インポート

1. Vercel ダッシュボードで **Add New...** → **Project** を選択します。
2. **Import Git Repository** の一覧から対象リポジトリ（例: `jp-one/caregram`）の **Import** をクリックします。
   - 一覧に表示されない場合は **Adjust GitHub App Permissions** から対象リポジトリへのアクセスを許可します。
3. **Configure Project** 画面で以下のように設定します。

| 項目                 | 設定値（推奨）                                      | 備考                                                                       |
| -------------------- | --------------------------------------------------- | -------------------------------------------------------------------------- |
| **Project Name**     | 任意（例: `caregram-share`）                        | `https://<Project Name>.vercel.app` になります                             |
| **Framework Preset** | **Vite**（または **Other**）                        | **Other** を選ぶと API 専用にできます                                      |
| **Root Directory**   | `./`                                                | リポジトリルートのままにします                                             |
| **Install Command**  | `npm install`（既定）                               | `@resvg/resvg-js` と Noto Sans JP フォントを取得します                     |
| **Build Command**    | `npm run build`（Vite の場合） / 空（Other の場合） | `vercel.json` の `includeFiles` により必要なフォントのみ関数に同梱されます |
| **Output Directory** | `dist`（Vite の場合）                               | API のみ利用する場合は既定のままでも構いません                             |

4. 必要に応じて **Settings** → **General** → **Node.js Version** を LTS（20.x 以上）に設定します。
5. **Deploy** をクリックします。初回ビルドと関数パッケージングが完了すると、Production URL（例: `https://caregram-share.vercel.app`）が発行されます。

> **補足（GitHub Pages との併用と `vite.config.ts` の `base`）**
>
> `vite.config.ts` は GitHub Pages のサブパス公開向けに `base: "/caregram/"` に設定されています。そのため Vercel のルート URL（`/`）でフロントエンドを開くと静的アセットのパスが合いませんが、共有 API（`/api/share`）はそのまま正常に動作します。Vercel 側でもフロントエンドをルート公開したい場合のみ、`vite.config.ts` の `base` を `"/"` に変更してください（GitHub Pages 側の公開パスにも影響するためご注意ください）。

## 4. 環境変数（任意）

Vercel の **Project Settings** → **Environment Variables** で以下を必要に応じて設定できます。

| 変数名               | 用途                                                                   | 既定動作                                                                                 |
| -------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `CAREGRAM_FONT_PATH` | PNG 生成に使う TTF / OTF フォントのパス（カンマ区切りで複数指定可）    | `@expo-google-fonts/noto-sans-jp` の `400Regular` / `600SemiBold` / `700Bold` を自動使用 |
| `VITE_SHARE_API_URL` | フロントエンドを Vercel 上でビルドする際の「API共有URL」入力欄の初期値 | 未設定（ブラウザの `localStorage` のみ使用）                                             |

環境変数を変更した場合は **Deployments** から **Redeploy** を実行すると反映されます。

## 5. デプロイ後の動作確認

デプロイ先の URL が `https://caregram-share.vercel.app` の場合、まず Caregram の **API共有URL** ダイアログから生成した URL を使うか、以下のコマンドで確認します。

### エラー応答の疎通確認（パラメータ省略）

```bash
curl -i "https://caregram-share.vercel.app/api/share"
```

HTTP `400` と `{"error":"クエリパラメータ d (v1:...) が必要です"}` が返れば、`api/share.ts` は正常に起動しています。

### 形式ごとの確認

`d=v1:...` を実際の圧縮データに置き換えて確認します。

```bash
# DSL（text/plain; charset=utf-8）
curl -i "https://caregram-share.vercel.app/api/share?d=v1:...&format=dsl"

# SVG（image/svg+xml; charset=utf-8）
curl -i "https://caregram-share.vercel.app/api/share?d=v1:...&format=svg"

# PNG（image/png・2倍解像度）
curl -sS -o caregram.png -D - "https://caregram-share.vercel.app/api/share?d=v1:...&format=png&scale=2"

# ダウンロード指定（Content-Disposition: attachment）
curl -sS -OJ "https://caregram-share.vercel.app/api/share?d=v1:...&format=png&download=1"
```

確認ポイント:

- `format=dsl` で `Content-Type: text/plain; charset=utf-8` が返ること
- `format=svg` で `Content-Type: image/svg+xml; charset=utf-8` が返ること
- `format=png` で `Content-Type: image/png` が返り、日本語ラベルとキーパーソン記号（`★`）が文字化けせず描画されること

## 6. Caregram 本体との連携

1. [Caregram アプリ](https://jp-one.github.io/caregram/) を開きます。
2. 右上の **API共有URL** をクリックします。
3. 「共有APIのエンドポイントURL」に `https://caregram-share.vercel.app/api/share` を入力します（ブラウザの `localStorage` に自動保存されます）。
4. 返却形式（`SVG` / `PNG` / `DSL`）、PNG 倍率（`1x`〜`4x`）、ダウンロード指定を選んで **URLをコピー** または **新しいタブで開く** を実行します。

## 7. CLI からデプロイする方法（任意）

GitHub 連携を使わずローカルからデプロイする場合は Vercel CLI を利用できます。

```bash
npm install -g vercel
vercel login
vercel          # プレビュー環境にデプロイ
vercel --prod   # 本番環境にデプロイ
```

## 8. 運用上の注意・トラブルシューティング

- **自動デプロイ**: GitHub 連携を有効にしておくと、本番ブランチへの push ごとに自動で再デプロイされ、PR ごとにプレビュー URL が発行されます。
- **PNG で日本語が豆腐（□）になる**: `vercel.json` の `functions["api/share.ts"].includeFiles` が有効になっているか、ビルドログに `@expo-google-fonts/noto-sans-jp` の `.ttf` ファイルが含まれているか確認してください。
- **関数サイズが大きくなる**: `vercel.json` では必要な 3 ウェイト（`400Regular` / `600SemiBold` / `700Bold`、合計約 16.5 MB）のみを同梱するよう指定しています。全ウェイトを同梱しないよう注意してください。
- **URL の長さ**: 長大な DSL は URL 上限に近づくことがあります。`d` の上限は 64 KiB、展開後 DSL の上限は 512 KiB です。
- **プライバシー**: 共有 URL のクエリパラメータに圧縮済み DSL が含まれます。URL を共有する前に個人を特定できる情報を匿名化してください。API は `Cache-Control: private, max-age=3600` と `Referrer-Policy: no-referrer` を返し、共有キャッシュやリファラへの流出を抑えています。
- **Deployment Protection（認証）**: Vercel のチーム設定で **Deployment Protection** が有効だと、外部の `<img>` タグや `curl` からアクセスした際に認証画面が返ることがあります。公開 API として利用する場合は、Production の保護設定を確認してください。
