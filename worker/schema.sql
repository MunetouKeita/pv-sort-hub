-- 記事1件 = 1行。PVが変わったときだけ更新し、updated_at で差分同期する
CREATE TABLE IF NOT EXISTS posts (
  id          INTEGER PRIMARY KEY,
  url         TEXT NOT NULL UNIQUE,
  title       TEXT,
  img         TEXT,
  pv          INTEGER NOT NULL DEFAULT 0,
  pv_at       INTEGER,            -- そのPVを確認した時刻（ms）
  ord         INTEGER,            -- 掲載順のキー（大きいほど新しい）。初回登録時だけ設定
  updated_at  INTEGER NOT NULL    -- 行を最後に変えた時刻（ms）。差分同期のキー
);
CREATE INDEX IF NOT EXISTS posts_updated ON posts (updated_at, id);
-- 収集の進み具合など
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
