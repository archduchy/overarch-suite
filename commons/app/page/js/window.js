'use strict';
/* The app's own window on Windows. In a normal browser this file does nothing. A plain script, loaded right after suite.js, for both pages.
   It marks <html> with `inwin` before the first drawing, puts the kit's title bar in (a page without a .chrome block gets one), and tells the
   window's Python side about the look, so the frame has the same colours. --wbar: the height of the title bar, 0 in a browser.
   A page that has something to finish first sets window.beforeClose to a function giving a promise; the window waits 3 s for it at most.
   What the browser storage keeps goes to Python as well (window-data/page.json): the engine writes it up to some seconds late. */
(() => {
  if (!window.pywebview) return; // the app's own window; no browser has it
  const root = document.documentElement, S = window.Suite, make = S.el; root.classList.add('inwin'); root.style.setProperty('--wbar', '42px');
  if (!document.querySelector('.chrome')) {
    const c = make('header', 'chrome'), b = make('div', 'tbar'), t = make('span', 'wtitle'), r = make('div', 'tright'); r.hidden = true;
    t.append(make('span', 'wlogo', document.documentElement.dataset.name || document.title)); b.append(t); c.append(b, r); document.body.prepend(c);
  }
  let theme = '', less = null; // one after the other: both end up in the same small file
  const tell = async () => { const t = Look.light() ? 'light' : 'dark', c = Look.calm(); if (t !== theme) { theme = t; await S.call('win_theme', t); } if (c !== less) { less = c; await S.call('win_motion', c); } };
  const api = window.pywebview.api, box = localStorage, raw = Storage.prototype, wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- the browser storage, kept a second time. Not in KEPT: the host's key, links and their secrets. kept.py refuses them too.
  const KEPT = /^(?:(look|calm|home|loved|device|set|style|name|color|ownColor|emojis|export|tips|shareat|timer|votes)|(cam|read|chat|color):[\w-]{1,40}|[hg]\/q:[\w-]{1,40}:[\w-]{1,40})$/;
  const { setItem, removeItem, getItem } = raw, due = new Map(), mark = () => { try { setItem.call(box, 'kept:new', JSON.stringify([...due.keys()])); } catch (e) { console.error(e); } }; let soon = 0, busy = null, failed = 0;
  const send = () => { clearTimeout(soon); soon = 0; return busy ||= (async () => { // one after the other; what was not saved is sent again
    while (due.size) {
      const l = [...due.keys()], v = Object.fromEntries(due); due.clear(); let r = null; try { r = await api.page_keep(v); } catch (e) { console.error(e); }
      if (r && r.ok) { failed = 0; try { setItem.call(box, 'kept:n', String(r.n)); if (due.size) mark(); else removeItem.call(box, 'kept:new'); } catch (e) { console.error(e); } } else { if (++failed === 3) S.toast('Your settings could not be saved on the disk. Is it full?', { kind: 'error', ms: 9000 }); for (const k of l) if (!due.has(k)) due.set(k, getItem.call(box, k)); await wait(1500); }
    }
  })().finally(() => { busy = null; if (due.size) send(); }); };
  const changed = (k) => { if (!KEPT.test(k)) return; const more = !due.has(k); due.set(k, getItem.call(box, k)); if (more) mark(); if (!soon) soon = setTimeout(send, 200); };
  raw.setItem = function (k, v) { const was = this === box ? getItem.call(box, k) : null; setItem.call(this, k, v); if (this === box && was !== String(v)) changed(String(k)); };
  raw.removeItem = function (k) { const was = this === box ? getItem.call(box, k) : null; removeItem.call(this, k); if (was !== null) changed(String(k)); };
  try { for (const k of JSON.parse(getItem.call(box, 'kept:new')) || []) if (KEPT.test(k)) due.set(k, getItem.call(box, k)); } catch (e) { console.error(e); } if (due.size) send(); // the last page was left before it was through
  // Before the window closes, however it is closed: the page finishes, then its storage is on the disk
  let left = 0; window.leaveNow = async () => { try { if (window.beforeClose && Date.now() - left > 2000) await window.beforeClose(); } finally { left = Date.now(); if (due.size || busy) await Promise.race([send(), wait(700)]); } };

  const text = (b) => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = no; f.readAsDataURL(b); });
  window.saveFile = async (name, blob) => {
    name = [...name.replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 120).join('') || 'file'; let t = null, done = null;
    try {
      t = await api.save_begin(name); if (!t || (!t.ticket && !t.bad)) return false; if (t.bad) throw 0;
      for (let i = 0; i < blob.size; i += 2_999_997) { const r = await api.save_part(t.ticket, await text(blob.slice(i, i + 2_999_997))); if (!r || !r.ok) throw 0; }
      done = await api.save_end(t.ticket, true); if (!done || !done.ok) throw 0;
    } catch { if (t && t.ticket) api.save_end(t.ticket, false).catch(console.error); S.toast('The file could not be saved. Is there room on the disk, and may you write there?', { kind: 'error', ms: 6000 }); return false; }
    S.toast(`Saved: ${done.name}`, { kind: 'ok', ms: 8000, button: { text: 'Show in folder', run: async () => { let r = null; try { r = await api.save_show(t.ticket); } catch (e) { console.error(e); } if (!r || !r.ok) S.toast('The file is not there any more.', { kind: 'warn' }); } } }); return true;
  };

  // ---- full screen for a page's own button: the window's (F11), not the engine's, which would take the frame apart
  let full = null; const inFull = () => document.body.classList.contains('fs'), tellFull = () => document.dispatchEvent(new Event('fullscreenchange'));
  const switched = async (on) => { if (inFull() !== on) await S.fullscreen(); for (let i = 0; i < 60 && inFull() !== on; i++) await wait(50); return inFull() === on; };
  Object.defineProperty(document, 'fullscreenEnabled', { get: () => true }); Object.defineProperty(document, 'fullscreenElement', { get: () => full });
  Element.prototype.requestFullscreen = async function () { if (!await switched(true)) throw new TypeError('no full screen'); full = this; tellFull(); };
  document.exitFullscreen = async () => { full = null; await switched(false); tellFull(); };

  // ---- red lines under misspelled words: the row for both pages' Settings. The kit's menu learns of a switch only with the next page
  let red = null, first = null; S.ready(() => { if (api.win_parts) S.call('win_parts').then((p) => { if (p && p.words !== undefined) red = first = p.words; }); });
  window.wordsRow = () => (red === null ? [] : [S.row('Mark misspelled words', S.toggle(red, async (on) => { red = on; await S.call('win_spelling', on); if (on && !first) S.toast('Suggestions come with the next board you open', { kind: 'ok' }); }, 'Mark misspelled words'), 'English, with a word list on this PC. Right-click a marked word for help.')]);

  S.ready(() => {
    new MutationObserver(() => { if (full && !inFull()) { full = null; tellFull(); } }).observe(document.body, { attributeFilter: ['class'] }); // left with F11 or Esc
    S.init({ beforeClose: () => window.leaveNow() });
    const g = document.getElementById('gear'); if (g) g.remove(); // the pages have their own settings, the same as in a browser
    tell(); addEventListener('look', tell);
  });
})();
