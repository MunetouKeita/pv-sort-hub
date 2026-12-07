// PV Sort 中継サーバー（Cloudflare Workers）
// ブラウザから直接読めない一覧ページのHTMLを取得して、ハブページに返す（PC版のHTMLを取るためデスクトップのUAを送る）。
// 設定（Cloudflareのダッシュボード、またはwranglerのsecretで指定。リポジトリには書かない）:
//   ALLOW_HOSTS  … 取得を許可するホスト名（カンマ区切り。サブドメインも許可）
//   ALLOW_ORIGIN … 呼び出しを許可するハブページのオリジン（例: https://<user>.github.io）
export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowOrigin = (env.ALLOW_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowOrigin.includes(origin) ? origin : (allowOrigin[0] || ''),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Expose-Headers': 'X-Final-URL',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'GET') return new Response('method not allowed', { status: 405, headers: cors });
    if (allowOrigin.length && !allowOrigin.includes(origin)) return new Response('origin not allowed', { status: 403, headers: cors });

    let target;
    try { target = new URL(new URL(req.url).searchParams.get('url')); }
    catch { return new Response('bad url', { status: 400, headers: cors }); }
    const hosts = (env.ALLOW_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const ok = /^https?:$/.test(target.protocol) && hosts.some(h => target.hostname === h || target.hostname.endsWith('.' + h));
    if (!ok) return new Response('host not allowed', { status: 403, headers: cors });

    const r = await fetch(target.href, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'Accept': 'text/html' },
      redirect: 'follow',
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    return new Response(r.body, {
      status: r.status,
      headers: { ...cors, 'Content-Type': r.headers.get('Content-Type') || 'text/html; charset=utf-8', 'X-Final-URL': r.url, 'Cache-Control': 'private, max-age=300' },
    });
  },
};
