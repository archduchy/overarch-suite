'use strict';
/* The first page in the app's own window, seen for a moment only: before any other page reads the browser storage it puts in what
   window-data/page.json has kept, then it goes on to the start page. The file wins where the two differ, because the engine writes
   its storage late, except for what this page had not handed over yet (kept:new). In a normal browser it only goes on. */
(async () => {
  for (const c of location.search.slice(1).split('&')) if (['dark', 'light', 'oa-reduced'].includes(c)) document.documentElement.classList.add(c); // the right ground from the first picture on
  const box = localStorage, end = Date.now() + 8000, wait = (ms) => new Promise((r) => setTimeout(r, ms)); let r = null;
  while (window.pywebview && !r && Date.now() < end) { try { r = await Promise.race([window.pywebview.api.page_start(), wait(5000)]); } catch { /* the file can't be read just now */ } if (!r) await wait(200); }
  if (r) try {
    const mine = +box.getItem('kept:n') || 0, own = new Set(mine === r.n ? JSON.parse(box.getItem('kept:new')) || [] : []);
    if (r.n < mine) box.setItem('kept:new', JSON.stringify(Object.keys(box))); // the file is gone or older: it gets everything anew (window.js takes out what is not for it)
    else for (const [k, v] of Object.entries(r.v)) if (!own.has(k) && box.getItem(k) !== v) box.setItem(k, v);
    box.setItem('kept:n', String(r.n)); if (!own.size && r.n >= mine) box.removeItem('kept:new');
  } catch { /* full */ }
  const root = document.documentElement.classList;
  if (window.pywebview && !box.getItem('look')) { box.setItem('look', root.contains('light') ? 'light' : 'dark'); box.setItem('calm', root.contains('oa-reduced') ? '1' : '0'); }
  location.replace('/' + location.hash);
})();
