/* Quiet music while the timer runs: three pieces, played note by note by the browser, no files. It is off until this person starts it, and only they hear it. */
import { B, on } from './core.js';
import { nowThere } from './together-bits.js';
import { sound } from './together-timer.js';

export const PIECES = [['', 'No music'], ['chords', 'Slow chords'], ['bells', 'Soft bells'], ['rain', 'Rain']];
export const music = { piece: '', loud: 0.6, playing: false, notes: 0 }; let out = null, next = 0, beat = 0, tick = 0, a = null;
const hz = (n) => 440 * 2 ** ((n - 69) / 12);
function tone(n, at, long, loud, type, soft) { const o = a.createOscillator(), g = a.createGain(); o.type = type; o.frequency.value = hz(n); o.detune.value = Math.random() * 8 - 4; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(loud, at + soft); g.gain.exponentialRampToValueAtTime(0.0001, at + long); o.connect(g).connect(out); o.start(at); o.stop(at + long + 0.05); music.notes++; }
const CHORDS = [[48, 55, 64, 71], [45, 52, 60, 67], [41, 48, 57, 64], [43, 50, 59, 62], [40, 47, 55, 62], [45, 52, 60, 64], [38, 45, 53, 60], [43, 50, 57, 59]], BELLS = [72, 74, 76, 79, 81, 84, 86];
const PLAY = { // each gives the seconds until its next step
  chords(at) { const c = CHORDS[beat % CHORDS.length]; c.forEach((n, i) => tone(n, at + i * 0.09, 8.4, 0.075, i ? 'triangle' : 'sine', 2.2)); if (beat % 2) tone(c[2] + 12, at + 3, 4, 0.03, 'sine', 0.6); return 6; },
  bells(at) { if (Math.random() < 0.72) { const n = BELLS[Math.floor(Math.random() * BELLS.length)]; tone(n, at, 3.6, 0.085, 'sine', 0.012); tone(n + 12, at, 1.6, 0.022, 'sine', 0.008); } if (beat % 8 === 0) tone([48, 45, 53, 43][(beat / 8) % 4], at, 7.5, 0.07, 'triangle', 1.4); return 0.85; },
  rain(at) { if (beat % 3 === 0) tone([50, 45, 48, 43][(beat / 3) % 4], at, 9, 0.045, 'sine', 3); return 3; },
};
function noise() { const b = a.createBuffer(1, a.sampleRate * 4, a.sampleRate), d = b.getChannelData(0), s = a.createBufferSource(), low = a.createBiquadFilter(), high = a.createBiquadFilter(), g = a.createGain(), w = a.createOscillator(), wg = a.createGain(); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; s.buffer = b; s.loop = true; low.type = 'lowpass'; low.frequency.value = 2600; high.type = 'highpass'; high.frequency.value = 500; g.gain.value = 0.07; w.frequency.value = 0.07; wg.gain.value = 0.022; w.connect(wg).connect(g.gain); s.connect(high).connect(low).connect(g).connect(out); s.start(); w.start(); out.also = [s, w]; }
function quiet() { clearInterval(tick); tick = 0; music.playing = false; const o = out; out = null; if (!o) return; try { o.gain.cancelScheduledValues(a.currentTime); o.gain.setTargetAtTime(0, a.currentTime, 0.35); setTimeout(() => { for (const n of o.also || []) n.stop(); o.disconnect(); }, 2000); } catch { /* the sound is closed */ } }
function steps() { if (!out || a.state !== 'running') return; next = Math.max(next, a.currentTime + 0.05); while (next < a.currentTime + 2.5) { next += PLAY[music.piece](next); beat++; } } // ahead of time, so that a page in the background plays on
export function check() { // plays only while the time runs
  const t = B.sync?.side?.timer, go = !!music.piece && B.sync.state !== 'out' && !!t?.end && t.end > nowThere() + 300; if (!go) { if (out) quiet(); return; } if (out) return; a = sound(); if (!a) return;
  out = a.createGain(); out.gain.value = music.loud; out.connect(a.destination); next = 0; beat = 0; music.playing = true; if (music.piece === 'rain') noise(); steps(); tick = setInterval(() => { steps(); check(); }, 600);
}
export function setMusic(p) { quiet(); music.piece = PLAY[p] ? p : ''; check(); }
export function setLoud(v) { music.loud = v; if (out) out.gain.setTargetAtTime(v, a.currentTime, 0.1); }
on('clock', check); on('live', check);
