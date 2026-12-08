# CLAUDE.md

検索結果・記事一覧ページを全ページ取得し、PV（閲覧数）順に並べ替えて表示するツール。
ハブページは GitHub Pages、中継サーバーは Cloudflare Workers で動く。

## 最重要ルール：公開リポジトリに固有情報を書かない
このリポジトリは公開されている。汎用ツールとして見える状態を保つこと。
- 実際に使っている対象サイトのドメイン・サイト名・記事タイトル・画像URLを、コード・コメント・README・コミットメッセージ・テスト用データのどこにも書かない。例には `example.com` を使う。
- 中継サーバーのURL（`*.workers.dev`）、CloudflareのアカウントID、サブドメイン名も書かない。
- 対象サイトと中継サーバーのURLは、ハブ画面の設定欄（各端末の localStorage）と、Cloudflare の secret（`ALLOW_HOSTS` / `ALLOW_ORIGIN`）にだけ置く。
- 実サイトのHTMLを使ったテスト用ファイルや、取得結果のログはリポジトリの外（一時フォルダ）に置く。
- コミット前に、固有名が混ざっていないか `git grep -i <対象ドメイン>` で確認する（ドメインは手元で補う）。

## 構成
- `core.js` … 共通処理 `pvCore(CFG)`。HTMLから記事を探し（PV表記の正規表現 → 見出しと画像を含む要素まで広げる）、ページ送り（「2」へのリンクからURLの型を推定）をたどる。ハブとブックマークレットの両方に埋め込まれる。
- `hub.template.html` … ハブページのテンプレート。`__CORE__` と `__SRC__` が置き換わる。
- `pvsort.js` … 中継サーバーなしで使うブックマークレット。`__CORE__` と `__CFG__` が置き換わる。
- `build.js` … 上の3つから `index.html` を生成する。
- `index.html` … 生成物。GitHub Pages で配信される。**直接編集しない。**
- `worker/` … 中継サーバー（Cloudflare Workers）。`ALLOW_HOSTS` のホストだけを、`ALLOW_ORIGIN` からの呼び出しにだけ返す。PC版のHTMLを取るためデスクトップのUAを送る（モバイル版のHTMLにはPVが載らないサイトがある）。

## よく使う手順
- ハブを作り直す：`node build.js`（`core.js` / `pvsort.js` / `hub.template.html` を変えたら必ず実行し、`index.html` も一緒にコミットする）
- 中継サーバーを反映：`worker/` で `npx wrangler deploy`
- 許可設定を変える：`worker/` で `npx wrangler secret put ALLOW_HOSTS`（値は標準入力で渡し、コマンド履歴やファイルに残さない）
- ローカルで試す：`worker/` で `npx wrangler dev --port 8787 --var ALLOW_HOSTS:<ホスト> --var ALLOW_ORIGIN:http://localhost:8000`。終わったら workerd / esbuild のプロセスも止める（残るとフォルダがロックされる）。
- 動作確認：jsdom でハブを読み込み、`fetch` を差し替えて中継経由で検索させる。テストスクリプトはリポジトリの外に置く。

## 実装上の注意
- 取得したHTML由来の値（タイトル・URL・画像）は `textContent` か属性代入で入れる。`innerHTML` に混ぜない。
- 記事リンクは `target="_blank" rel="noopener noreferrer"`、画像は `referrerPolicy = 'no-referrer'`。
- 並列取得は4本（実測で約3ページ/秒）。上限ページ数は 10/30/100/300/1000/無制限（保存値 `0` が無制限）。上限を超えたら打ち切って表示する。
- キーワード空欄でも検索できる（`{q}` を空にする。WordPress の `?s=` は全記事が対象になる）。
- 取得中は2秒ごとに途中結果を描画し、ボタンは「中止」になる（AbortController）。中止時はそこまでの結果を表示する。
- 一度に描画するのは500件まで。残りは「さらに表示」で追加する（スマホで数万件を描画すると固まるため）。
- 自動検出で拾えないサイトのために、詳細設定（1件の要素・PV要素・ページURLの型 `{n}`）を残しておく。
