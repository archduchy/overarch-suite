/* Runs the script of a test-reader pack in node against a small page stand-in (test_feat_outreach.Packs): selects words
   across an italic run, writes a note, rates a chapter, saves the notes file, opens the page again with what it kept.
   Usage: node pack_dom.js <pack.html>. Prints one JSON line: {errors, steps, file, copied}. */
"use strict";
const fs = require("fs"), html = fs.readFileSync(process.argv[2], "utf8"), errors = [], steps = {};
const unesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
class Node_ {
  constructor(tag, text) { this.nodeName = tag.toUpperCase(); this.nodeType = tag === "#text" ? 3 : 1; this.nodeValue = text; this.childNodes = []; this.parentNode = null;
    this.attrs = {}; this.ev = {}; this.style = {}; this.className = ""; this.hidden = false; this.value = "";
    const me = this; this.classList = { add: c => me.classList.toggle(c, true), contains: c => me.className.split(" ").includes(c),
      toggle: (c, on) => { const s = new Set(me.className.split(" ").filter(Boolean)); on ? s.add(c) : s.delete(c); me.className = [...s].join(" ") } } }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(c => c.textContent).join("") }
  set textContent(t) { this.childNodes = []; if (t !== "") this.appendChild(new Node_("#text", String(t))) }
  appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c }
  remove() { const p = this.parentNode; if (p) p.childNodes = p.childNodes.filter(x => x !== this) }
  all() { return this.childNodes.flatMap(c => [c, ...c.all()]) }
  contains(n) { return n === this || this.all().includes(n) }
  querySelectorAll(sel) { const [t, c] = sel.split("."); return this.all().filter(e => e.nodeName === t.toUpperCase() && (!c || e.classList.contains(c))) }
  addEventListener(t, f) { (this.ev[t] = this.ev[t] || []).push(f) }
  fire(t) { for (const f of this.ev[t] || []) f({ type: t, target: this, preventDefault() {} }) }
  click() { if (this.nodeName === "A") saved.push(this); if (!this.disabled) this.fire("click") }
  setAttribute(k, v) { this.attrs[k] = v } focus() {} select() {} scrollIntoView() {}
}
function parse() { const root = new Node_("html"); let cur = root, m;
  const src = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<script>[\s\S]*?<\/script>/, "");
  const re = /<!DOCTYPE[^>]*>|<(\/?)([a-zA-Z0-9]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g;
  while ((m = re.exec(src))) { if (m[4] !== undefined) { cur.appendChild(new Node_("#text", unesc(m[4]))); continue } if (!m[2]) continue;
    const tag = m[2].toUpperCase(); if (m[1]) { while (cur.nodeName !== tag) cur = cur.parentNode; cur = cur.parentNode; continue }
    const e = cur.appendChild(new Node_(tag)); for (const a of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) { e.attrs[a[1]] = a[2] || ""; if (a[1] === "class") e.className = a[2]; if (a[1] === "id") e.id = a[2]; if (a[1] === "hidden") e.hidden = true }
    if (!["META", "INPUT", "BR", "LINK"].includes(tag)) cur = e } return root }
const js = html.match(/<script>([\s\S]*?)<\/script>/)[1], store = {}, saved = [], blobs = [], copied = [];
function open() { const root = parse(), docEv = {}, winEv = {}, get = i => root.all().find(e => e.id === i) || null; let sel = null;
  const document = { documentElement: root, body: root.querySelectorAll("body")[0], getElementById: get, createElement: t => new Node_(t), createTextNode: t => new Node_("#text", t),
    addEventListener: (t, f) => { (docEv[t] = docEv[t] || []).push(f) }, execCommand: () => false };
  root.scrollHeight = 5000;
  const window = { innerHeight: 800, scrollY: 0, scrollTo(x, y) { window.scrollY = y }, crypto: { getRandomValues: a => require("crypto").randomFillSync(a) }, matchMedia: () => ({ matches: false }),
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v } }, getSelection: () => sel, addEventListener: (t, f) => { (winEv[t] = winEv[t] || []).push(f) },
    URL: { createObjectURL: b => { blobs.push(b); return "blob:x" }, revokeObjectURL() {} }, navigator: { clipboard: { writeText: async t => { copied.push(t) } } } };
  const go = new Function("window", "document", "setTimeout", "clearTimeout", "Blob", "fetch", "XMLHttpRequest", js);
  go(window, document, (f, ms) => ms < 1000 && f(), () => {}, class { constructor(p) { this.text = p.join("") } }, () => { throw Error("the page used the network") }, undefined);
  return { root, get, window, select(ps, from, to) { const texts = p => p.all().filter(x => x.nodeType === 3), a = texts(ps[0]), b = texts(ps[ps.length - 1]);
      sel = { rangeCount: 1, isCollapsed: false, getRangeAt: () => ({ startContainer: a[0], startOffset: from, endContainer: b[b.length - 1], endOffset: to, intersectsNode: p => ps.includes(p) }) }; docEv.selectionchange.forEach(f => f({})) } } }
const button = (e, text) => e.querySelectorAll("button").find(b => b.textContent === text);
(async () => {
  let p = open(); const secs = p.root.querySelectorAll("section.ch"); steps.shown = secs.filter(s => s.classList.contains("on")).length; steps.sections = secs.length;
  const ps = secs[0].querySelectorAll("p.t"), before = ps.map(x => x.textContent);
  const it = ps.findIndex(x => x.querySelectorAll("i").length), k = Math.max(0, it), last = ps[k].all().filter(x => x.nodeType === 3).pop();
  p.select([ps[k]], 0, last.nodeValue.length); steps.offered = !p.get("mark").hidden;
  p.get("mark").click(); steps.asked = !p.get("sheet").hidden; button(p.get("sheet"), "Typo").click();
  p.get("sheetin").all().find(e => e.id === "note").value = "A <b>note</b> & more"; button(p.get("sheet"), "Keep this note").click();
  steps.marked = secs[0].querySelectorAll("mark").map(m => m.textContent).join(""); steps.whole = ps[k].textContent; steps.italic = ps[k].querySelectorAll("i").length;
  p.select([ps[k], ps[k + 1]], 3, 4); p.get("mark").click(); button(p.get("sheet"), "Keep this note").click();
  steps.textSame = JSON.stringify(secs[0].querySelectorAll("p.t").map(x => x.textContent)) === JSON.stringify(before);
  button(p.get("stars"), "4").click(); p.get("ratet").value = "Good one"; p.get("ratet").fire("input"); p.get("name").value = "Anna"; p.get("name").fire("input");
  p.get("more").click(); p.get("theme").click(); if (secs[1]) p.get("next").click(); steps.second = secs[1] ? secs[1].classList.contains("on") : null;
  p.window.scrollY = 2100; for (const f of [1]) p.root.querySelectorAll("body");
  p.get("mineb").click(); steps.listed = p.get("minel").querySelectorAll("q").length; p.get("copy").click(); await 0; await 0; p.get("save").click(); steps.savedAs = saved[0] && saved[0].download;
  p = open(); steps.again = { button: p.get("mineb").textContent, name: p.get("name").value, theme: p.root.attrs["data-theme"], marks: p.root.querySelectorAll("mark").length > 0, second: secs[1] ? p.root.querySelectorAll("section.ch")[1].classList.contains("on") : null };
})().catch(e => errors.push(String(e && e.stack || e))).then(() => console.log(JSON.stringify({ errors, steps, file: blobs[0] && blobs[0].text, copied: copied[0] || "" })));
