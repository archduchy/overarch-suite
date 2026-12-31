// Thin client. Runs on the listed hosts but ONLY acts when the URL hash is
// #wnscrape=<port>.<token>  (set by scraper.py when it opens the tab).
// Everything tunable (pacing, hosts, challenge rules, timeouts) comes from the receiver on 127.0.0.1
// (GET /job), so changing it does not need an extension reload.
// It fetches each page the receiver asks for - slowly, same-origin, with the browser's own cookies, like a
// normal visitor - and posts the raw bytes (base64) to 127.0.0.1. On a Cloudflare challenge it STOPS and
// reports; it never tries to solve or get around one.
(async () => {
  const m = location.hash.match(/^#wnscrape=(\d+)\.([A-Za-z0-9]+)/);
  if (!m) return;
  const port = Number(m[1]);
  const token = m[2];
  const guard = "wnscrape_" + token;
  if (sessionStorage.getItem(guard)) return; // never run twice for one token
  sessionStorage.setItem(guard, "1");

  const bg = (msg) => chrome.runtime.sendMessage({ ...msg, port });
  const withToken = (p) => p + (p.includes("?") ? "&" : "?") + "t=" + token;
  const get = async (p) => {
    const r = await bg({ op: "get", path: withToken(p) });
    if (!r || !r.ok) throw new Error("receiver GET " + p + " failed: " + JSON.stringify(r));
    return JSON.parse(r.body);
  };
  const post = async (p, body) => {
    const r = await bg({ op: "post", path: withToken(p), body });
    if (!r || !r.ok) throw new Error("receiver POST " + p + " failed: " + JSON.stringify(r));
  };
  const event = (type, msg, extra) => post("/event", JSON.stringify({ type, msg: String(msg || ""), ...(extra || {}) }));
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const pause = (job) =>
    sleep(job.delay_min_ms + Math.random() * (job.delay_max_ms - job.delay_min_ms));

  const b64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };

  let rules = null; // set from /job
  const isChallenge = (status, text, title) => {
    if (rules.statuses.includes(status)) return true;
    if (new RegExp(rules.title_re, "i").test(title || "")) return true;
    // Cloudflare's beacon script is on normal pages too: body markers only count on pages that are not
    // a real page of this site (a real page's title carries the site name).
    return text.length < rules.body_max && !new RegExp(rules.real_title_re, "i").test(title || "") &&
      new RegExp(rules.body_re, "i").test(text);
  };

  // returns "ok" | "challenge" | "error"
  const fetchPage = async (job, key, url) => {
    let r, buf, text;
    try {
      if (new URL(url).origin !== location.origin) throw new Error("other origin, skipped");
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), job.fetch_timeout_ms);
      try {
        r = await fetch(url, { credentials: "same-origin", headers: { Accept: "text/html" }, signal: ctl.signal });
        buf = await r.arrayBuffer();
      } finally { clearTimeout(timer); }
      text = new TextDecoder("utf-8").decode(buf); // only for the challenge test; the saved bytes are the raw ones
    } catch (e) {
      try { await event("fetcherror", url + " -> " + e, { key }); } catch (x) { console.warn(x); }
      return "error";
    }
    const t = (text.match(/<title>([^<]*)<\/title>/i) || [])[1] || "";
    if (isChallenge(r.status, text, t)) {
      await event("challenge", "HTTP " + r.status + " '" + t + "' at " + url);
      return "challenge";
    }
    const extra = (r.redirected ? "&final=" + encodeURIComponent(r.url) : "");
    const ct = encodeURIComponent(r.headers.get("content-type") || "");
    await post("/page?key=" + encodeURIComponent(key) + "&status=" + r.status + "&enc=b64&ct=" + ct + extra, b64(buf));
    return "ok";
  };

  let blocked = false, hb = null;
  try {
    await event("hello", location.href);
    const job = await get("/job");
    rules = job.challenge;
    if (!job.hosts.includes(location.host)) throw new Error("host not allowed by the receiver: " + location.host);
    hb = setInterval(() => { event("heartbeat", "").catch((x) => console.warn(x)); }, job.heartbeat_ms);

    // 1) Landing page: the live DOM (its sections are filled in by script); saved only when the receiver wants it.
    const t0 = document.title || "";
    if (isChallenge(200, "", t0)) {
      await event("challenge", "landing page shows '" + t0 + "'");
      blocked = true;
    } else if (job.save_home) {
      await sleep(job.home_wait_ms);
      await post("/page?key=home&status=200", "<!doctype html>" + document.documentElement.outerHTML);
      await event("progress", "home saved");
    }

    // 2) Phases handed out by the receiver (robots, boards, discovery, book pages ...).
    let done = 0, errRun = 0;
    while (!blocked) {
      const nxt = await get("/next");
      if (nxt.end) break;
      await event("progress", "phase " + nxt.phase + ": " + nxt.pages.length + " pages");
      const pace = nxt.delay_min_ms ? nxt : job; // the receiver may set a slower pace per phase (robots Crawl-delay)
      for (const p of nxt.pages) {
        await pause(pace);
        const res = await fetchPage(job, p.key, p.url);
        if (res === "challenge") { blocked = true; break; }
        if (res === "error") {
          if (++errRun >= job.max_errors) throw new Error(job.max_errors + " fetch errors in a row, giving up");
        } else {
          errRun = 0;
        }
        if (++done % job.progress_every === 0) await event("progress", done + " pages fetched");
      }
    }
    if (!blocked) await event("done", "ok");
  } catch (e) {
    try { await event("error", e && e.message ? e.message : e); } catch (x) { console.warn(x); }
  } finally {
    if (hb) clearInterval(hb);
    try { await bg({ op: "close" }); } catch (x) { console.warn(x); }
  }
})();
