# CLAUDE.md

検索結果・記事一覧ページを全ページ取得し、PV（閲覧数）順に並べ替えて表示するツール。
ハブページは GitHub Pages、中継サーバー兼データAPIは Cloudflare Workers + D1、定期収集は GitHub Actions で動く。

## 最重要ルール：公開リポジトリに固有情報を書かない
このリポジトリは公開されている。汎用ツールとして見える状態を保つこと。
- 実際に使っている対象サイトのドメイン・サイト名・記事タイトル・画像URLを、コード・コメント・README・コミットメッセージ・テスト用データのどこにも書かない。例には `example.com` を使う。
- 中継サーバーのURL（`*.workers.dev`）、CloudflareのアカウントID、サブドメイン名、D1 の database_id、各種の鍵も書かない。
- GitHub Actions のログは公開される。収集役はURL・タイトルを出力せず、件数だけを出す（エラー文のURLも伏せる）。
- 対象サイトと中継サーバーのURL・鍵は、ハブ画面の設定欄（各端末の localStorage）、Cloudflare の secret（`ALLOW_HOSTS` / `ALLOW_ORIGIN` / `READ_KEY` / `INGEST_KEY`）、GitHub の Secrets（`LIST_URL` / `API_BASE` / `INGEST_KEY` / 任意で `SITE_CFG`）にだけ置く。
- 実サイトのHTMLを使ったテスト用ファイルや、取得結果のログはリポジトリの外（一時フォルダ）に置く。
- コミット前に、固有名が混ざっていないか `git grep -i <対象ドメイン>` で確認する（ドメインは手元で補う）。

## 構成
- `core.js` … 共通処理 `pvCore(CFG)`。HTMLから記事を探し（PV表記の正規表現 → 見出しと画像を含む要素まで広げる）、ページ送り（「2」へのリンクからURLの型を推定）をたどる。ハブとブックマークレットの両方に埋め込まれる。
- `hub.template.html` … ハブページのテンプレート。`__CORE__` と `__SRC__` が置き換わる。
- `pvsort.js` … 中継サーバーなしで使うブックマークレット。`__CORE__` と `__CFG__` が置き換わる。
- `build.js` … 上の3つから `index.html` を生成する。
- `index.html` … 生成物。GitHub Pages で配信される。**直接編集しない。**
- `worker/worker.js` … Cloudflare Workers。
  - `/?url=` 中継：`ALLOW_HOSTS` のホストだけを、`ALLOW_ORIGIN` からの呼び出しにだけ返す。PC版のHTMLを取るためデスクトップのUAを送る（モバイル版のHTMLにはPVが載らないサイトがある）。
  - `/img?url=` 画像の中継：中継と同じ許可条件で、`image/*` だけを返す（1週間キャッシュ）。ハブはサムネイルを `crossOrigin = 'anonymous'` で読み込み、Origin ヘッダーを付けて確認を通す。スマホから対象サイトへ直接アクセスするのを記事を開くときだけにするため（設定でオフにできる）。
  - `/api/sync`（ヘッダー `X-Key: READ_KEY`）：`updated_at` が前回のカーソルより新しい行だけを返す差分同期。
  - `/api/ingest`・`/api/state`（`Authorization: Bearer INGEST_KEY`）：収集役が書き込む。PV・タイトル・画像が変わった行だけ更新する。
- `worker/schema.sql` … D1 のテーブル定義（`posts`、`meta`）。
- `worker/wrangler.toml` … 公開用（database_id はプレースホルダー）。実際のデプロイは `.gitignore` 済みの `worker/wrangler.local.toml` を使う。
- `crawler/crawl.js` … 収集役。`core.js` を Node + jsdom でそのまま動かす。毎回、先頭 `HEAD` ページを取り直し、初回は `BACKFILL` ページずつ全ページを取り込み、終わったら古いページを `ROTATE` ページずつ巡回する。進み具合は D1 の `meta` に保存する。
- `.github/workflows/crawl.yml` … 収集役を6時間ごとに実行する。

## よく使う手順
- ハブを作り直す：`node build.js`（`core.js` / `pvsort.js` / `hub.template.html` を変えたら必ず実行し、`index.html` も一緒にコミットする）
- 中継サーバーを反映：`worker/` で `npx wrangler deploy -c wrangler.local.toml`
- テーブルを変える：`schema.sql` を直し、`npx wrangler d1 execute pv-sort-db --remote -c wrangler.local.toml --command "..."`
- 収集役を手元で試す：`crawler/` で、環境変数 `LIST_URL` / `API_BASE` / `INGEST_KEY` を付けて `HEAD=3 BACKFILL=5 node crawl.js`（本番のD1に書き込む点に注意）
- 許可設定・鍵を変える：`worker/` で `npx wrangler secret put <名前> -c wrangler.local.toml`（値は標準入力で渡し、コマンド履歴やファイルに残さない）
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

## 保存済みデータ（事前収集）の注意
- D1 無料枠の書き込みは1日10万行。1行の追加・更新でインデックス分も含め約3行分を書く。初回取り込み（`BACKFILL`）と巡回（`ROTATE`）のページ数は、この枠に収まるように決めてある（目安：1回あたり2万行以下）。
- 掲載順のキー `ord` は初回登録時だけ決まる。先頭ページは実行時刻から、それ以外は初回取り込みの基準時刻（`meta` の `epoch`）から、並び順の分だけ引いた値。
- ハブは全件を端末の IndexedDB に保存し、2回目以降は差分だけを受け取る。絞り込み（タイトルのみ、NFKC 正規化・空白区切りのAND）と並べ替えは端末内で行う。
- 急上昇（PVの増加量）は記録しない方針。
