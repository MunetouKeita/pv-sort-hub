// PV Sort 中継サーバー＋データAPI（Cloudflare Workers + D1）
//
// GET  /?url=...          … 一覧ページのHTMLを取得して返す（中継）。PC版のHTMLを取るためデスクトップのUAを送る
// GET  /img?url=...       … サムネイル画像を取得して返す（中継）。画像以外は返さない
// GET  /api/sync          … 保存済みの記事を差分で返す（ハブ用。ヘッダー X-Key に READ_KEY）
// POST /api/ingest        … 収集した記事を書き込む（収集役用。Authorization: Bearer INGEST_KEY）
// GET/POST /api/state     … 収集の進み具合を読み書きする（収集役用。同上）
//
// 設定（Cloudflare の secret。リポジトリには書かない）:
//   ALLOW_HOSTS  … 中継で取得を許可するホスト名（カンマ区切り。サブドメインも許可）
//   ALLOW_ORIGIN … ハブページのオリジン（カンマ区切り）
//   READ_KEY     … ハブがデータを読むための合言葉
//   INGEST_KEY   … 収集役がデータを書くための鍵

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const list = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && a.length > 0 &&
  crypto.subtle.timingSafeEqual(new TextEncoder().encode(a), new TextEncoder().encode(b));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const origins = list(env.ALLOW_ORIGIN);
    const cors = {
      'Access-Control-Allow-Origin': origins.includes(origin) ? origin : (origins[0] || ''),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Key',
      'Access-Control-Expose-Headers': 'X-Final-URL',
      'Vary': 'Origin',
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    // 収集役（ブラウザ以外）からの書き込み
    if (url.pathname === '/api/ingest' || url.pathname === '/api/state') {
      if (!same((req.headers.get('Authorization') || '').replace(/^Bearer /, ''), env.INGEST_KEY)) return json({ error: 'unauthorized' }, 401);
      if (url.pathname === '/api/state') {
        if (req.method === 'GET') {
          const row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'state'").first();
          const used = await env.DB.prepare('SELECT v FROM meta WHERE k = ?1').bind(usageKey()).first();
          return json({ ...(row ? JSON.parse(row.v) : {}), _changedToday: Number(used?.v) || 0 });
        }
        await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('state', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(await req.json())).run();
        return json({ ok: true });
      }
      return json(await ingest(env, await req.json()));
    }

    if (origins.length && !origins.includes(origin)) return json({ error: 'origin not allowed' }, 403);

    if (url.pathname === '/api/sync') {
      if (!same(req.headers.get('X-Key') || '', env.READ_KEY)) return json({ error: 'unauthorized' }, 401);
      return json(await sync(env, url.searchParams));
    }

    // 中継
    let target;
    try { target = new URL(url.searchParams.get('url')); }
    catch { return new Response('bad url', { status: 400, headers: cors }); }
    const hosts = list(env.ALLOW_HOSTS).map(h => h.toLowerCase());
    const ok = /^https?:$/.test(target.protocol) && hosts.some(h => target.hostname === h || target.hostname.endsWith('.' + h));
    if (!ok) return new Response('host not allowed', { status: 403, headers: cors });

    // サムネイル画像の中継（スマホから対象サイトへ直接アクセスしないため）。画像以外は返さない
    if (url.pathname === '/img') {
      const r = await fetch(target.href, { headers: { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*;q=0.8' }, redirect: 'follow', cf: { cacheTtl: 604800, cacheEverything: true } });
      const type = r.headers.get('Content-Type') || '';
      if (!r.ok || !type.startsWith('image/')) return new Response('not an image', { status: r.ok ? 415 : r.status, headers: cors });
      return new Response(r.body, { headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'public, max-age=604800' } });
    }
    const r = await fetch(target.href, { headers: { 'User-Agent': UA, 'Accept': 'text/html' }, redirect: 'follow', cf: { cacheTtl: 300, cacheEverything: true } });
    return new Response(r.body, {
      status: r.status,
      headers: { ...cors, 'Content-Type': r.headers.get('Content-Type') || 'text/html; charset=utf-8', 'X-Final-URL': r.url, 'Cache-Control': 'private, max-age=300' },
    });
  },
};

const usageKey = () => 'changed:' + new Date().toISOString().slice(0, 10);

// 記事をまとめて書き込む。PV・タイトル・画像が変わった行だけ更新する（変わらない行は書き込まない）。
async function ingest(env, body) {
  const now = Date.now();
  const items = (body.items || []).filter(x => x && typeof x.url === 'string' && /^https?:\/\//.test(x.url)).slice(0, 500);
  const stmt = env.DB.prepare(`
    INSERT INTO posts (url, title, img, pv, pv_at, ord, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5)
    ON CONFLICT(url) DO UPDATE SET
      pv = excluded.pv, pv_at = excluded.pv_at, title = excluded.title, img = excluded.img, updated_at = excluded.updated_at
    WHERE excluded.pv <> posts.pv OR excluded.title IS NOT posts.title OR excluded.img IS NOT posts.img`);
  const batch = items.map(x => stmt.bind(x.url, String(x.title || '').slice(0, 300), x.img || null, Math.max(0, x.pv | 0), now, Number.isFinite(x.ord) ? x.ord : now));
  let changed = 0;
  for (let i = 0; i < batch.length; i += 100) {
    const res = await env.DB.batch(batch.slice(i, i + 100));
    changed += res.reduce((s, r) => s + (r.meta?.changes || 0), 0);
  }
  // その日（UTC）に変更した行数を数えておく。収集役が D1 の書き込み枠の残りを見積もるのに使う
  if (changed) await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = CAST(meta.v AS INTEGER) + ?2").bind(usageKey(), changed).run();
  return { received: items.length, changed };
}

// since（ms）より後に変わった行を、(updated_at, id) 順に最大 limit 件返す。
// 行は配列 [id, url, title, img, pv, pv_at, ord] で返して転送量を減らす。
async function sync(env, q) {
  const since = Number(q.get('since')) || 0;
  const after = Number(q.get('after')) || 0;
  const limit = Math.min(Math.max(Number(q.get('limit')) || 5000, 1), 10000);
  const { results } = await env.DB.prepare(`
    SELECT id, url, title, img, pv, pv_at, ord, updated_at FROM posts
    WHERE updated_at > ?1 OR (updated_at = ?1 AND id > ?2)
    ORDER BY updated_at, id LIMIT ?3`).bind(since, after, limit).all();
  const last = results[results.length - 1];
  return {
    rows: results.map(r => [r.id, r.url, r.title, r.img, r.pv, r.pv_at, r.ord]),
    next: results.length === limit ? { since: last.updated_at, after: last.id } : null,
    cursor: last ? { since: last.updated_at, after: last.id } : { since, after },
    now: Date.now(),
  };
}
