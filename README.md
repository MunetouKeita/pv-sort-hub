# PV Sort

検索結果や記事一覧のURLを登録すると、全ページを集めてPV（閲覧数）順に並べ替えて表示するツールです。
サムネイルとタイトルを一覧で確認でき、記事は新しいタブで開きます。

## 構成
- `index.html` … ハブページ（GitHub Pages）。`node build.js` で生成
- `core.js` … HTMLから記事・PV・ページ送りを取り出す共通処理
- `hub.template.html` … ハブページのテンプレート
- `pvsort.js` … 中継サーバーなしで使うブックマークレット
- `worker/` … ブラウザから直接読めないページを取得する中継サーバー（Cloudflare Workers）

## 中継サーバーの設定
`worker/` を Cloudflare Workers にデプロイし、次の変数をダッシュボードで設定します。
- `ALLOW_HOSTS` … 取得を許可するホスト名（カンマ区切り）
- `ALLOW_ORIGIN` … ハブページのオリジン（例：`https://<user>.github.io`）

対象URLや中継サーバーのURLは、ハブページの設定欄に入力し、各端末のブラウザにだけ保存されます。
