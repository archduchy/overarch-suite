'use strict';
// The hub's page. It draws what Python tells it (text only, never markup) and sends back an action and an app's id.
// Title bar, Settings, theme, motion and the other shared parts are Suite (suite.js).
(() => {
  const $ = (id) => document.getElementById(id);
  const { call, el, when } = Suite;
  const STATE = {
    open: ['Open', 'ok'], closed: ['Closed', ''], starting: ['Starting', ''], closing: ['Closing', ''],
    hung: ['Not responding', 'bad'], background: ['No window', 'warn'], unknown: ['Not known', 'warn'], missing: ['Not found', 'bad'],
  };
  const SERVER = {
    on: 'Its server runs in the background. Close and Restart only touch the window.',
    off: 'Its server is off. Opening the window starts it, and closing leaves it running.',
    other: 'Another program is using its server\u2019s port.',
  };
  let info = window.HUB_INFO || { apps: [], name: 'Overarch', rev: -1 };
  let cards = new Map(), sel = '', timer = 0, polling = false, asked = Date.now();

  function version(n, v) { // the number an app keeps for itself; nothing when there is none
    const t = v ? 'v' + v : '';
    if (n.textContent !== t) n.textContent = t;
    n.hidden = !t;
  }
  function wordmark(h, w) { // the app's drawn name in place of the typed one, which stays for screen readers
    const k = 20 / w.base; // the tall letters of every name are 20px high
    for (const look of ['dark', 'light']) {
      const i = el('img', 'word ' + look); i.alt = ''; i.draggable = false;
      i.style.cssText = 'width:' + (Math.ceil(w.w * k) + 1) + 'px;height:' + w.h * k + 'px;vertical-align:' + (w.base - w.h) * k + 'px';
      i.onerror = () => h.classList.remove('mark'); // a picture that will not draw: the typed name again
      i.src = w[look]; h.append(i);
    }
    h.classList.add('mark');
  }
  function dates() { // last updates, also refreshed now and then while the hub stays open
    for (const a of info.apps) {
      const k = cards.get(a.id); if (!k) continue;
      k.meta.hidden = !a.update; if (!a.update) continue;
      const note = a.update.note ? ' \u00b7 ' + a.update.note : '';
      k.meta.textContent = (a.update.kind === 'files' ? 'Changed ' : 'Updated ') + when(a.update.at) + note; // never "version": that is the number by the name
      k.meta.title = when(a.update.at, true) + note;
    }
  }
  function build() {
    $('wtitle').textContent = info.name; version($('wver'), info.version);
    const grid = $('grid'); grid.textContent = ''; cards = new Map();
    for (const a of info.apps) {
      const c = el('section', 'card'), top = el('div', 'head'), who = el('div', 'who');
      let pic;
      if (a.icon) { pic = el('img', 'ico'); pic.alt = ''; pic.draggable = false; pic.src = a.icon; }
      else { pic = el('span', 'ico', a.name.slice(0, 1)); pic.setAttribute('aria-hidden', 'true'); }
      const h = el('h2'); h.id = 'n-' + a.id; c.setAttribute('aria-labelledby', h.id);
      h.append(el('span', 'name', a.name)); if (a.wordmark) wordmark(h, a.wordmark);
      const line = el('div', 'nameline'), ver = el('span', 'ver'); version(ver, a.version); line.append(h, ver); who.append(line);
      if (a.beta) { const t = el('span', 'beta', 'Beta'); t.id = 'b-' + a.id; h.after(t); c.setAttribute('aria-labelledby', h.id + ' ' + t.id); }
      const badge = el('span', 'badge'); top.append(pic, who, badge);
      const about = el('p', 'about', a.about), meta = el('p', 'meta'), srv = el('p', 'srv');
      srv.hidden = !a.has_server;
      const msg = el('div', 'msg notice'), mt = el('span'), mx = el('button', 'x'); mx.type = 'button'; mx.title = 'Dismiss'; mx.setAttribute('aria-label', 'Dismiss');
      mx.append(Suite.icon('x')); msg.append(mt, mx); msg.hidden = true; mx.onclick = () => act('dismiss', a.id);
      const acts = el('div', 'acts');
      const b = (label, action, cls) => { const x = el('button', cls === 'iconbtn' ? cls : 'btn ' + (cls || ''), label); x.type = 'button'; x.setAttribute('aria-label', label + ' ' + a.name); x.onclick = () => act(action, a.id); acts.append(x); return x; };
      const main = b('Open', 'open', 'main'), re = b('Restart', 'restart', 're'), cl = b('Close', 'close', 'cl'), be = b('Beta', 'beta', 'be'), fo = b('', 'folder', 'iconbtn');
      fo.append(Suite.icon('folder')); fo.title = 'Open its folder: ' + a.folder; fo.setAttribute('aria-label', 'Open the folder of ' + a.name);
      be.setAttribute('aria-label', 'Beta of ' + a.name); be.disabled = true;
      c.append(top, about, meta, srv, msg, acts); grid.append(c);
      cards.set(a.id, { a, c, ver, badge, meta, srv, msg, mt, main, re, cl, be, said: '', bsaid: '' });
    }
    dates(); sift();
  }
  function beta(k, t, news) { // the unfinished newer build, a program of its own: its button opens it or brings it forward
    const up = t.state === 'open' || t.state === 'hung', wait = !up && (t.state === 'starting' || !!t.busy);
    const tip = t.why || (up ? 'Show' : wait ? 'Starting' : 'Open') + ' the beta' + (t.version ? ', v' + t.version : '');
    if (k.be.title !== tip) k.be.title = tip;
    k.be.disabled = !!t.why || wait;
    k.be.classList.toggle('on', up); k.be.classList.toggle('wait', wait);
    const word = up ? 'Open' : wait ? 'Starting' : 'Closed';
    if (k.bsaid && k.bsaid !== word) news.push(k.a.name + ' beta: ' + word);
    k.bsaid = word;
  }
  function draw(s) {
    if (s.error) $('banner').textContent = s.error + ' Overarch keeps the list it had.'; Suite.show($('banner'), !!s.error);
    let open = 0, closed = 0; const news = [];
    version($('wver'), s.version);
    for (const r of s.apps) {
      const k = cards.get(r.id); if (!k) continue;
      version(k.ver, r.version);
      const up = r.state === 'open' || r.state === 'hung', gone = r.missing && r.state === 'closed';
      if (up) open++;
      if (r.state === 'closed' && !r.busy) closed++;
      let [word, kind] = STATE[gone ? 'missing' : r.state] || STATE.unknown;
      if (up && r.busy === 'close') [word, kind] = STATE.closing;
      if (r.busy === 'restart') [word, kind] = ['Restarting', '']; // the whole way, also while it has no window
      if (r.state === 'open' && r.windows > 1 && !r.busy) word = r.windows + ' windows';
      if (k.badge.textContent !== word) { k.badge.textContent = word; if (k.said) news.push(k.a.name + ': ' + word); k.said = word; }
      k.badge.dataset.k = kind;
      const label = up ? 'Show' : 'Open';
      if (k.main.textContent !== label) { k.main.textContent = label; k.main.setAttribute('aria-label', label + ' ' + k.a.name); }
      k.main.classList.toggle('primary', !up);
      k.main.disabled = r.state === 'starting' || r.busy === 'open' || (!!r.busy && !up);
      k.re.disabled = k.cl.disabled = !!r.busy || !up;
      k.c.classList.toggle('up', up && !r.busy); // lights Show, Restart and Close
      if (k.a.has_server) k.srv.textContent = SERVER[r.server] || '';
      beta(k, r.beta_build || { why: 'No beta right now' }, news);
      const m = r.message; // the text stays while its box closes
      if (m) { k.msg.dataset.k = m.kind === 'error' ? 'bad' : 'warn'; if (k.told !== m.text) { k.mt.textContent = m.text; news.push(m.text); } }
      k.told = m ? m.text : ''; Suite.show(k.msg, !!m);
    }
    $('count').textContent = s.apps.length ? open + ' of ' + s.apps.length + ' open' : '';
    $('all').disabled = s.opening_all || !closed; $('all').textContent = s.opening_all ? 'Opening\u2026' : 'Open all';
    if (news.length) $('say').textContent = news.join('. ');
  }
  const fixed = (i) => JSON.stringify([i.name, i.apps.map((a) => ({ ...a, update: 0, version: 0 }))]); // what only a rebuild of the tiles can show
  async function poll() {
    clearTimeout(timer);
    if (polling) return;
    polling = true;
    const s = await call('hub_state'), ok = s && s.apps;
    if (ok) {
      if (s.rev !== info.rev || Date.now() - asked > 3e5) {
        const i = await call('hub_info');
        if (i && i.apps) { const same = i.rev === info.rev || fixed(i) === fixed(info); info = i; asked = Date.now(); if (same) dates(); else build(); }
      }
      draw(s);
    }
    polling = false;
    clearTimeout(timer);
    const lively = ok && (s.opening_all || s.apps.some((r) => [r, r.beta_build].some((x) => x && (x.busy || x.state === 'starting' || x.state === 'closing'))));
    if (!document.hidden) timer = setTimeout(poll, lively ? 450 : 1500);
  }
  async function act(action, id) { await call('hub_do', action, id || ''); if (polling) setTimeout(poll, 150); else poll(); }

  // ---- search: type anywhere, arrows move the mark, Enter opens it
  const q = $('q');
  const shown = () => info.apps.filter((a) => !cards.get(a.id).c.hidden);
  function mark(id) {
    sel = id;
    for (const [k, v] of cards) v.c.classList.toggle('sel', k === id);
    if (id) { cards.get(id).c.scrollIntoView({ block: 'nearest' }); $('say').textContent = cards.get(id).a.name; }
  }
  function sift() {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    const rank = (a) => (a.name.toLowerCase().startsWith(words[0]) ? 0 : a.old_name.toLowerCase().startsWith(words[0]) ? 1 : 2);
    for (const { a, c } of cards.values()) { const t = (a.name + ' ' + a.old_name + ' ' + a.about + (a.beta ? ' beta' : '')).toLowerCase(); c.hidden = !words.every((w) => t.includes(w)); }
    const l = shown(); $('empty').hidden = !!l.length || !info.apps.length;
    mark(words.length && l.length ? [...l].sort((x, y) => rank(x) - rank(y))[0].id : '');
  }
  const taste = () => !!window.Taste && Taste.on(); // the other view (taste.js) has its own keys and its own search
  const filter = () => Suite.list($('grid'), sift);
  q.addEventListener('input', () => { Suite.settings(false); if (!taste()) filter(); });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const at = document.activeElement, inQ = at === q, onBtn = at && at.tagName === 'BUTTON', ctrl = e.ctrlKey && !e.altKey && !e.shiftKey;
    if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); Suite.settings(false); q.focus(); q.select(); return; }
    if (taste()) return;
    if (ctrl && /^[1-9]$/.test(e.key)) { const a = info.apps[+e.key - 1]; if (a && !e.repeat) { e.preventDefault(); act('open', a.id); } return; }
    if (Suite.busy()) return;
    if (e.key === 'Escape') { // clears the search, then the mark; what is left over leaves full screen
      if (q.value) { q.value = ''; filter(); } else if (sel || inQ) { mark(''); q.blur(); } else return;
      e.preventDefault(); return;
    }
    if (/^Arrow/.test(e.key) && !e.ctrlKey && !e.altKey && !(inQ && q.value && /Left|Right/.test(e.key))) {
      const l = shown(); if (!l.length) return;
      e.preventDefault(); if (onBtn) at.blur();
      const i = l.findIndex((a) => a.id === sel);
      if (i < 0) { mark(l[0].id); return; }
      const cols = new Set(l.map((a) => cards.get(a.id).c.offsetLeft)).size, next = l[i + { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key]];
      if (next) mark(next.id);
      return;
    }
    if (e.key === 'Enter' && !onBtn && sel && !e.repeat) { e.preventDefault(); const id = sel; q.value = ''; filter(); act('open', id); return; }
    if (!inQ && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1 && e.key !== ' ') q.focus();
  });
  $('all').onclick = () => act('open_all');
  // refresh: a second press while it reads does nothing. No words.
  const again = $('refresh'); let reading = false;
  again.onclick = async () => { if (reading) return; reading = true; again.setAttribute('aria-busy', 'true'); await act('refresh'); reading = false; again.removeAttribute('aria-busy'); };
  addEventListener('focus', poll);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  document.addEventListener('dragover', (e) => e.preventDefault()); document.addEventListener('drop', (e) => e.preventDefault());

  const apps = () => Suite.card('App list', [
    Suite.row('Apps on this page', Suite.btn('Edit', '', () => act('settings')), 'Opens the list (apps.json) in your text editor. A change shows here by itself.'),
  ]);
  const keys = () => {
    const l = el('dl', 'kbds');
    for (const [k, what] of [['Ctrl K', 'Search. Typing anywhere does the same.'], ['Enter', 'Open the marked app'], ['Ctrl 1 to 9', 'Open that app of the list'], ['F11', 'Full screen']]) { const t = el('dt'); t.append(el('kbd', '', k)); l.append(t, el('dd', '', what)); }
    return Suite.card('Keys', l);
  };
  // ---- Claude: asked the first time Overarch opens and never again; after that only the box in Settings. Python keeps count.
  const YOURS = 'Claude can then open and close your apps, look things up in them, and change designs or answer notes in some of them when you ask it to. Anything Claude reads in your apps becomes part of your chat with it.';
  const HOW = { starting: 'Getting ready\u2026', closing: 'Closing Claude\u2026', linking: 'Linking your apps with Claude\u2026', opening: 'Opening Claude again\u2026', waiting: 'Testing: waiting for Claude to open the link\u2026' };
  const RESTART = 'Claude only sees the link after a restart. Without one, that is the next time you open Claude. With one, it closes and opens again by itself now.';
  const ends = (s) => (s.sessions ? `Restarting ends ${s.sessions === 1 ? 'the Code session that is' : `the ${s.sessions} Code sessions that are`} open in Claude.` : 'Restarting stops anything Claude is working on.');
  const NO_ANSWER = { ok: false, text: 'That did not work. Try again in a moment.' };
  async function linkClaude(word, say) { // a program of its own does it; the page asks how far it is
    const r = await Suite.callLong('hub_link', word); if (word === 'unlink') return r || NO_ANSWER;
    if (!r || !r.busy) return NO_ANSWER;
    return follow(say);
  }
  const hearing = new Set(); let run = null; // the result comes once, so the question and the Settings box share one asker
  function follow(say) { hearing.add(say); run = run || howFar((t) => hearing.forEach((f) => f(t))).finally(() => { run = null; hearing.clear(); }); return run; }
  async function howFar(say) {
    for (let none = 0; none < 20;) {
      const h = await Suite.callLong('hub_link', 'how');
      if (h && h.step === 'done') return h.result;
      if (h && h.step) { none = 0; say(HOW[h.step] || HOW.starting); } else none++;
      await new Promise((go) => setTimeout(go, 500));
    }
    return NO_ANSWER;
  }
  const promptButton = () => Suite.btn('Copy setup prompt', '', async () => {
    const r = await Suite.callLong('hub_link', 'prompt');
    try { await navigator.clipboard.writeText(r.prompt); Suite.toast('Copied. Paste it into a Code session in Claude.', { kind: 'ok', ms: 9000 }); }
    catch (e) { Suite.toast('It could not be copied. Try again.', { kind: 'error' }); }
  });
  async function askClaude() {
    const s = await Suite.callLong('hub_link', 'ask'); if (!s || !s.ask) return;
    const title = 'Link your apps with your Claude?', h = el('h3', 'asktitle', title), said = el('p', 'ask'), row = el('div', 'btns'), cost = s.claude && s.open ? [el('p', 'notice', ends(s))] : [];
    said.textContent = s.claude ? YOURS + (s.open ? '\n\n' + RESTART : '') + '\n\nThis adds one entry to Claude\u2019s settings and keeps a copy of them. You can undo it in Settings.'
      : s.note + '\n\nIf you get Claude later, you can link them in Settings.';
    let busy = false;
    const no = Suite.btn(s.claude ? 'Not now' : 'OK', '', () => d.close());
    const go = async (word) => {
      busy = true; for (const b of row.children) b.disabled = true; for (const c of cost) c.remove();
      h.textContent = 'Linking'; d.el.setAttribute('aria-label', 'Linking'); said.setAttribute('role', 'status'); said.textContent = HOW.starting;
      const r = await linkClaude(word, (t) => { if (said.textContent !== t) said.textContent = t; }); busy = false;
      if (r.ok && r.tested) { d.close(); Suite.toast(r.text, { kind: 'ok', ms: 12000 }); return; }
      h.textContent = r.ok ? 'Linked, not fully tested yet' : 'Not linked'; d.el.setAttribute('aria-label', h.textContent);
      said.textContent = r.text + '\n\nYou can try again in Settings, or copy the setup prompt and let Claude look at it.'; said.setAttribute('role', 'alert');
      no.textContent = 'Close'; no.disabled = false; row.replaceChildren(no, promptButton()); no.focus();
    };
    row.append(no);
    if (s.claude && s.open) row.append(Suite.btn('Link and restart Claude', '', () => go('link')));
    if (s.claude) row.append(Suite.btn(s.open ? 'Link without a restart' : 'Link', 'primary', () => go('stay'))); // the dialog puts the keyboard on it: one Enter never ends a session
    const d = Suite.dialog({ quick: true, wide: !!(s.claude && s.open), mayClose: () => !busy, body: [h, said, ...cost, row] });
    d.el.setAttribute('aria-label', title);
  }
  const claude = () => { // always there; built anew each time Settings opens, so it says what is true now
    const ctl = el('div', 'linkctl'), hint = el('span', '', 'Looking\u2026'), line = Suite.row('Your Claude', ctl, ''), c = Suite.card('Claude', [line]); line.classList.add('linkrow');
    c.querySelector('.lab').after(el('div', 'hint')); c.querySelector('.hint').append(hint); hint.setAttribute('role', 'status');
    const say = (t) => { if (hint.textContent !== t) hint.textContent = t; };
    const show = (s, text) => {
      ctl.textContent = '';
      if (!s || !('claude' in s)) { hint.textContent = 'The link is not available here.'; return; }
      const whole = s.linked && !s.part, again = s.claude && s.open && !(whole && s.tested);
      if (whole) ctl.append(el('span', 'badge linked', s.tested ? 'Connected' : 'Not tested yet'));
      say((text || [s.said, s.note].filter(Boolean).join(' ') || YOURS) + (again ? ` ${RESTART} ${ends(s)}` : ''));
      const act = (word, name) => ctl.append(Suite.btn(name, '', async () => {
        for (const x of ctl.querySelectorAll('button')) x.disabled = true;
        const r = await linkClaude(word, say); show('claude' in r ? r : s, r.text); const n = ctl.querySelector('button'); if (n) n.focus({ preventScroll: true });
      }));
      if (s.claude) act('stay', whole ? 'Test' : s.open ? 'Link without a restart' : 'Link');
      if (again) act('link', whole ? 'Restart Claude and test' : 'Link and restart Claude');
      if (s.claude && !(whole && s.tested)) ctl.append(promptButton());
      if (s.linked) act('unlink', 'Unlink');
    };
    Suite.callLong('hub_link', 'state').then((s) => {
      show(s); if (!s || !s.busy) return;
      for (const x of ctl.querySelectorAll('button')) x.disabled = true;
      follow(say).then((r) => show('claude' in r ? r : s, r.text));
    });
    return c;
  };
  // the update notice (update.js): only where the hub has one, so in no copy that the installer didn't make
  const updates = info.updates ? [() => Updates.card()] : [];
  Suite.init({ cards: [claude, apps, ...updates, keys, () => Taste.keys()] });
  if (updates.length) Updates.start($('update'), () => { if (taste()) Taste.go('apps'); });
  build(); Suite.ready(() => { poll(); askClaude(); });
})();
