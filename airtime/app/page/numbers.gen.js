// Made by app/make_numbers.py from the content dashboard's numbers.js, sha256 dd2c1ce38b2909ba7034a94f7529e04ba580a740da80ca1d8636c133bce8fb80. Don't edit.
const N = (() => {
// Analysis for the dashboard: no DOM, so node can test it (tools/dashboard/test_analysis.mjs).
// Everything is relative: a post is compared with the typical post of its own brand + platform at the same time
// (robust local trend of the other posts within ±14 days, leave-one-out), so channel growth and brand/platform size
// never look like a "feature effect", not even for the newest or oldest posts. These are descriptive reads for the user; design rules still come only from learn.py.
"use strict";

const PLATFORMS = ["tiktok", "youtube", "instagram"];
const BRANDS = ["brand1", "brand2"];
const DAY = 86400000;
const HOUR = 3600000;

const METRICS = {
  views: { name: "Views", short: "views", count: "views" },
  watch: { name: "Avg watch time", short: "watch time" },
  pct: { name: "% watched", short: "% watched" },
  like_rate: { name: "Like rate", short: "likes/view", count: "likes" },
  share_rate: { name: "Share rate", short: "shares/view", count: "shares" },
  comment_rate: { name: "Comment rate", short: "comments/view", count: "comments" },
  follow_rate: { name: "Follow rate", short: "follows/view", count: "follows" },
};
const SHRINK_VIEWS = 500; // rates are shrunk toward the group's rate by this many views (tiny posts can't swing them)

// ---------- small stats kit ----------
const median = (a) => quantile(a, 0.5);
function quantile(arr, q) {
  const a = arr.filter((x) => x != null && !isNaN(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}
const mean = (a) => { const b = a.filter((x) => x != null && !isNaN(x)); return b.length ? b.reduce((s, x) => s + x, 0) / b.length : null; };
function rng(seed) { // mulberry32
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]), r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function pearson(x, y) {
  const n = x.length; if (n < 3) return null;
  const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}
const spearman = (x, y) => pearson(ranks(x), ranks(y));
// two-sided permutation p for a correlation (seeded, so the page shows the same number every load)
function permP(x, y, stat, seed, n = 800) {
  const obs = stat(x, y); if (obs == null) return null;
  const r = rng(seed), yy = y.slice(); let hit = 0;
  for (let k = 0; k < n; k++) {
    for (let i = yy.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [yy[i], yy[j]] = [yy[j], yy[i]]; }
    const s = stat(x, yy); if (s != null && Math.abs(s) >= Math.abs(obs) - 1e-12) hit++;
  }
  return (hit + 1) / (n + 1);
}
// bootstrap CI for median(a) - median(b)
function bootDiff(a, b, seed, n = 1000, lo = 0.05, hi = 0.95) {
  const r = rng(seed), d = [];
  const pick = (arr) => { const o = new Array(arr.length); for (let i = 0; i < arr.length; i++) o[i] = arr[Math.floor(r() * arr.length)]; return o; };
  for (let k = 0; k < n; k++) d.push(median(pick(a)) - median(pick(b)));
  return [quantile(d, lo), quantile(d, hi)];
}
// Benjamini-Hochberg q-values (many tests at once: keeps the share of lucky "findings" near q)
function bhq(ps) {
  const idx = ps.map((p, i) => [p, i]).filter((x) => x[0] != null).sort((a, b) => a[0] - b[0]), m = idx.length, q = ps.map(() => null);
  let min = 1;
  for (let k = m - 1; k >= 0; k--) { min = Math.min(min, (idx[k][0] * m) / (k + 1)); q[idx[k][1]] = min; }
  return q;
}
// two-sided permutation p for a difference of medians between groups a and b
function permDiff(a, b, seed, n = 600) {
  const obs = Math.abs(median(a) - median(b)), all = a.concat(b), r = rng(seed); let hit = 0;
  for (let k = 0; k < n; k++) {
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    if (Math.abs(median(all.slice(0, a.length)) - median(all.slice(a.length))) >= obs - 1e-12) hit++;
  }
  return (hit + 1) / (n + 1);
}
function linreg(x, y) {
  const n = x.length; if (n < 3) return null;
  const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
  if (!sxx) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r: pearson(x, y), n };
}

// ---------- model ----------
// reading nearest 48 h within 40-72 h (the learner's and the voice test's snapshot), else null. Same rule as
// learn.py: a Studio reading always wins; a public-page reading (src "public") only when there's no Studio one, and
// never with 0 views (a logged-out page can't tell "no views" from "not counted yet").
function snap48(rs) {
  const pick = (ok) => {
    let best = null;
    for (const r of rs || []) if (ok(r) && r.age >= 40 && r.age <= 72 && (!best || Math.abs(r.age - 48) < Math.abs(best.age - 48))) best = r;
    return best;
  };
  return pick((r) => r.src !== "public" && r.m && r.m.views != null) || pick((r) => r.src === "public" && r.m && r.m.views > 0);
}
// the newest reading, keeping what only Studio knows (watch time, follows...) when a public reading came after it
function newest(rs) {
  const last = rs[rs.length - 1];
  if (!last || last.src !== "public") return last || null;
  const st = rs.filter((r) => r.src !== "public").pop();
  if (!st) return last;
  const m = { ...st.m };
  for (const k in last.m) if (last.m[k] != null) m[k] = last.m[k];
  return { ...last, m, dur: last.dur || st.dur, src: "studio", traffic: last.traffic || st.traffic };
}
function build(data) {
  const an = (data && data.analytics) || {};
  const vids = Object.fromEntries((data.videos || []).map((v) => [v.id, v]));
  const byKey = {};
  for (const r of an.readings || []) {
    const k = r.video_id + "|" + r.platform;
    (byKey[k] = byKey[k] || []).push(r);
  }
  const posts = [];
  const seen = new Set();
  for (const p of an.posts || []) {
    if (!PLATFORMS.includes(p.platform) || !BRANDS.includes(p.brand)) continue;
    if (seen.has(p.video_id + "|" + p.platform)) continue; // a duplicate posts.csv row would share (and double) the readings
    seen.add(p.video_id + "|" + p.platform);
    const t = Date.parse(p.posted_at);
    if (isNaN(t)) continue;
    const key = p.video_id + "|" + p.platform, v = vids[p.video_id];
    const rs = (byKey[key] || []).map((r) => {
      const rt = Date.parse(r.snapshot_at);
      return { t: rt, age: r.age_hours != null ? r.age_hours : (rt - t) / HOUR, m: r.m || {}, dur: r.duration, src: r.src || "studio", traffic: r.traffic || null };
    }).filter((r) => !isNaN(r.t) && (r.src !== "public" || r.m.views > 0)).sort((a, b) => a.t - b.t); // a public 0 measures nothing
    const latest = newest(rs);
    const dur = (latest && latest.dur) || (v && v.duration) || null;
    posts.push({ key, vid: p.video_id, brand: p.brand, platform: p.platform, voice: p.voice || (v && v.voice), t, url: p.url,
      rs, r48: snap48(rs), latest, dur, video: v || null, date: p.video_id.slice(0, 10) });
  }
  const accounts = (an.accounts || []).map((a) => ({ ...a, t: Date.parse(a.snapshot_at) })).filter((a) => !isNaN(a.t)).sort((a, b) => a.t - b.t);
  const times = [...posts.flatMap((p) => [p.t, ...p.rs.map((r) => r.t)]), ...accounts.map((a) => a.t)];
  const now = times.length ? Math.max(...times) : Date.now();
  return { posts, accounts, vids, now, first: times.length ? Math.min(...times) : now };
}

// value of a metric in one reading; rates also return their count so they can be shrunk
function value(post, r, metric) {
  if (!r) return null;
  const m = r.m, views = m.views;
  if (metric === "views") return views ?? null;
  if (metric === "watch") return m.avg_watch_seconds ?? null;
  if (metric === "pct") return m.avg_pct_watched ?? (m.avg_watch_seconds != null && post.dur ? (100 * m.avg_watch_seconds) / post.dur : null);
  const c = METRICS[metric] && METRICS[metric].count;
  if (!c || m[c] == null || !views) return null;
  return m[c] / views;
}

// typical value at time t from [t, value] pairs: Theil-Sen line through log values (robust to one viral post), so a
// growing or shrinking channel is followed even where the window is one-sided (newest/oldest posts). Plain median
// when there are too few points, too little time spread, or zeros (log needs positive values).
function trendAt(pts, t) {
  if (pts.length < 6 || pts.some(([, v]) => !(v > 0))) return median(pts.map(([, v]) => v));
  const sl = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++)
    if (pts[j][0] !== pts[i][0]) sl.push((Math.log(pts[j][1]) - Math.log(pts[i][1])) / (pts[j][0] - pts[i][0]));
  if (sl.length < 5) return median(pts.map(([, v]) => v));
  const b = median(sl);
  return Math.exp(median(pts.map(([tq, v]) => Math.log(v) - b * (tq - t))));
}

// ---------- performance index: log(value / typical) per post, mean over platforms per video ----------
function indexPosts(posts, metric) {
  const rows = posts.filter((p) => p.r48).map((p) => ({ p, v: value(p, p.r48, metric), views: p.r48.m.views }))
    .filter((x) => x.v != null && (metric !== "views" || x.v > 0));
  const groups = {};
  for (const x of rows) (groups[x.p.brand + "|" + x.p.platform] = groups[x.p.brand + "|" + x.p.platform] || []).push(x);
  const out = new Map();
  for (const g of Object.values(groups)) {
    for (const x of g) {
      const others = g.filter((y) => y !== x);
      let near = others.filter((y) => Math.abs(y.p.t - x.p.t) <= 14 * DAY);
      if (near.length < 6) near = others;
      if (near.length < 3) continue;
      const base = trendAt(near.map((y) => [y.p.t, y.v]), x.p.t);
      if (!(base > 0)) continue;
      let v = x.v;
      if (METRICS[metric].count && metric !== "views") v = (x.v * x.views + base * SHRINK_VIEWS) / (x.views + SHRINK_VIEWS);
      out.set(x.p, { value: x.v, base, li: Math.log(v / base) });
    }
  }
  return out;
}
function indexVideos(posts, metric) {
  const pi = indexPosts(posts, metric), by = {};
  for (const [p, x] of pi) {
    const v = (by[p.vid] = by[p.vid] || { id: p.vid, brand: p.brand, video: p.video, t: p.t, voice: p.voice, plats: {}, date: p.date });
    v.plats[p.platform] = x; v.t = Math.min(v.t, p.t);
  }
  return Object.values(by).map((v) => ({ ...v, li: mean(Object.values(v.plats).map((x) => x.li)) }));
}
const mult = (li) => (li == null ? null : Math.exp(li));
function fmtMult(li) {
  if (li == null || isNaN(li)) return "–";
  const m = Math.exp(li);
  return (m >= 10 ? m.toFixed(0) : m.toFixed(m >= 1.995 ? 1 : 2)) + "×";
}
function fmtLift(li) {
  if (li == null || isNaN(li)) return "–";
  const p = (Math.exp(li) - 1) * 100;
  return (p >= 0 ? "+" : "−") + Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0) + "%";
}

// ---------- what drives results: each feature value vs the rest ----------
const SKIP_FEATURES = new Set(["trend_id", "replicates"]);
function featureEffects(vidx) {
  const keys = new Set();
  for (const v of vidx) for (const k of Object.keys((v.video && v.video.features) || {})) if (!SKIP_FEATURES.has(k)) keys.add(k);
  const out = [];
  for (const key of keys) {
    const tagged = vidx.filter((v) => v.li != null && v.video && v.video.features && v.video.features[key] != null && typeof v.video.features[key] !== "object");
    const vals = [...new Set(tagged.map((v) => String(v.video.features[key])))];
    if (vals.length < 2) continue;
    vals.sort();
    for (const val of vals.length === 2 ? vals.slice(0, 1) : vals) { // two values: one comparison, not two mirror images
      const A = tagged.filter((v) => String(v.video.features[key]) === val), B = tagged.filter((v) => String(v.video.features[key]) !== val);
      const brandsA = new Set(A.map((v) => v.brand)), brandsB = new Set(B.map((v) => v.brand));
      const confounded = [...brandsA].every((b) => !brandsB.has(b)); // value == brand: can't be separated from it
      const n = Math.min(A.length, B.length);
      const row = { key, val, nA: A.length, nB: B.length, days: new Set(A.map((v) => v.date)).size, confounded,
        est: n >= 2 && !confounded ? median(A.map((v) => v.li)) - median(B.map((v) => v.li)) : null, lo: null, hi: null, tag: "few", ids: A.map((v) => v.id) };
      if (n >= 3 && !confounded) {
        const a = A.map((v) => v.li), b = B.map((v) => v.li);
        [row.lo, row.hi] = bootDiff(a, b, hash(key + "=" + val));
        row.p = permDiff(a, b, hash("p" + key + "=" + val), 2000);
      } else if (confounded) row.tag = "brand";
      out.push(row);
    }
  }
  // corrected across every comparison on the page, so 1 in 20 lucky splits doesn't show up as a finding
  const q = bhq(out.map((r) => (r.p == null ? null : r.p)));
  out.forEach((r, i) => {
    r.q = q[i];
    if (r.q == null) return;
    const n = Math.min(r.nA, r.nB), clear = r.lo > 0 || r.hi < 0;
    r.tag = clear && r.q <= 0.05 && n >= 8 && r.days >= 4 ? "strong" : clear && r.q <= 0.1 ? "likely" : "unclear";
  });
  const order = { strong: 0, likely: 1, unclear: 2, few: 3, brand: 4 };
  return out.sort((a, b) => order[a.tag] - order[b.tag] || Math.abs(b.est ?? 0) - Math.abs(a.est ?? 0));
}

// ---------- does the pre-render engagement gate predict results? ----------
function gateCalibration(vidx) {
  const items = new Set();
  for (const v of vidx) for (const e of (v.video && v.video.engagement) || []) items.add(e.item);
  const rows = [];
  const score = (v, it) => { const e = ((v.video && v.video.engagement) || []).find((x) => x.item === it); return e && typeof e.score === "number" ? e.score : null; };
  const avg = (v) => mean(((v.video && v.video.engagement) || []).map((e) => (typeof e.score === "number" ? e.score : null)));
  for (const it of [...items, "_mean"]) {
    const pts = vidx.filter((v) => v.li != null).map((v) => ({ v, s: it === "_mean" ? avg(v) : score(v, it) })).filter((x) => x.s != null);
    const xs = pts.map((x) => x.s), ys = pts.map((x) => x.v.li);
    const spread = new Set(xs).size > 1;
    const rho = spread ? spearman(xs, ys) : null;
    const p = rho != null && pts.length >= 6 ? permP(xs, ys, spearman, hash("gate" + it)) : null;
    rows.push({ item: it, n: pts.length, rho, p, spread, points: pts.map((x) => ({ x: x.s, y: x.v.li, id: x.v.id, brand: x.v.brand })) });
  }
  const q = bhq(rows.map((r) => r.p));
  rows.forEach((r, i) => {
    r.q = q[i];
    r.verdict = !r.spread && r.n ? "flat" : r.n < 6 || r.rho == null ? "few"
      : r.q <= 0.1 ? (r.rho > 0 ? "predicts" : "backwards") : r.n >= 15 && Math.abs(r.rho) < 0.15 ? "none" : "unclear";
  });
  return rows;
}

// ---------- views over time since posting ----------
const AGES = [2, 6, 12, 24, 36, 48, 72, 96, 120, 168];
function interpAt(pts, age) { // pts [[age, value]] sorted; no extrapolation past the last reading
  if (!pts.length || age > pts[pts.length - 1][0] + 1e-9) return null;
  let prev = [0, 0];
  for (const q of pts) { if (q[0] >= age) return q[0] === prev[0] ? q[1] : prev[1] + ((q[1] - prev[1]) * (age - prev[0])) / (q[0] - prev[0]); prev = q; }
  return null;
}
const curveOf = (p) => p.rs.filter((r) => r.m.views != null && r.age > 0).map((r) => [r.age, r.m.views]);
function velocity(posts) {
  const curves = posts.map((p) => ({ p, pts: curveOf(p) })).filter((c) => c.pts.length);
  const band = AGES.map((a) => {
    const vals = curves.map((c) => interpAt(c.pts, a)).filter((v) => v != null);
    return { age: a, n: vals.length, p25: vals.length >= 3 ? quantile(vals, 0.25) : null, p50: vals.length >= 3 ? median(vals) : null, p75: vals.length >= 3 ? quantile(vals, 0.75) : null };
  });
  return { band, curves };
}
// how a young post is doing vs the typical curve at the same age; projected = its pace × typical 48 h views
function pace(p, band) {
  const r = p.latest;
  if (!r || r.m.views == null || r.age <= 0) return null;
  const med = band.filter((b) => b.p50 != null);
  if (med.length < 2) return null;
  const typ = interpAt(med.map((b) => [b.age, b.p50]), Math.min(r.age, med[med.length - 1].age));
  const at48 = interpAt(med.map((b) => [b.age, b.p50]), 48);
  if (!(typ > 0)) return null;
  const ratio = r.m.views / typ;
  return { ratio, age: r.age, views: r.m.views, typical: typ, projected48: at48 ? ratio * at48 : null };
}

// pace against the same brand + platform, without the post itself (same number on every page)
function paceVsPeers(p, posts) {
  return pace(p, velocity(posts.filter((q) => q.brand === p.brand && q.platform === p.platform && q !== p)).band);
}
// the last n full days before the day of t (today is only partly over, so it never counts as a whole day)
function fullDays(t, n) {
  const today = new Date(t); today.setHours(0, 0, 0, 0);
  return dayStarts(today.getTime() - n * DAY + 12 * HOUR, today.getTime() - 1);
}

// ---------- when to post: weekday × time of day, median views index ----------
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SLOTS = ["0–4", "4–8", "8–12", "12–16", "16–20", "20–24"];
function timeGrid(posts, metric = "views") {
  const pi = indexPosts(posts, metric);
  const cells = WEEKDAYS.map(() => SLOTS.map(() => []));
  const bySlot = SLOTS.map(() => []), byDay = WEEKDAYS.map(() => []);
  for (const [p, x] of pi) {
    const d = new Date(p.t), wd = (d.getDay() + 6) % 7, s = Math.floor(d.getHours() / 4);
    cells[wd][s].push(x.li); bySlot[s].push(x.li); byDay[wd].push(x.li);
  }
  const sum = (a) => (a.length ? { li: median(a), n: a.length } : null);
  return { cells: cells.map((row) => row.map(sum)), bySlot: bySlot.map(sum), byDay: byDay.map(sum) };
}

// ---------- funnel: what viewers do per 1,000 views (48 h readings) ----------
function funnel(posts) {
  const out = {};
  for (const pl of PLATFORMS) {
    const rs = posts.filter((p) => p.platform === pl && p.r48 && p.r48.m.views);
    const s = (k) => rs.reduce((a, p) => a + (p.r48.m[k] || 0), 0), views = s("views");
    let pn = 0, pd = 0;
    for (const p of rs) { const v = value(p, p.r48, "pct"); if (v != null) { pn += v * p.r48.m.views; pd += p.r48.m.views; } }
    out[pl] = { posts: rs.length, views, pct: pd ? pn / pd : null,
      per1k: Object.fromEntries(["likes", "comments", "shares", "follows"].map((k) => [k, views ? (1000 * s(k)) / views : null])) };
  }
  return out;
}

// ---------- does a video do well everywhere? same video's 48 h views on two platforms ----------
function crossPlatform(posts, a, b) {
  const by = {};
  for (const p of posts) if (p.r48 && p.r48.m.views > 0 && (p.platform === a || p.platform === b)) (by[p.vid] = by[p.vid] || {})[p.platform] = p;
  const pts = Object.entries(by).filter(([, v]) => v[a] && v[b]).map(([id, v]) => ({ id, brand: v[a].brand, x: v[a].r48.m.views, y: v[b].r48.m.views }));
  return { pts, rho: pts.length >= 4 ? spearman(pts.map((q) => q.x), pts.map((q) => q.y)) : null };
}

// ---------- length vs how much people watch ----------
function lengthEffect(posts) {
  const pts = posts.filter((p) => p.r48 && p.dur).map((p) => ({ p, x: p.dur, y: value(p, p.r48, "pct") })).filter((q) => q.y != null);
  return { pts, fit: linreg(pts.map((q) => q.x), pts.map((q) => q.y)) };
}

// ---------- period totals ----------
function periodStats(posts, from, to) {
  const rows = posts.filter((p) => p.t >= from && p.t < to).map((p) => ({ p, r: p.r48 || p.latest, is48: !!p.r48 })).filter((x) => x.r);
  const known = (k) => rows.filter((x) => x.r.m[k] != null);
  const sum = (k) => { const h = known(k); return h.length ? h.reduce((a, x) => a + x.r.m[k], 0) : null; };
  const rate = (k) => { const h = known(k), v = h.reduce((a, x) => a + (x.r.m.views || 0), 0); return v ? sum(k) / v : null; }; // only posts that have it, over their own views
  const wmean = (fn) => { let n = 0, d = 0; for (const x of rows) { const v = fn(x); if (v != null && x.r.m.views) { n += v * x.r.m.views; d += x.r.m.views; } } return d ? n / d : null; };
  const views = sum("views");
  return { rows, views, likes: sum("likes"), shares: sum("shares"), comments: sum("comments"), follows: sum("follows"),
    watch: wmean((x) => x.r.m.avg_watch_seconds), pct: wmean((x) => value(x.p, x.r, "pct")),
    likeRate: rate("likes"), shareRate: rate("shares"), followRate: rate("follows"), videos: new Set(rows.map((x) => x.p.vid)).size };
}
// views gained on each day (from the cumulative readings), per platform
function dailyViews(posts, days) {
  const out = Object.fromEntries(PLATFORMS.map((p) => [p, days.map(() => 0)]));
  for (const p of posts) {
    let j = 0, last = 0;
    while (j < p.rs.length && p.rs[j].t < days[0]) { if (p.rs[j].m.views != null) last = p.rs[j].m.views; j++; }
    let prev = last; // views from before the window don't count as gained on its first day
    days.forEach((d, i) => {
      while (j < p.rs.length && p.rs[j].t < d + DAY) { if (p.rs[j].m.views != null) last = p.rs[j].m.views; j++; }
      out[p.platform][i] += Math.max(0, last - prev); prev = Math.max(prev, last); // a downward correction isn't re-counted when it recovers
    });
  }
  return out;
}
function dayStarts(from, to) {
  const out = [], d = new Date(from); d.setHours(0, 0, 0, 0);
  for (let t = d.getTime(); t <= to; t = new Date(new Date(t).setDate(new Date(t).getDate() + 1)).getTime()) out.push(t);
  return out;
}
function followersAt(accounts, brand, platform, t) {
  let v = null;
  for (const a of accounts) if (a.brand === brand && a.platform === platform && a.t < t && a.followers != null) v = a.followers;
  return v;
}

// ---------- retention + reach flags for What's going on ----------
// Each post at its 48 h reading (else its newest) vs the other posts of its brand + platform: needs 3 of them.
const LOW_WATCH_PCT = 40; // under this, most viewers leave in the first half
function retention(posts, since = 0) {
  // nobody watched a post at 0 plays, so its "0% watched" says nothing about the video
  const rows = posts.map((p) => { const r = p.r48 || p.latest; return { p, pct: r && r.m.views === 0 ? null : value(p, r, "pct"), views: p.r48 ? p.r48.m.views : null }; });
  const flags = [], peers = (x, k) => rows.filter((y) => y !== x && y.p.brand === x.p.brand && y.p.platform === x.p.platform && y[k] != null).map((y) => y[k]);
  for (const x of rows) {
    if (x.p.t < since) continue; // new posts only: an old flag is history, not news
    const pp = peers(x, "pct"), vp = peers(x, "views"), mp = pp.length >= 3 ? median(pp) : null, mv = vp.length >= 3 ? median(vp) : null;
    if (x.pct != null && (x.pct < LOW_WATCH_PCT || (mp != null && x.pct < 0.75 * mp))) flags.push({ post: x.p, kind: "pct", tone: "warn", value: x.pct, typical: mp });
    else if (x.pct != null && mp != null && x.pct > 1.25 * mp) flags.push({ post: x.p, kind: "pct", tone: "good", value: x.pct, typical: mp });
    if (x.views != null && mv != null && mv > 0 && x.views < 0.4 * mv) flags.push({ post: x.p, kind: "views", tone: "warn", value: x.views, typical: mv });
    else if (x.views != null && mv != null && mv > 0 && x.views > 2 * mv) flags.push({ post: x.p, kind: "views", tone: "good", value: x.views, typical: mv });
  }
  return { posts: posts.length, measured: rows.filter((x) => x.pct != null).length, flags };
}

// ---------- plain-language findings ----------
// Each: {tone: good|bad|info, conf: strong|likely|early|fact, title, detail, n, go}
function insights(M, f) {
  const out = [];
  const P = M.posts.filter((p) => (f.brand === "all" || p.brand === f.brand) && (f.platform === "all" || p.platform === f.platform));
  if (!P.length) return out;
  const pct = (x) => (x * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0) + "%";
  // 1. momentum: views gained, last 7 days vs the 7 before
  const days = fullDays(M.now, 14), dv = dailyViews(P, days);
  const tot = days.map((_, i) => PLATFORMS.reduce((a, pl) => a + dv[pl][i], 0));
  const a = tot.slice(7).reduce((s, x) => s + x, 0), b = tot.slice(0, 7).reduce((s, x) => s + x, 0);
  if (b > 0) {
    const ch = a / b - 1;
    out.push({ tone: ch >= 0 ? "good" : "bad", conf: "fact", title: `Views ${ch >= 0 ? "up" : "down"} ${pct(Math.abs(ch))} on the week before`,
      detail: `${Math.round(a).toLocaleString("en-US")} views gained in the last 7 full days vs ${Math.round(b).toLocaleString("en-US")} the week before.`, go: "analytics/growth" });
  }
  // 2. breakout + flop of the last 14 days
  const VI = indexVideos(P, "views"); // computed once: three findings below use it
  const vi = VI.filter((v) => v.t >= M.now - 14 * DAY).sort((x, y) => y.li - x.li);
  if (vi.length >= 4) {
    const top = vi[0];
    if (top.li > Math.log(2)) out.push({ tone: "good", conf: "fact", title: `“${title(top)}” did ${fmtMult(top.li)} typical views`, detail: `Best video of the last 14 days at 48 h, vs ${top.brand}'s usual post on the same platforms. One video is luck until it repeats: the learner logs it as a breakout.`, go: "video/" + top.id });
    const low = vi[vi.length - 1];
    if (low.li < Math.log(0.5)) out.push({ tone: "bad", conf: "fact", title: `“${title(low)}” got ${fmtMult(low.li)} typical views`, detail: "Weakest video of the last 14 days. Worth a look at its first 2 seconds.", go: "video/" + low.id });
  }
  // 3. live posts running well ahead or behind
  for (const pl of PLATFORMS) {
    for (const p of P.filter((q) => q.platform === pl && q.latest && q.latest.age < 40)) {
      const pc = paceVsPeers(p, M.posts);
      if (pc && (pc.ratio >= 2 || pc.ratio <= 0.4) && out.filter((x) => x.live).length < 3)
        out.push({ live: true, tone: pc.ratio >= 2 ? "good" : "bad", conf: "early", title: `${title(p)} on ${PNAME[pl]} is at ${pc.ratio.toFixed(1)}× typical pace`,
          detail: `${Math.round(pc.views).toLocaleString("en-US")} views at ${Math.round(pc.age)} h old; a typical ${p.brand} post there has ${Math.round(pc.typical).toLocaleString("en-US")} by then.${pc.projected48 ? ` On track for about ${Math.round(pc.projected48).toLocaleString("en-US")} at 48 h.` : ""}`, go: "video/" + p.vid });
    }
  }
  // 4. strongest design signals (descriptive)
  const fx = featureEffects(VI).filter((r) => r.tag === "strong" || r.tag === "likely").slice(0, 3);
  for (const r of fx) out.push({ tone: r.est > 0 ? "good" : "bad", conf: r.tag, title: `${label(r.key)} = ${label(r.val)}: ${fmtLift(r.est)} views`,
    detail: `${r.nA} videos with it vs ${r.nB} without (90% range ${fmtLift(r.lo)} to ${fmtLift(r.hi)}). A pattern, not a rule: rules come only from the learner's stricter tests.`, go: "analytics/works" });
  // 5. best posting slot
  const tg = timeGrid(P);
  const slots = tg.bySlot.map((c, i) => ({ c, i })).filter((x) => x.c && x.c.n >= 4).sort((x, y) => y.c.li - x.c.li);
  if (slots.length >= 2 && slots[0].c.li - slots[slots.length - 1].c.li > Math.log(1.25))
    out.push({ tone: "info", conf: "early", title: `Posts at ${SLOTS[slots[0].i]} h have done best so far`,
      detail: `Median ${fmtMult(slots[0].c.li)} typical views (${slots[0].c.n} posts) vs ${fmtMult(slots[slots.length - 1].c.li)} at ${SLOTS[slots[slots.length - 1].i]} h (${slots[slots.length - 1].c.n} posts). The best of 6 slots always looks good partly by chance: a hint to test, not a finding.`, go: "analytics/viewers" });
  // 6. gate calibration
  const gc = gateCalibration(VI).filter((g) => g.item !== "_mean");
  const back = gc.filter((g) => g.verdict === "backwards"), good = gc.filter((g) => g.verdict === "predicts").sort((x, y) => y.rho - x.rho);
  if (good.length) out.push({ tone: "good", conf: good[0].q <= 0.02 && good[0].n >= 20 ? "likely" : "early", title: `Gate score “${label(good[0].item)}” predicts views`, detail: `Videos scored higher on it before rendering got more views (Spearman ${good[0].rho.toFixed(2)}, ${good[0].n} videos).`, go: "analytics/works" });
  if (back.length) out.push({ tone: "bad", conf: "early", title: `Gate score “${label(back[0].item)}” points the wrong way`, detail: `Higher scores went with fewer views (Spearman ${back[0].rho.toFixed(2)}, ${back[0].n} videos): the way it's judged may need a look.`, go: "analytics/works" });
  // 7. platform watch-through
  const fu = funnel(P), fp = PLATFORMS.filter((pl) => fu[pl].pct != null && fu[pl].posts >= 3).sort((x, y) => fu[y].pct - fu[x].pct);
  if (fp.length >= 2 && fu[fp[0]].pct - fu[fp[fp.length - 1]].pct > 8)
    out.push({ tone: "info", conf: "fact", title: `${PNAME[fp[0]]} viewers watch the most`, detail: `${fu[fp[0]].pct.toFixed(0)}% watched on ${PNAME[fp[0]]} vs ${fu[fp[fp.length - 1]].pct.toFixed(0)}% on ${PNAME[fp[fp.length - 1]]} (views-weighted, 48 h).`, go: "analytics/viewers" });
  const rank = { strong: 0, likely: 1, fact: 2, early: 3 };
  return out.sort((x, y) => (x.live ? 1 : 0) - (y.live ? 1 : 0) || rank[x.conf] - rank[y.conf]);
}
// ---------- the deeper reads on the Analytics page (descriptive, like everything here) ----------
const GOAL_VIEWS = 250000;
const LADDER = [100, 1000, 10000, 100000, GOAL_VIEWS];
const viewsNow = (p) => (p.latest && p.latest.m.views != null ? p.latest.m.views : null);
const reading = (p) => p.r48 || p.latest;

// how far the posts are from the bar: how many cleared it, the best one, and how many reached each rung on the way
function goal(posts, bar = GOAL_VIEWS) {
  const v = posts.map((p) => ({ p, v: viewsNow(p) })).filter((x) => x.v != null);
  const best = v.reduce((b, x) => (!b || x.v > b.v ? x : b), null);
  return { posts: v.length, over: v.filter((x) => x.v >= bar).length, best, share: best ? best.v / bar : null, times: best && best.v > 0 ? bar / best.v : null,
    median: median(v.map((x) => x.v)), ladder: LADDER.filter((n) => n <= bar).map((n) => ({ at: n, n: v.filter((x) => x.v >= n).length })) };
}

// brands and platforms side by side: typical (median) 48 h views, the best post, % watched and what viewers do per 1,000 views
function compare(posts) {
  const out = [];
  for (const b of BRANDS) for (const pl of PLATFORMS) {
    const ps = posts.filter((p) => p.brand === b && p.platform === pl);
    if (!ps.length) continue;
    const r48 = ps.filter((p) => p.r48 && p.r48.m.views != null);
    const per1k = (k) => { const h = r48.filter((p) => p.r48.m[k] != null), v = h.reduce((a, p) => a + p.r48.m.views, 0); return v ? (1000 * h.reduce((a, p) => a + p.r48.m[k], 0)) / v : null; };
    let pn = 0, pd = 0;
    for (const p of r48) { const x = value(p, p.r48, "pct"); if (x != null && p.r48.m.views) { pn += x * p.r48.m.views; pd += p.r48.m.views; } }
    const best = ps.map(viewsNow).filter((x) => x != null);
    out.push({ brand: b, platform: pl, posts: ps.length, measured: r48.length, typical: r48.length ? median(r48.map((p) => p.r48.m.views)) : null,
      best: best.length ? Math.max(...best) : null, pct: pd ? pn / pd : null, likes: per1k("likes"), shares: per1k("shares"), comments: per1k("comments"), follows: per1k("follows"), saves: per1k("saves") });
  }
  return out;
}

// the first seconds and the finish: hook hold (still watching after the opening), finished %, average watch, % watched;
// per platform, views-weighted over the posts whose read has it; and each post that has a hook or finish number
const HOOK_KEYS = [["hook_hold_pct", "Hook hold"], ["completion_pct", "Finished"], ["avg_watch_seconds", "Avg watch"], ["pct", "% watched"]];
function hooks(posts) {
  const val = (p, r, k) => (k === "pct" ? value(p, r, "pct") : r.m[k] ?? null);
  const plats = {};
  for (const pl of PLATFORMS) {
    const rs = posts.filter((p) => p.platform === pl).map((p) => ({ p, r: reading(p) })).filter((x) => x.r && x.r.m.views);
    plats[pl] = Object.fromEntries(HOOK_KEYS.map(([k]) => {
      let n = 0, d = 0, c = 0;
      for (const x of rs) { const v = val(x.p, x.r, k); if (v != null) { n += v * x.r.m.views; d += x.r.m.views; c++; } }
      return [k, d ? { v: n / d, n: c } : null];
    }));
  }
  const rows = posts.map((p) => { const r = reading(p); return r && r.m.views ? { p, hook: r.m.hook_hold_pct ?? null, done: r.m.completion_pct ?? null, pct: value(p, r, "pct"), views: r.m.views } : null; })
    .filter((x) => x && (x.hook != null || x.done != null));
  return { plats, rows };
}

// where views come from (the Studio read's traffic sources): each post's shares weighted by its views, per platform
function traffic(posts) {
  const out = {};
  for (const pl of PLATFORMS) {
    const acc = {}; let w = 0, n = 0;
    for (const p of posts.filter((q) => q.platform === pl)) {
      const r = [...p.rs].reverse().find((x) => x.traffic && Object.keys(x.traffic).length);
      if (!r) continue;
      const tot = Object.values(r.traffic).reduce((a, x) => a + (x || 0), 0);
      if (!(tot > 0)) continue;
      const wt = Math.max(1, (r.m && r.m.views) || viewsNow(p) || 1);
      for (const [k, x] of Object.entries(r.traffic)) acc[k] = (acc[k] || 0) + ((x || 0) / tot) * wt;
      w += wt; n++;
    }
    out[pl] = { posts: n, sources: Object.entries(acc).map(([name, x]) => ({ name, share: (100 * x) / w })).sort((a, b) => b.share - a.share) };
  }
  return out;
}

// still climbing: views gained per hour between a post's last two readings (at least 2 h apart), read in the last 3 days
function momentum(posts, now) {
  const out = [];
  for (const p of posts) {
    const rs = p.rs.filter((r) => r.m.views != null);
    if (rs.length < 2) continue;
    const b = rs[rs.length - 1];
    if (b.t < now - 3 * DAY) continue;
    const a = [...rs].reverse().find((r) => b.t - r.t >= 2 * HOUR);
    if (!a) continue;
    const hours = (b.t - a.t) / HOUR, gained = Math.max(0, b.m.views - a.m.views);
    out.push({ p, perHour: gained / hours, gained, hours, at: b.t, views: b.m.views, age: b.age });
  }
  return out.sort((x, y) => y.perHour - x.perHour);
}

// when a post gets its views: each post's views at an age as a share of its views at the end age (the latest age 3+ posts with
// views reach), the median of those shares per age; posts still at 0 views say nothing about timing and are left out,
// and a post counts at an age only if it was read by then, or a little after (that first read stands in); no line drawn up from 0
function lifecycle(posts) {
  const curves = posts.map(curveOf).filter((c) => c.length);
  const at = (c, a) => interpAt(c, a);
  const end = [...AGES].reverse().find((e) => curves.filter((c) => at(c, e) > 0).length >= 3);
  if (end == null) return null;
  const ends = curves.map((c) => [c, at(c, end)]).filter(([, v]) => v > 0);
  const steps = AGES.filter((a) => a <= end).map((a) => { const sh = ends.map(([c, v]) => { const x = c[0][0] > a ? (c[0][0] <= a * 1.25 ? c[0][1] : null) : at(c, a); return x == null ? null : Math.min(1, x / v); }).filter((x) => x != null); return { age: a, share: sh.length >= 3 ? median(sh) : null, n: sh.length }; })
    .filter((x) => x.share != null);
  return steps.length >= 2 ? { end, n: ends.length, steps } : null;
}

// how uneven the results are: the share of all views the top posts hold, and how few posts make half of them
function concentration(posts) {
  const v = posts.map(viewsNow).filter((x) => x != null && x > 0).sort((a, b) => b - a);
  const tot = v.reduce((a, x) => a + x, 0);
  if (!tot || v.length < 3) return null;
  const top = (k) => v.slice(0, k).reduce((a, x) => a + x, 0) / tot;
  let half = 0, run = 0;
  while (run < tot / 2) run += v[half++];
  return { posts: v.length, total: tot, top1: top(1), top3: top(3), top10pct: top(Math.max(1, Math.round(v.length / 10))), half };
}

// the typical post week by week: median views at 48 h of the posts that went up in each of the last n weeks, per platform
function weekly(posts, now, weeks = 8) {
  const starts = Array.from({ length: weeks }, (_, i) => now - (weeks - i) * 7 * DAY);
  const out = {};
  for (const pl of PLATFORMS) out[pl] = starts.map((s) => {
    const v = posts.filter((p) => p.platform === pl && p.t >= s && p.t < s + 7 * DAY && p.r48 && p.r48.m.views != null).map((p) => p.r48.m.views);
    return { t: s, n: v.length, median: v.length ? median(v) : null };
  });
  return { starts, plats: out };
}

// videos grouped by one of their tags (world, story type, opening...): the median video vs its typical post, and the best
function byTag(vidx, tagOf, minN = 2) {
  const g = {};
  for (const v of vidx) {
    const t = tagOf(v);
    if (t == null || t === "" || v.li == null) continue;
    (g[t] = g[t] || []).push(v);
  }
  return Object.entries(g).map(([tag, vs]) => ({ tag, n: vs.length, li: median(vs.map((v) => v.li)), best: vs.reduce((b, v) => (v.li > b.li ? v : b)) }))
    .filter((x) => x.n >= minN).sort((a, b) => b.li - a.li);
}

// how steadily videos go out: new videos per day for each brand over the last n full days, against the plan of 4 a day
const PLAN_PER_DAY = 4;
function cadence(posts, now, n = 14) {
  const days = fullDays(now, n), first = {};
  for (const p of posts) if (!first[p.vid] || p.t < first[p.vid].t) first[p.vid] = { t: p.t, brand: p.brand };
  const per = Object.fromEntries(BRANDS.map((b) => [b, days.map((d) => Object.values(first).filter((f) => f.brand === b && f.t >= d && f.t < d + DAY).length)]));
  return { days, per, avg: Object.fromEntries(BRANDS.map((b) => [b, per[b].reduce((a, x) => a + x, 0) / days.length])) };
}
const PNAME = { tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram" };
const label = (k) => String(k).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const title = (v) => (v.video && v.video.title) || String(v.vid || v.id || "").split("_").slice(3).join(" ").replace(/-/g, " ");

return { PLATFORMS, BRANDS, DAY, METRICS, median, quantile, mean, rng, hash, pearson, spearman, permP, bootDiff, bhq, permDiff, linreg, snap48, build, value, trendAt, indexPosts, indexVideos, mult, fmtMult, fmtLift, featureEffects, gateCalibration, AGES, interpAt, curveOf, velocity, pace, paceVsPeers, fullDays, WEEKDAYS, SLOTS, timeGrid, funnel, crossPlatform, lengthEffect, periodStats, dailyViews, dayStarts, followersAt, LOW_WATCH_PCT, retention, insights, GOAL_VIEWS, LADDER, goal, compare, HOOK_KEYS, hooks, traffic, momentum, lifecycle, concentration, weekly, byTag, PLAN_PER_DAY, cadence, PNAME, label, title };
})();
