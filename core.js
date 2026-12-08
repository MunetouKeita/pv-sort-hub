/* PV Sort 共通処理：HTMLから「1件分（リンク・タイトル・画像・PV）」とページ送りを取り出す */
function pvCore(CFG) {
  const PVRE = /(?:\bPV|\bviews?|閲覧数?|再生数?)\s*[:：(（]?\s*([\d,]+)|([\d,]+)\s*(?:PV\b|views?\b|回再生|回閲覧)/i;
  const num = t => parseInt(String(t || '').replace(/[^0-9]/g, ''), 10) || 0;
  const ITEM = 'article,li,tr,[class*=card],[class*=item],[class*=post],[class*=entry]';
  const good = el => (el.querySelector('a[href]') || el.closest('a[href]')) && el.querySelector('h1,h2,h3,h4,img');

  const pvCount = el => (el.textContent.match(new RegExp(PVRE.source, 'gi')) || []).length;
  const findItems = doc => {
    if (CFG.item) return [...doc.querySelectorAll(CFG.item)];
    const found = new Set();
    const w = doc.createTreeWalker(doc.body, 4);
    let n;
    while ((n = w.nextNode())) {
      const el = n.parentElement;
      if (!el || el.closest('#pvsort-overlay') || !PVRE.test(n.textContent)) continue;
      let it = el.closest(ITEM);
      while (it && !good(it)) it = it.parentElement?.closest(ITEM);
      if (!it) { it = el; while (it.parentElement && !good(it)) it = it.parentElement; }
      if (!good(it)) continue;
      // PVの数値を1つだけ含む範囲で、できるだけ外側の要素を1件分とする（サムネイルや見出しを含めるため）
      while (it.parentElement && it.parentElement !== doc.body && pvCount(it.parentElement) === 1) it = it.parentElement;
      found.add(it);
    }
    return [...found].filter(a => ![...found].some(b => b !== a && a.contains(b)));
  };

  const abs = (u, base) => { try { return new URL(u, base).href; } catch { return ''; } };

  const parse = (doc, base) => findItems(doc).map(it => {
    const a = it.querySelector('h1 a[href],h2 a[href],h3 a[href],h4 a[href]') || it.closest('a[href]') || it.querySelector('a[href]');
    const img = it.querySelector('img');
    const pvEl = CFG.pv && it.querySelector(CFG.pv);
    const m = pvEl ? null : [...it.textContent.matchAll(new RegExp(PVRE.source, 'gi'))].pop();
    const src = img && (img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('src'));
    return {
      href: a ? abs(a.getAttribute('href'), base).split('#')[0] : '',
      title: (it.querySelector('h1,h2,h3,h4')?.textContent || img?.alt || a?.title || a?.textContent || '').trim().replace(/\s+/g, ' '),
      img: src && !src.startsWith('data:') ? abs(src, base) : '',
      pv: pvEl ? num(pvEl.textContent) : num(m && (m[1] || m[2])),
    };
  }).filter(x => x.href);

  // 「2」ページ目へのリンクからURLの型を作り、同じ型のリンクの最大番号を最終ページとする
  const pager = (doc, base) => {
    if (CFG.page) return { last: Infinity, url: n => CFG.page.replace('{n}', n) };
    const links = [...doc.querySelectorAll('a[href]')].map(a => ({ a, href: abs(a.getAttribute('href'), base) }));
    const two = links.find(l => l.a.textContent.trim() === '2') || links.find(l => l.a.rel === 'next');
    if (!two) return { last: 1, url: () => '' };
    const re = /(^|\D)2(?=\D|$)/g;
    let mm, at = -1;
    while ((mm = re.exec(two.href))) at = mm.index + mm[1].length;
    if (at < 0) return { last: 1, url: () => '' };
    const pre = two.href.slice(0, at), post = two.href.slice(at + 1);
    const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pat = new RegExp('^' + rx(pre) + '(\\d+)' + rx(post) + '$');
    const last = Math.max(2, ...links.map(l => +(l.href.match(pat)?.[1] || 0)));
    return { last, url: n => pre + n + post };
  };

  // 1ページ目を読み、残りのページを並列（4本）で取得して1件ずつ集める
  // max: 取得ページ数の上限（Infinity で無制限）。signal: 中止用の AbortSignal
  const collect = async ({ firstUrl, max, fetchDoc, onProgress, signal }) => {
    const items = new Map();
    const add = list => list.forEach(x => { if (!items.has(x.href)) items.set(x.href, x); });
    const first = await fetchDoc(firstUrl, signal);
    add(parse(first.doc, first.base));
    if (!items.size) return { items: [], pages: 1, last: 1, cut: false, aborted: false };
    const pg = pager(first.doc, first.base);
    const total = Math.min(pg.last, max);
    let next = 2, done = 1, stop = false, fails = 0;
    const worker = async () => {
      while (!stop && !signal?.aborted && next <= total) {
        const n = next++;
        try {
          const r = await fetchDoc(pg.url(n), signal);
          const got = parse(r.doc, r.base);
          if (!got.length && pg.last === Infinity) stop = true;
          add(got);
          fails = 0;
        } catch (e) {
          if (signal?.aborted) break;
          if (pg.last === Infinity || ++fails >= 10) stop = true;  // 連続で失敗したら打ち切る
        }
        done++;
        onProgress && onProgress(done, total, items.size, items);
      }
    };
    await Promise.all([1, 2, 3, 4].map(worker));
    return { items: [...items.values()], pages: done, last: pg.last, cut: pg.last > max && !stop, aborted: !!signal?.aborted };
  };

  return { parse, pager, collect };
}
