/* Runs the phone page's own JavaScript (/s/app.js) in node against a small DOM stand-in, talking to the real phone
   server on 127.0.0.1 (test_feat_phone.PhonePageJsTests). Pairs with the token link, opens a chapter, reacts, taps a
   paragraph, writes a note and saves it. Prints one JSON line: {ok, steps, errors}. Usage: node phone_dom.js <origin> <token> */
"use strict";
const [origin, token] = process.argv.slice(2);
const errors = [], steps = {};
process.on("uncaughtException", e => errors.push("uncaught: " + (e && e.stack || e)));
process.on("unhandledRejection", e => errors.push("unhandled: " + (e && e.stack || e)));
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin || "")) { console.log(JSON.stringify({ ok: false, errors: ["origin must be 127.0.0.1"] })); process.exit(2); }

/* ---- a very small DOM: enough elements, classes, datasets, events and text for the page script ---- */
const unesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
const camel = k => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
class El {
  constructor(tag, attrs, parent) {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.parentNode = parent; this.children = []; this._text = ""; this._ev = {};
    this.id = attrs.id || ""; this.className = attrs.class || ""; this.value = attrs.value || "";
    this.dataset = {}; for (const [k, v] of Object.entries(attrs)) if (k.startsWith("data-")) this.dataset[camel(k.slice(5))] = v;
    const self = this;
    this.classList = { contains: c => self.className.split(/\s+/).includes(c),
      add: c => { if (!self.classList.contains(c)) self.className = (self.className + " " + c).trim() },
      remove: c => { self.className = self.className.split(/\s+/).filter(x => x && x !== c).join(" ") },
      toggle: (c, on) => { (on === undefined ? !self.classList.contains(c) : on) ? self.classList.add(c) : self.classList.remove(c) } };
  }
  get textContent() { return this._text + this.children.map(c => c.textContent).join("") }
  set textContent(t) { this._text = String(t); this.children = [] }
  addEventListener(t, f) { (this._ev[t] = this._ev[t] || []).push(f) }
  dispatch(t) { for (const f of this._ev[t] || []) f({ type: t, target: this, preventDefault() {} }) }
  click() { this.dispatch("click") }
  append(...k) { for (const c of k) { c.parentNode = this; this.children.push(c) } }
  prepend(...k) { for (const c of k.reverse()) { c.parentNode = this; this.children.unshift(c) } }
  remove() { const p = this.parentNode; if (p) p.children = p.children.filter(x => x !== this) }
  all() { return this.children.flatMap(c => [c, ...c.all()]) }
  matches(sel) { /* tag, .class, #id, [data-x] and combinations like p.para.sel */
    const m = sel.match(/^([a-z]*)((?:[.#][\w-]+)*)(\[[\w-]+\])?$/i); if (!m) throw Error("selector not supported: " + sel);
    if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
    for (const part of (m[2].match(/[.#][\w-]+/g) || [])) if (part[0] === "." ? !this.classList.contains(part.slice(1)) : this.id !== part.slice(1)) return false;
    if (m[3] && !(m[3].slice(1, -1) in this.attrs)) return false; return true }
}
function parse(html) {
  const root = new El("html", {}, null); let cur = root;
  const VOID = new Set(["meta", "link", "br", "img", "input", "hr"]);
  const re = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<(\/?)([a-zA-Z0-9]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[4] !== undefined) { const t = new El("#text", {}, cur); t._text = unesc(m[4]); t.tagName = "#TEXT"; cur.children.push(t); continue }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) { let p = cur; while (p && p.tagName !== tag.toUpperCase()) p = p.parentNode; if (p) cur = p.parentNode || root; continue }
    const attrs = {}; for (const a of (m[3] || "").matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[a[1].toLowerCase()] = a[2] === undefined ? "" : unesc(a[2]);
    const el = new El(tag, attrs, cur); cur.children.push(el);
    if (tag === "select") { /* value = first or selected option, filled after parse */ }
    if (!VOID.has(tag)) cur = el;
  }
  return root;
}

let cookie = "";
async function get(path) { const r = await fetch(origin + path, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} }); return r }

(async () => {
  /* pair: the token link sets the cookie and redirects */
  const r0 = await get("/?t=" + encodeURIComponent(token));
  steps.pairStatus = r0.status; const sc = r0.headers.get("set-cookie") || ""; cookie = sc.split(";")[0]; steps.paired = !!cookie && r0.status === 303;
  const home = await get("/"); steps.home = home.status;
  const homeHtml = await home.text(); const firstBook = (homeHtml.match(/href="(\/b\/\d+)"/) || [])[1]; steps.bookLink = firstBook || null;
  const r1 = await get("/b/0/c/1"); steps.chapter = r1.status; const html = await r1.text();
  const js = await (await get("/s/app.js")).text(); steps.scriptBytes = js.length;
  /* the DOM, window and fetch the script sees */
  const root = parse(html), all = () => root.all();
  const body = all().find(e => e.tagName === "BODY");
  for (const s of all().filter(e => e.tagName === "SELECT")) { const o = s.all().filter(x => x.tagName === "OPTION"); const sel = o.find(x => "selected" in x.attrs) || o[0]; if (sel) s.value = sel.attrs.value ?? sel.textContent }
  const winEv = {};
  const document = { body, documentElement: { scrollHeight: 4000 },
    getElementById: id => all().find(e => e.id === id) || null,
    querySelectorAll: sel => all().filter(e => e.tagName !== "#TEXT" && e.matches(sel)),
    createElement: t => new El(t, {}, null) };
  let selection = "";
  const posted = [], answered = [];
  const win = { document, innerHeight: 800, scrollY: 0, scrollTo() {}, getSelection: () => selection,
    addEventListener: (t, f) => { (winEv[t] = winEv[t] || []).push(f) },
    fetch: async (url, o) => { if (!String(url).startsWith("/")) throw Error("page fetched another site: " + url);
      const h = { ...o.headers, Cookie: cookie, Origin: origin, "Sec-Fetch-Site": "same-origin" }; posted.push(url);
      const r = await fetch(origin + url, { ...o, headers: h, keepalive: undefined }); answered.push([url, r.status]); return r } };
  win.window = win;
  const run = new Function("window", "document", "fetch", "addEventListener", "scrollTo", "getSelection", "innerHeight", "scrollY", js);
  try { run(win, document, win.fetch, win.addEventListener, win.scrollTo, win.getSelection, win.innerHeight, win.scrollY) } catch (e) { errors.push("script threw: " + (e && e.stack || e)) }
  for (const f of winEv.load || []) f({});
  /* wait until the page shows what it should; a page that never does is an error */
  const until = async (what, done) => { const end = Date.now() + 15000;
    while (!done()) { if (Date.now() > end) { errors.push("never came: " + what); return } await new Promise(r => setTimeout(r, 5)) } };
  /* react */
  const react = document.querySelectorAll("[data-r]")[0]; steps.reactions = document.querySelectorAll("[data-r]").length;
  if (react) { react.click(); await until("the reaction on the page", () => react.classList.contains("on")); steps.reacted = react.classList.contains("on") }
  /* tap a paragraph, pick a kind, write and save */
  const paras = document.querySelectorAll("p.para"); steps.paragraphs = paras.length;
  const sheet = document.getElementById("sheet");
  if (paras[1]) { selection = ""; paras[1].click(); steps.sheetOpen = sheet && sheet.classList.contains("on"); steps.paraMarked = paras[1].classList.contains("sel");
    const ta = document.getElementById("nt"), kd = document.getElementById("nk"); if (kd) kd.value = "question"; ta.value = "From the phone page script";
    document.getElementById("nsave").click(); await until("the saved note on the page", () => !sheet.classList.contains("on"));
    steps.msg = (document.getElementById("msg") || {}).textContent || "";
    steps.noteShown = document.querySelectorAll(".card").some(c => /From the phone page script/.test(c.textContent));
    steps.sheetClosed = !sheet.classList.contains("on") }
  for (const f of winEv.pagehide || []) f({});
  await until("the saved place in the chapter", () => answered.some(a => a[0] === "/api/pos" && a[1] === 200));
  steps.posted = posted;
  const ok = steps.paired && steps.chapter === 200 && steps.paragraphs > 1 && steps.sheetOpen && steps.noteShown && steps.sheetClosed && steps.reacted && errors.length === 0;
  console.log(JSON.stringify({ ok, steps, errors }));
})().catch(e => { console.log(JSON.stringify({ ok: false, steps, errors: [...errors, String(e && e.stack || e)] })) });
