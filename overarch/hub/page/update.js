// The update notice: a strip above the tiles and a card in Settings. Everything it says comes from hub/updates.py; the page only
// draws it, always as text, and sends back one word when a button is pressed.
// Updates.start(host, show): host is the empty strip; show() brings the view with it to the front.
window.Updates = (() => {
  'use strict';
  const { el, btn } = Suite;
  const FAST = 1000, CALM = 5000; // ms until it asks again: while something goes on, and else
  let host = null, show = () => {}, now = null, drawn = '', said = '', quarter = 0, timer = 0, asked = 0, card = null;
  const polite = el('div', 'sr'), loud = el('div', 'sr');
  polite.setAttribute('role', 'status'); loud.setAttribute('role', 'alert');

  async function send(word) {
    clearTimeout(timer); const mine = ++asked;
    const s = await Suite.call('hub_update', word);
    if (mine !== asked) return; // a later press has its own answer
    if (s && s.ok) { now = s; draw(); }
    timer = setTimeout(send, now && now.busy ? FAST : CALM, 'state');
  }

  function press(word, b) {
    if (b.getAttribute('aria-disabled') === 'true') return;
    b.setAttribute('aria-disabled', 'true'); // not "disabled": the keyboard would lose its place
    send(word).finally(() => b.removeAttribute('aria-disabled'));
  }

  function build(s) {
    const inside = host.contains(document.activeElement), box = el('div', 'say'), head = el('p');
    head.append(el('b', '', s.bold)); box.append(head);
    if (s.news.length) {
      const n = el('div', 'new'), list = el('ul'); n.append(el('p', '', "What's new:"), list);
      for (const line of s.news) list.append(el('li', '', line));
      box.append(n, el('p', 'text'));
    } else head.append(' ', el('span', 'text'));
    box.append(el('p', 'more'));
    if (s.part !== null) {
      const bar = el('div', 'bar'); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', 'Download'); bar.append(el('i')); box.append(bar);
    }
    const acts = el('div', 'acts2');
    s.buttons.forEach(([word, label], i) => { const b = btn(label, i || word === 'stop' || word === 'later' ? '' : 'primary', () => press(word, b)); b.dataset.word = word; acts.append(b); });
    host.replaceChildren(box, ...(s.buttons.length ? [acts] : []));
    host.dataset.k = s.bad ? 'bad' : 'info'; host.dataset.kind = s.kind;
    if (inside) (acts.querySelector('button') || host).focus({ preventScroll: true });
  }

  function draw() {
    const s = now.strip;
    if (!s) {
      const inside = host.contains(document.activeElement);
      if (inside) { const next = document.querySelector('main button:not([disabled])'); host.hidden = true; if (next) next.focus({ preventScroll: true }); }
      host.hidden = true; host.replaceChildren(); drawn = said = polite.textContent = loud.textContent = '';
    } else {
      const shape = JSON.stringify([s.kind, s.news, s.buttons, s.part !== null]);
      if (shape !== drawn) { drawn = shape; quarter = 0; build(s); }
      const put = (q, text) => { const e = host.querySelector(q); if (e.textContent !== text) e.textContent = text; e.hidden = !text; };
      put('.text', s.text); put('.more', s.more); host.hidden = false;
      const bar = host.querySelector('.bar');
      if (bar) {
        const percent = Math.floor(s.part * 100); bar.setAttribute('aria-valuenow', percent); bar.firstChild.style.transform = `scaleX(${s.part})`;
        const q = Math.floor(s.part * 4); if (q > quarter) { quarter = q; polite.textContent = `Update: ${q * 25} percent`; }
      }
      if (s.kind !== said) { // read out once for each state, not at each number
        said = s.kind; (s.bad ? polite : loud).textContent = '';
        (s.bad ? loud : polite).textContent = [s.bold, ...(s.news.length ? ["What's new:", ...s.news] : []), s.part === null ? s.text : '', s.more].filter(Boolean).join(' ');
      }
    }
    if (card) fill();
  }

  function fill() {
    const c = now.card;
    if (card.answer.textContent !== c.answer) card.answer.textContent = c.answer;
    card.look.setAttribute('aria-disabled', String(c.answer === 'Looking…'));
    const word = c.offer ? c.offer[0] : '';
    if (card.offer.dataset.word !== word) {
      const had = card.offer.contains(document.activeElement);
      card.offer.dataset.word = word;
      card.offer.replaceChildren(...(c.offer ? [btn(c.offer[1], 'primary', () => { Suite.settings(false); show(); send(word); })] : []));
      if (had) card.look.focus();
    }
  }

  return {
    start(strip, bring = () => {}) {
      host = strip; show = bring; host.classList.add('upd', 'notice'); host.tabIndex = -1; host.setAttribute('role', 'group'); host.setAttribute('aria-label', 'Update');
      document.body.append(polite, loud); Suite.ready(() => send('state'));
    },
    card() { // built anew each time Settings opens
      card = null;
      if (!now) return Suite.card('Updates', [el('p', 'updsay', "Overarch doesn't answer just now. Close Settings and open them again.")]);
      if (!now.card.may) return Suite.card('Updates', [el('p', 'updsay', now.card.text)]);
      const answer = el('span', 'updsay'), look = btn('Look now', '', () => { if (look.getAttribute('aria-disabled') !== 'true') send('look'); }), offer = el('span');
      answer.setAttribute('role', 'status');
      const c = Suite.card('Updates', [Suite.row('Look for updates', Suite.toggle(now.card.on, (on) => send(on ? 'on' : 'off'), 'Look for updates'), now.card.text), Suite.row('', [answer, offer, look])]);
      card = { answer, look, offer }; fill();
      return c;
    },
  };
})();
