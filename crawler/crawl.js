// PV Sort 収集役：一覧ページを巡回して記事（タイトル・画像・PV）を D1 に保存する。
// GitHub Actions で定期実行する。公開リポジトリのログは誰でも読めるので、URLやタイトルは出力しない（件数だけ）。
//
// 環境変数（GitHub の Secrets から渡す）:
//   LIST_URL   … 一覧の1ページ目のURL（全記事が並ぶ一覧。例：https://example.com/?s= ）
//   API_BASE   … Worker のURL
//   INGEST_KEY … Worker に書き込むための鍵
// 調整用（省略可）:
//   HEAD=30     毎回取り直す先頭ページ数（新着と、PVが伸びやすい新しめの記事）
//   BACKFILL=600 初回取り込みで1回に進めるページ数
//   ROTATE=250  初回取り込みが終わった後、古いページを1回に巡回するページ数
//   CONC=2      同時に取得する数
//   WRITE_LIMIT=95000 D1 の1日（UTC）の書き込み行数の上限の目安。無料枠は10万行。超えそうなら取り込むページを減らす
//   SITE_CFG    詳細設定（JSON：{"item":"","pv":"","page":""}）
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const env = k => process.env[k] || '';
const num = (k, d) => parseInt(env(k), 10) || d;
const HEAD = num('HEAD', 30), BACKFILL = num('BACKFILL', 600), ROTATE = num('ROTATE', 250), CONC = num('CONC', 2);
const WRITE_LIMIT = num('WRITE_LIMIT', 95000);
const WRITES_PER_ROW = 3, WRITES_PER_PAGE = 30, HEAD_RESERVE = 3000;  // 1行の追加・更新でインデックス分も含め約3行書く
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const pvCore = new Function(fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8') + '\nreturn pvCore;')();
const core = pvCore(JSON.parse(env('SITE_CFG') || '{}'));

const fetchDoc = async (u, tries = 3) => {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept': 'text/html' }, redirect: 'follow' });
      if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
      const dom = new JSDOM(await r.text(), { url: r.url });
      return { doc: dom.window.document, base: r.url, close: () => dom.window.close() };
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(2000 * i);
    }
  }
};

const api = async (p, opt = {}) => {
  const r = await fetch(env('API_BASE').replace(/\/$/, '') + p, {
    ...opt, headers: { 'Authorization': 'Bearer ' + env('INGEST_KEY'), 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error('API ' + p + ' ' + r.status);
  return r.json();
};

(async () => {
  for (const k of ['LIST_URL', 'API_BASE', 'INGEST_KEY']) if (!env(k)) throw new Error(k + ' が未設定です');
  const runStart = Date.now();
  const state = await api('/api/state');
  const usedWrites = (state._changedToday || 0) * WRITES_PER_ROW;
  delete state._changedToday;
  // 今日の書き込み枠の残りから、先頭ページ以外に使えるページ数を決める
  const budget = Math.max(0, Math.floor((WRITE_LIMIT - usedWrites - HEAD_RESERVE) / WRITES_PER_PAGE));
  state.epoch = state.epoch || runStart;          // 初回取り込みの掲載順キーの基準
  if (state.backfillNext === undefined) state.backfillNext = HEAD + 1;

  const first = await fetchDoc(env('LIST_URL'));
  const pg = core.pager(first.doc, first.base);
  const last = Number.isFinite(pg.last) ? pg.last : HEAD;
  const pageUrl = n => n === 1 ? env('LIST_URL') : pg.url(n);

  // 今回取得するページ： 先頭 HEAD ページ ＋（初回取り込み中なら続き、終わっていれば古いページの巡回）
  const pages = [];
  for (let n = 1; n <= Math.min(HEAD, last); n++) pages.push(n);
  let mode, from, to;
  const prev = { backfillNext: state.backfillNext, rotNext: state.rotNext };
  if (state.backfillNext > 0) {
    mode = 'backfill'; from = Math.max(HEAD + 1, state.backfillNext - 3); to = Math.min(last, from + Math.min(BACKFILL, budget) - 1);
    state.backfillNext = to < from ? prev.backfillNext : to >= last ? 0 : to + 1;
  } else {
    mode = 'rotate'; from = Math.max(HEAD + 1, state.rotNext || HEAD + 1); if (from > last) from = HEAD + 1;
    to = Math.min(last, from + Math.min(ROTATE, budget) - 1);
    state.rotNext = to < from ? prev.rotNext : to >= last ? HEAD + 1 : to + 1;
  }
  for (let n = from; n <= to; n++) pages.push(n);

  // 掲載順キー：先頭は今回の時刻から、それ以外は初回の基準時刻から、並び順の分だけ引く
  const perPage = core.parse(first.doc, first.base).length || 10;
  first.close();
  let buf = [], sent = 0, changed = 0, fetched = 0, failed = 0, found = 0, ingestErr = '', minFailed = Infinity;
  const flush = async (force) => {
    while (buf.length >= 200 || (force && buf.length)) {
      const chunk = buf.splice(0, 200);
      const r = await api('/api/ingest', { method: 'POST', body: JSON.stringify({ items: chunk }) });
      sent += r.received; changed += r.changed;
    }
  };
  const queue = [...pages];
  const worker = async () => {
    while (queue.length) {
      const n = queue.shift();
      try {
        const r = await fetchDoc(pageUrl(n));
        const items = core.parse(r.doc, r.base);
        r.close();
        const base = n <= HEAD ? runStart : state.epoch;
        items.forEach((x, i) => buf.push({ url: x.href, title: x.title, img: x.img, pv: x.pv, ord: base - ((n - 1) * perPage + i) }));
        found += items.length; fetched++;
        await flush(false);
      } catch (e) {
        failed++;
        if (/^API /.test(e.message)) ingestErr = e.message.replace(/\S+\s/, '');
        else if (n > HEAD) minFailed = Math.min(minFailed, n);
      }
      await sleep(300);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  try { await flush(true); } catch (e) { failed++; ingestErr = e.message.replace(/\S+\s/, ''); }
  // 書き込みに失敗したら進み具合を戻し、次回同じ範囲をやり直す（保存済みで変わらない行は書き込まれないので負担は小さい）。
  // ページの取得だけが失敗したときは、最初に失敗したページから次回やり直す。
  if (ingestErr) Object.assign(state, prev);
  else if (minFailed !== Infinity) {
    if (mode === 'backfill') state.backfillNext = minFailed; else state.rotNext = minFailed;
  }
  await api('/api/state', { method: 'POST', body: JSON.stringify(state) });

  const sec = Math.round((Date.now() - runStart) / 1000);
  console.log(`mode=${mode} pages=${pages.length} (head ${Math.min(HEAD, last)} + ${from}-${to} of ${last}) fetched=${fetched} failed=${failed} items=${found} sent=${sent} changed=${changed} time=${sec}s budget_pages=${budget} used_writes_before=${usedWrites} next=${mode === 'backfill' ? state.backfillNext : state.rotNext}${ingestErr ? ' ingest_error=' + ingestErr : ''}`);
  if (fetched === 0) process.exit(1);
})().catch(e => { console.log('error: ' + (e.message || e.name).replace(/https?:\/\/\S+/g, '<url>')); process.exit(1); });
