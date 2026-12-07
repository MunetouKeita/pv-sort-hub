/* PV Sort ブックマークレット：開いている一覧ページで実行し、全ページを取得してPV順に表示する（__CORE__ に core.js が入る） */
(async () => {
  __CORE__
  const CFG = __CFG__;
  const ID = 'pvsort-overlay';
  const hp = new URLSearchParams(location.hash.slice(1));
  const max = parseInt(hp.get('max'), 10) || CFG.max || 30;
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  document.getElementById(ID)?.remove();

  const box = document.createElement('div');
  box.id = ID;
  box.innerHTML = `<style>
#${ID}{position:fixed;inset:0;z-index:2147483647;background:#111;color:#eee;overflow:auto;font:15px/1.5 system-ui,sans-serif;-webkit-overflow-scrolling:touch}
#${ID} header{position:sticky;top:0;background:#222;padding:10px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;border-bottom:1px solid #333}
#${ID} header b{flex:1;min-width:8em}
#${ID} button,#${ID} label{background:#333;color:#eee;border:1px solid #555;border-radius:8px;padding:6px 10px;font-size:14px}
#${ID} ol{list-style:none;margin:0;padding:0}
#${ID} li a{display:flex;gap:10px;padding:10px 12px;border-bottom:1px solid #2a2a2a;color:#eee;text-decoration:none}
#${ID} .r{min-width:2.2em;color:#888;font-weight:700}
#${ID} img{width:96px;height:54px;object-fit:cover;border-radius:4px;flex:none;background:#333}
#${ID}.nothumb img{display:none}
#${ID} .t{font-size:14px}
#${ID} .m{font-size:12px;color:#f0a040;margin-top:2px}
</style>
<header><b>PV順</b>
<label><input type="checkbox" id="${ID}-th" checked> 画像</label>
<button id="${ID}-x">閉じる</button>
<div id="${ID}-st" style="width:100%;font-size:12px;color:#aaa">読み込み中…</div></header><ol></ol>`;
  document.body.appendChild(box);
  const st = box.querySelector('#' + ID + '-st');
  const ol = box.querySelector('ol');
  box.querySelector('#' + ID + '-x').onclick = () => box.remove();
  box.querySelector('#' + ID + '-th').onchange = e => box.classList.toggle('nothumb', !e.target.checked);

  const fetchDoc = async u => {
    const r = await fetch(u, { credentials: 'include' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { doc: new DOMParser().parseFromString(await r.text(), 'text/html'), base: r.url || u };
  };

  try {
    const res = await pvCore(CFG).collect({
      firstUrl: location.href.split('#')[0], max, fetchDoc,
      onProgress: (d, t, c) => { st.textContent = `取得中… ${d}/${t === Infinity ? '?' : t}ページ（${c}件）`; }
    });
    if (!res.items.length) { st.textContent = 'PVの数値が見つかりませんでした。ハブの詳細設定でセレクタを指定してください。'; return; }
    ol.innerHTML = res.items.sort((a, b) => b.pv - a.pv).map((x, i) =>
      `<li><a href="${esc(x.href)}" target="_blank" rel="noopener"><span class="r">${i + 1}</span><img loading="lazy" alt="" src="${esc(x.img)}"><div><div class="t">${esc(x.title)}</div><div class="m">PV ${x.pv.toLocaleString()}</div></div></a></li>`).join('');
    st.textContent = `${res.items.length}件（${res.pages}ページ取得）` + (res.cut ? ` ※上限${max}ページで打ち切り` : '');
  } catch (e) {
    st.textContent = 'エラー: ' + e.message;
  }
})();
