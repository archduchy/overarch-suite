/* The timer in the bar at the top: the same time for everybody, by the host's clock. The sound at the end is on, each person can mute it for themselves. */
import { $, B, S, canEdit, el, icon, keep, on, saveSet } from './core.js';
import { act } from './together-keys.js';
import { leads } from './together-rights.js';
import { PIECES, music, setLoud, setMusic } from './together-music.js';
import { nowThere, off, send, span, spot } from './together-bits.js';
import { closePop, pop } from './ui.js';

const pill = el('button', 'pill clockpill'), text = el('span'); pill.type = 'button'; pill.hidden = true; pill.append(icon('timer'), text); $('#mid').append(pill); let tick = 0, rang = 0;
const T = () => B.sync?.side?.timer, leftOf = (t) => (t.end ? t.end - nowThere() : t.left);
// Browsers let a page make sound only after a press in it: every press wakes the sound up
export const soundOn = () => B.set.sound !== false; let audio = null; const wake = () => { if ((!soundOn() && !music.piece) || navigator.userActivation?.hasBeenActive === false) return; try { audio ||= new AudioContext(); if (audio.state === 'suspended') audio.resume().catch(console.error); } catch (e) { console.error(e); } };
addEventListener('pointerdown', wake, true); addEventListener('keydown', wake, true);
export const sound = () => { wake(); return audio; };
export const chimes = { count: 0, get state() { return audio?.state || 'none'; } }; // for tests
export function chime() { // two soft tones, made here
  if (!soundOn()) return; wake(); if (audio?.state !== 'running') return; chimes.count++;
  for (const [f, t] of [[660, 0], [880, 0.22], [660, 0.9], [880, 1.12]]) { const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + t; o.frequency.value = f; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.16, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.6); o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.65); }
}
export const setSound = (v) => { B.set.sound = v; saveSet(); if (v) { wake(); setTimeout(chime, 60); } };
function draw() {
  clearTimeout(tick); const t = T(); pill.hidden = !t; if (!t) return; const l = leftOf(t); text.textContent = l <= 0 ? 'Time is up' : span(l) + (t.end ? '' : innerWidth > 640 ? ' (paused)' : ' ‖');
  if (l <= 0) pill.dataset.k = 'over'; else if (!t.end) pill.dataset.k = 'still'; else if (l < 60_000) pill.dataset.k = 'warn'; else delete pill.dataset.k; pill.title = 'Timer'; pill.setAttribute('aria-label', `Timer: ${l <= 0 ? 'Time is up' : span(l)}${t.end ? '' : ', paused'}`);
  if (t.end && l <= 0 && rang !== t.end) { if (l > -4000) { chime(); S.toast('Time is up', { ms: 8000, kind: 'warn' }); } rang = t.end; } if (t.end && l > 0) tick = setTimeout(draw, Math.min(1000, (l % 1000) + 15));
}
const more = (min) => send({ t: 'timer', do: 'more', ms: min * 60_000 });
export function timer(at) {
  const t = T(); if (!t) { setTimer(at); return; } if (!leads()) { S.toast(canEdit() ? 'Only the host and the co-hosts set the timer here' : 'Only people who can edit set the timer'); return; } const over = leftOf(t) <= 0;
  S.menu(pill, [...(over ? [] : [t.end ? { text: 'Pause', icon: 'pause', run: () => send({ t: 'timer', do: 'pause' }) } : { text: 'Go on', icon: 'play', run: () => send({ t: 'timer', do: 'go' }) }]), { text: '1 minute more', icon: 'plus', run: () => more(1) }, { text: '5 minutes more', icon: 'plus', run: () => more(5) }, '-', { text: 'New time…', icon: 'timer', run: () => setTimer(pill) }, { text: 'Sound at the end', icon: soundOn() ? 'sound' : 'mute', on: soundOn(), run: () => setSound(!soundOn()) }, { text: 'Music while it runs', icon: 'music', on: !!music.piece, run: () => musicBox(pill) }, { text: over ? 'Put away' : 'Stop', icon: 'x', run: () => send({ t: 'timer', do: 'stop' }) }], { label: 'Timer' });
}
pill.onclick = () => timer(pill);
function musicBox(at) { // each for themselves
  const g = el('div', 'chs wrapped'), v = el('input'); for (const [k, name] of PIECES) { const b = S.btn(name, 'small', () => { setMusic(k); for (const x of g.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); } }); b.classList.toggle('on', k === music.piece); b.setAttribute('aria-pressed', String(k === music.piece)); g.append(b); }
  v.type = 'range'; v.min = 0; v.max = 100; v.value = music.loud * 100; v.setAttribute('aria-label', 'How loud'); v.oninput = () => setLoud(v.value / 100); pop(spot(at), [el('p', 'tip', 'It plays while the timer runs. Only you hear it.'), g, S.row('How loud', v)], { label: 'Music', side: at?.closest?.('header') ? '' : 'right' });
}
function setTimer(at) {
  const go = (ms) => { closePop(); if (send({ t: 'timer', do: 'start', ms })) keep.set('timer', ms); }, g = el('div', 'chs wrapped'), had = keep.get('timer', 300_000), num = (v, label) => { const i = el('input'); i.type = 'text'; i.inputMode = 'numeric'; i.value = v; i.maxLength = 3; i.setAttribute('aria-label', label); i.onfocus = () => i.select(); i.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); i.value = String(Math.max(0, Math.min(i === s ? 59 : 999, (parseInt(i.value, 10) || 0) + d))).padStart(i === s ? 2 : 1, '0'); } }; return i; };
  const m = num(Math.floor(had / 60_000), 'Minutes'), s = num(String(Math.floor(had / 1000) % 60).padStart(2, '0'), 'Seconds'), f = el('form', 'timerow'), b = off(S.btn('Start', 'primary small'));
  for (const n of [1, 3, 5, 10, 15, 30]) g.append(off(S.btn(n + ' min', 'small', () => go(n * 60_000)))); b.type = 'submit'; f.append(m, el('span', '', ':'), s, b); f.onsubmit = (e) => { e.preventDefault(); const ms = ((parseInt(m.value, 10) || 0) * 60 + (parseInt(s.value, 10) || 0)) * 1000; if (ms >= 1000) go(Math.min(ms, 24 * 3600_000)); else m.focus(); };
  pop(spot(at), [el('p', 'tip', 'Everyone on the board sees the timer.'), g, f, S.row('Sound at the end', S.toggle(soundOn(), setSound, 'Sound at the end'), 'Only for you.'), S.btn(music.piece ? 'Music: ' + PIECES.find((p) => p[0] === music.piece)[1] : 'Music while it runs', 'small', () => { closePop(); musicBox(at); })], { label: 'Timer', side: at?.closest?.('header') ? '' : 'right' });
}
on('clock', draw); on('live', draw); document.addEventListener('visibilitychange', () => { if (B.sync?.me) draw(); });
act('timer', { text: 'Timer', icon: 'timer', also: 'clock countdown', when: leads, run: timer });
