(() => {
  if (window.testClip) return;
  let had = {}; // {type: text or Blob}
  const KEEP = 'test:clipboard'; // a test may go on to another page with what it copied; in the storage only on the way there
  try { had = JSON.parse(sessionStorage.getItem(KEEP)) || {}; sessionStorage.removeItem(KEEP); } catch (e) { if (e.name !== 'SecurityError') console.error(e); } // about:blank has no storage
  addEventListener('pagehide', () => { const t = Object.entries(had).filter(([, v]) => typeof v === 'string'); try { if (t.length) sessionStorage.setItem(KEEP, JSON.stringify(Object.fromEntries(t))); } catch (e) { console.error(e); } });
  const asBlob = (v, type) => (v instanceof Blob ? v : new Blob([v], { type }));
  const board = {
    async writeText(t) { had = { 'text/plain': String(t) }; },
    async readText() { return had['text/plain'] === undefined ? '' : asBlob(had['text/plain'], 'text/plain').text(); },
    async write(items) { const now = {}; for (const i of items) for (const t of i.types) { const b = await i.getType(t); now[t] = t === 'text/plain' ? await b.text() : b; } had = now; },
    async read() { return Object.keys(had).length ? [new ClipboardItem(Object.fromEntries(Object.entries(had).filter(([t]) => ClipboardItem.supports(t)).map(([t, v]) => [t, asBlob(v, t)])))] : []; },
  };
  if (navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: board, configurable: true }); // plain http has none, here neither

  const field = (n) => /^(INPUT|TEXTAREA)$/.test(n?.tagName || ''), doc = document, old = doc.execCommand;
  function act(what, bare) { // what the browser does for a key or a command: first the event, then its own way if the page has none
    const at = doc.activeElement || doc.body, d = new DataTransfer(); if (what === 'paste') for (const [t, v] of Object.entries(had)) if (bare && t !== 'text/plain') continue; else if (typeof v === 'string') d.setData(t, v); else d.items.add(new File([v], 'image.png', { type: t }));
    const e = new ClipboardEvent(what, { clipboardData: d, bubbles: true, cancelable: true, composed: true }); at.dispatchEvent(e);
    if (what === 'paste') { const t = d.getData('text/plain'); if (!e.defaultPrevented && t && (field(at) || at.isContentEditable)) old.call(doc, 'insertText', false, t); return true; }
    if (e.defaultPrevented) { had = Object.fromEntries([...d.types].filter((t) => t !== 'Files').map((t) => [t, d.getData(t)])); return true; }
    const t = field(at) ? at.value.slice(at.selectionStart, at.selectionEnd) : String(getSelection()); if (!t) return false; had = { 'text/plain': t }; if (what === 'cut' && (field(at) || at.isContentEditable)) old.call(doc, 'delete'); return true;
  }
  doc.execCommand = function (what, ...more) { const w = String(what).toLowerCase(); return ['copy', 'cut', 'paste'].includes(w) ? act(w) : old.call(doc, what, ...more); };
  addEventListener('keydown', (e) => { // the browser's own way is always stopped; the page sees the key as untouched and may still take it
    if (!e.isTrusted || e.altKey) return; const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const what = c && k === 'c' ? 'copy' : c && k === 'x' ? 'cut' : c && k === 'v' ? 'paste' : c && k === 'insert' ? 'copy' : e.shiftKey && k === 'insert' ? 'paste' : e.shiftKey && k === 'delete' ? 'cut' : ''; if (!what) return;
    e.preventDefault(); let taken = false; Object.defineProperty(e, 'preventDefault', { value: () => { taken = true; } }); Object.defineProperty(e, 'defaultPrevented', { get: () => taken });
    if (!(c && e.shiftKey && k !== 'v')) setTimeout(() => { if (!taken) act(what, c && e.shiftKey); }); // Ctrl+Shift+C is not a copy; Ctrl+Shift+V hands over the plain words only
  }, true);
  for (const w of ['copy', 'cut', 'paste']) addEventListener(w, (e) => { if (!e.isTrusted) return; e.stopImmediatePropagation(); if (w === 'paste') e.preventDefault(); testClip.reached++; console.error('The real clipboard was reached by a ' + w); }, true);
  window.testClip = { reached: 0, types: () => Object.keys(had) };
})();
