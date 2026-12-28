# Caregram

Privacy-first genogram DSL & static SVG renderer for care management.

## 特徴
- **完全静的（GitHub Pages対応）**: サーバー送信なし。ブラウザ内のみでパース・SVG描画を行います。
- **URLハッシュ共有**: `CompressionStream('deflate-raw')` + base64url で `#v1:...` に圧縮・埋め込み。
- **Viewerモード**: `?view=only#v1:...` でエディタを隠して図のみ表示。
- **帳票向け出力**: SVG / 高解像度PNG（2x）ダウンロード対応。

## 開発環境の起動（VS Code + Docker Compose）

### 方法A: Docker Compose で直接起動
```bash
docker compose up -d
```
ブラウザで `http://localhost:5173/caregram/` を開きます。

### 方法B: VS Code Dev Containers
1. 拡張機能 **Dev Containers** をインストール
2. このフォルダを VS Code で開く
3. コマンドパレットから `Dev Containers: Reopen in Container` を実行
4. **実行とデバッグ**から `Caregram: Vite` を選び、開始して開発サーバーを起動

## ビルド・GitHub Pages 公開
- `npm run build` で `dist/` を生成
- GitHub リポジトリの **Settings > Pages > Source** を **GitHub Actions** に設定
- `main` ブランチへ push すると `.github/workflows/deploy.yml` により自動デプロイされます
- リポジトリ名が `caregram` 以外の場合は `vite.config.ts` の `base` を変更してください

## 仕様書
- [Caregram 仕様書](docs/specification.md)
- MkDocs を使って `mkdocs serve` でローカル閲覧できます（事前に `python -m pip install mkdocs` を実行）
- GitHub Pages ではアプリと同じサイトの `/docs/` で閲覧できます
