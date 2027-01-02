'use strict';
/* Loaded first by both pages, as a plain script in the head: the look before the first drawing, and the keys the browser keeps.
   Load order: icons.js, icons-board.js, start.js in the head; suite.js at the end of the body; then the page's own module. */
(() => {
  const root = document.documentElement, get = (k) => { try { return localStorage.getItem(k); } catch (e) { console.error(e); return null; } }, put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { console.error(e); } };
  const own = root.classList.contains('light') || root.classList.contains('dark'); // the app's window has already put its look in
  const system = matchMedia('(prefers-color-scheme: light)'), wish = () => get('look') || 'auto';
  const wear = () => { const light = wish() === 'light' || (wish() === 'auto' && system.matches); root.classList.toggle('light', light); root.classList.toggle('dark', !light); dispatchEvent(new Event('look')); };
  if (!own) { wear(); root.classList.toggle('oa-reduced', get('calm') === '1'); system.addEventListener('change', wear); }
  // The kit takes F11 for its window. In a normal browser that key is the browser's.
  addEventListener('keydown', (e) => { if (e.key === 'F11' && !window.pywebview) e.stopImmediatePropagation(); }, true);
  // wish: 'auto' | 'light' | 'dark'. The event 'look' on window tells the page to draw again.
  const ways = () => { const two = [['dark', 'Dark'], ['light', 'Light']]; return root.classList.contains('inwin') ? two : [['auto', 'Automatic'], ...two]; };
  window.Look = { wish, ways, now: () => (root.classList.contains('inwin') ? (root.classList.contains('light') ? 'light' : 'dark') : wish()), light: () => root.classList.contains('light'), set(v) { put('look', v); wear(); }, calm: () => root.classList.contains('oa-reduced'), setCalm(on) { put('calm', on ? '1' : '0'); root.classList.toggle('oa-reduced', on); },
    icons(at = document) { for (const s of at.querySelectorAll('svg[data-ic]:empty')) { s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); for (const d of window.SuiteIcons[s.dataset.ic] || []) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); } } } };
})();
