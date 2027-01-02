// Results: only stored figures, worked out by the dashboard's own numbers.js (N), each with the date it was read.
// The parts are functions that return a list of nodes. Another screen opens one with: res.part = 'growth'; go('results')
const res = { part: 'overview', range: 'all', sort: 'views', down: true, all: false, allVids: false, cols: 'main' };
const spanText = (a, b) => (sameDay(a, b) ? shortDay(a) : shortDay(a) + ' to ' + shortDay(b));
const RES_PARTS = [['overview', 'Overview'], ['growth', 'Growth'], ['viewers', 'Viewers'], ['works', 'What works'], ['voices', 'Voices'], ['sounds', 'Sounds'], ['posts', 'Every post']];
const RES_RANGES = [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All dates']];

// ---- what the parts share
const resKept = new WeakMap(); // slow sums are kept until new data is read
function resMemo(key, make) { const m = resKept.get(S.M) || new Map(); resKept.set(S.M, m); if (!m.has(key)) m.set(key, make()); return m.get(key); }
const resAll = () => S.M.posts.filter((p) => inBrand(p.brand) && inPlat(p.platform)); // this choice, every date
// the range counts back from the newest thing stored, not from today: nothing here is live
function resSpan() {
  const n = +res.range || 0, to = S.M.now;
  if (!n) return { days: 0, from: -Infinity, to };
  const from = addDays(dayOf(to), 1 - n);
  return { days: n, from: from.getTime(), to, before: addDays(from, -n).getTime() };
}
const resIn = (posts) => { const s = resSpan(); return posts.filter((p) => p.t >= s.from && p.t <= s.to); };
const resViewTimes = (posts) => posts.flatMap((p) => p.rs.filter((r) => r.m.views != null).map((r) => r.t));
const resNow = () => resMemo('now', () => { const t = resViewTimes(S.M.posts); return t.length ? Math.max(...t) : null; }); // the newest views figure of any post
const res48 = (posts) => { const t = posts.filter((p) => p.r48).map((p) => p.r48.t); return t.length ? `Two days after posting, read ${spanText(Math.min(...t), Math.max(...t))}` : 'Two days after posting'; };
const resReadText = (posts) => { const t = posts.map((p) => last(p, 'views')).filter(Boolean).map((l) => l.t); return t.length ? `Last figures, read ${spanText(Math.min(...t), Math.max(...t))}` : 'No figures stored'; };
const resOne = (x) => (x == null ? '–' : x.toFixed(1)), resSecs = (x) => (x == null ? '–' : x.toFixed(1) + ' s');
const resPaused = () => !!(S.d.mode && S.d.mode.paused);
const resEmpty = (text) => h('p.empty', null, text);
const resPills = (list) => h('div.ladder', null, list.map(([v, t]) => h('span', null, h('b', null, v), ' ' + t)));
const resHour = (x) => (x % 24 === 0 ? '12 AM' : x === 12 ? '12 PM' : x < 12 ? x + ' AM' : x - 12 + ' PM');
const resSlot = (s) => { const [a, b] = String(s).split('–'); return `${resHour(+a)} to ${resHour(+b)}`; };
const resIndex = () => resMemo(`idx|${S.brand}|${S.platform}`, () => new Map(N.indexVideos(resAll(), 'views').map((v) => [v.id, v]))); // against posts of every date, so a range doesn't move it
const resWide = (n) => h('div', { style: 'max-width:100%;overflow-x:auto' }, n); // pills wider than a narrow window scroll by themselves

function resultsView() {
  const P = resAll(), part = S.q.trim() ? 'posts' : RES_PARTS.some((x) => x[0] === res.part) ? res.part : 'overview'; // searching looks through the posts
  const free = part === 'voices' || part === 'sounds', posts = free ? P : resIn(P), s = resSpan(), times = P.map((p) => last(p, 'views')).filter(Boolean).map((l) => l.t);
  const pick = (k) => redrawn(() => { res.part = k; if (S.q) S.q = $('q').value = ''; }), dates = s.days ? `Posted ${spanText(s.from, s.to)}` : P.length ? `Posted ${spanText(Math.min(...P.map((p) => p.t)), Math.max(...P.map((p) => p.t)))}` : '';
  const out = [title('Results', h('span.count', null, times.length ? `Newest figure read ${when(Math.max(...times))}` : 'No figures stored'), h('div.ctrls', null, brandPills(), platPills())),
    h('div.titlerow', null, resWide(pills('part', RES_PARTS, part, pick, 'Part')), h('div.ctrls', null, free ? h('span.count', null, 'All dates') : [h('span.count', null, dates), pills('range', RES_RANGES, res.range, (k) => { res.range = k; draw(); }, 'Date posted')]))];
  if (part === 'overview') out.push(resFresh());
  if (S.d.numbers_changed) out.push(h('div.notice', { k: 'warn' }, 'The content dashboard now works out its results differently from the copy in this app, so the two may not agree until the copy is renewed.'));
  if (!free && !P.length) return [...out, h('div.card', null, resEmpty(failed('results') ? lookUp('The posts could not be read.') : 'No posts yet for this choice.'))];
  if (!free && !posts.length) {
    out.push(h('div.card', null, resEmpty(`No post went out in these ${s.days} days (${spanText(s.from, s.to)}, counted back from the newest stored figure). The last one is from ${dayName(Math.max(...P.map((p) => p.t)))}.`), h('div', { style: 'margin-top:12px' }, h('button.btn', { onclick: () => { res.range = 'all'; draw(); } }, 'Show all dates'))));
    if (part === 'overview') out.push(resShort(), resBoard(P), followers(S.M), resReview());
    return out;
  }
  const missing = () => [h('div.card', null, resEmpty('This part could not be loaded.'))];
  const make = { overview: () => resOverview(posts, P), growth: () => growthPart(posts), viewers: () => viewersPart(posts), works: () => (typeof worksPart === 'function' ? worksPart(posts) : missing()),
    voices: () => (typeof voicesPart === 'function' ? voicesPart(posts) : missing()), sounds: () => (typeof soundsPart === 'function' ? soundsPart(posts) : missing()), posts: () => resPosts(posts) };
  return [...out, ...[make[part]()].flat()];
}

// when the platforms' pages were last read, and why no new read is coming
function resFresh() {
  const r = S.d.public_read, st3 = ((S.d.health || {}).sources || []).find((s) => s.key === 'studio');
  return h(r && r.error ? 'div.notice' : 'p.count', r && r.error ? { k: 'warn' } : null, r && r.at ? `Public pages last read ${when(r.last_ok || r.at)}. ` : 'No read of the public pages is stored. ', r && r.error ? `The read ${when(r.at)} failed: ${r.error} ` : null,
    resPaused() ? 'No new read happens while the work is paused. ' : r && r.next_run ? `The next one is planned for ${when(r.next_run)}. ` : null, st3 && st3.detail ? `Studio pages: ${st3.detail}.` : null);
}

// ---- Overview
function resOverview(posts, P) {
  const read = posts.map((p) => last(p, 'views')).filter(Boolean), times = read.map((l) => l.t), g = N.goal(posts), total = read.reduce((a, l) => a + l.v, 0);
  const kpi = (l, v, s, more) => h('section.card.kpi', null, h('span', null, l), h('b', null, v), more, h('span', null, s));
  return [resAlarm(), h('div.kpis', null,
    kpi('Posts that reached 250,000 views', `${num(g.over)} of ${num(g.posts)}`, g.posts < posts.length ? `${plural(posts.length - g.posts, 'post')} without a figure` : g.over ? 'Your bar for a post that worked' : 'None has reached your bar so far'),
    kpi('Best post', g.best ? num(g.best.v) : '–', g.best ? [`${N.title(g.best.p)}, ${PNAME[g.best.p.platform]}. `, `${(g.share * 100).toFixed(g.share < 0.1 ? 1 : 0)}% of 250,000`] : 'No figures', g.best ? h('div.meter', { 'aria-hidden': 'true' }, h('i', { style: `--p:${Math.min(100, g.share * 100)}%` })) : null),
    kpi('Typical post (middle one)', num(g.median), 'Half of the posts did better, half worse'),
    kpi('Views together', num(total), times.length ? `Each post\u2019s last figure, read ${spanText(Math.min(...times), Math.max(...times))}` : 'No figures')),
  resShort(), resWords(posts, P), gainCard(posts), resBoard(P), compareCard(posts), resAverages(P), rungs(g), followers(S.M), resReview()];
}
function resReview() {
  const r = S.d.review;
  return r && r.text ? h('div.card', null, h('div.chead', null, h('h3', null, 'Last daily review'), h('span.count', null, r.date)), more('Read it', md(r.text))) : null;
}
// posts whose public page shows no plays, and accounts with fewer public posts than recorded
function resAlarm() {
  const x = S.d.health || {}, brandOf = (id) => String(id).split('_')[1], silent = (x.silent || []).filter((s) => inBrand(brandOf(s.video_id)) && inPlat(s.platform)), gaps = (x.gaps || []).filter((g) => inBrand(g.brand) && inPlat(g.platform));
  if (!silent.length && !gaps.length) return null;
  const name = (s) => h('button.link', { 'data-vid': s.video_id, onclick: () => sheet(s.video_id) }, `${N.title({ vid: s.video_id, video: S.M.vids[s.video_id] })} on ${PNAME[s.platform] || s.platform}`);
  return h('div.notice', { k: 'warn' }, silent.length ? h('div', null, h('b', null, `${plural(silent.length, 'post')} showed 0 plays on the public page. `), silent.slice(0, 3).map((s, i) => [i ? ', ' : '', name(s)]), silent.length > 3 ? ` and ${silent.length - 3} more.` : '.') : null,
    gaps.map((g) => h('div', null, h('b', null, `${g.brand} on ${PNAME[g.platform] || g.platform}: `), `${plural(g.public, 'post')} public, ${num(g.recorded)} recorded.`)),
    h('div', null, systemNote('look at these in TikTok Studio.')));
}

// ---- the short version: findings from N, in plainer words
const RES_SURE = { strong: ['Strong', 'ok', 'Enough videos on enough days, and still clear after allowing for lucky splits.'], likely: ['Likely', 'info', 'Clear so far, but on few videos.'],
  fact: ['Counted', '', 'A plain count, nothing estimated.'], early: ['Early hint', 'warn', 'Too little data to rely on: something to try.'] };
const badgeSure = (c) => { const [t, k, why] = RES_SURE[c] || [words(c), '', '']; return h('span.badge', { k, title: why }, t); };
const resPlain = (t) => String(t).replace(/(\d+)–(\d+) h\b/g, (_, a, b) => resSlot(a + '–' + b)).replace(/Spearman (-?[\d.]+)/g, 'link $1, where 1 is perfect and 0 is none').replace(': the learner logs it as a breakout', '')
  .replace(/^Median /, 'Middle post at ').replace('views-weighted, 48 h', 'bigger posts count more, two days after posting').replace(/\bat 48 h\b/g, 'two days after posting').replace('rules come only from the learner\'s stricter tests', 'the project\'s own rules need stricter tests');
function resShort() {
  const list = resMemo(`ins|${S.brand}|${S.platform}`, () => N.insights(S.M, { brand: S.brand, platform: S.platform })).slice(0, 4);
  const open = (x) => { const [a, b] = String(x.go || '').split('/'); return a === 'video' ? h('button.btn.small', { 'data-vid': b, onclick: () => sheet(b) }, 'Open the video') : RES_PARTS.some((p) => p[0] === b) ? h('button.btn.small', { onclick: () => { res.part = b; Suite.page(() => { draw(); $('scroller').scrollTop = 0; }); } }, 'See it') : null; };
  return figure('The short version', { id: 'res-short', sub: `All posts of this choice, whatever dates are picked. ${resNow() ? 'Figures up to ' + shortDay(resNow()) : ''}`, info: 'The strongest findings come first. The label says how sure each one is: rest the pointer on it to see why.' },
    list.length ? h('div.rows', null, list.map((x, i) => { const why = (RES_SURE[x.conf] || [])[2], first = why && list.findIndex((y) => y.conf === x.conf) === i; return h('div.row', { style: 'flex-wrap:wrap' }, h('span.g', { style: 'flex:1 1 220px' }, h('span.t', null, resPlain(x.title)), h('small', null, resPlain(x.detail) + tinyFound(x, S.platform)), first ? h('small', null, `${RES_SURE[x.conf][0]}: ${why}`) : null), badgeSure(x.conf), open(x)); })) : resEmpty('Nothing stands out in the stored figures.'));
}
function resWords(posts, P) {
  const g = N.goal(posts), li = [], link = (p) => h('button.link', { 'data-vid': p.vid, onclick: () => sheet(p.vid) }, N.title(p)), acct = (r) => `${r.brand} on ${PNAME[r.platform]}`;
  if (g.best) li.push([link(g.best.p), ` on ${PNAME[g.best.p.platform]} is the best post, with ${num(g.best.v)} views. `, g.over ? 'It reached your bar.' : g.times == null ? 'No post has a view yet.' : `It would need ${g.times >= 10 ? num(g.times) : g.times.toFixed(1)} times that to reach 250,000.`]);
  const c = N.compare(posts).filter((r) => r.typical != null && r.measured >= 2).sort((a, b) => b.typical - a.typical), z = c[c.length - 1];
  if (c.length > 1) li.push(`The strongest account is ${acct(c[0])} (typical post ${num(c[0].typical)} views after two days), the weakest ${acct(z)} (${num(z.typical)}).`);
  const k = N.concentration(posts); if (k) li.push(`Results are ${k.top3 > 0.5 ? 'very ' : ''}uneven: the top 3 posts hold ${pct(k.top3 * 100)} of all views, and ${plural(k.half, 'post')} of the ${num(k.posts)} with views make half of them.`);
  const y = N.traffic(posts).youtube, src = y.sources[0]; if (src) li.push(`On YouTube, ${pct(src.share)} of the views came from: ${src.name} (${plural(y.posts, 'post')} with this figure).`);
  const hk = N.hooks(posts).plats, hh = PLATS.filter((p) => hk[p].hook_hold_pct); if (hh.length) li.push(`Still watching after the opening: ${hh.map((p) => `${pct(hk[p].hook_hold_pct.v)} on ${PNAME[p]}`).join(', ')}.${hh.some((p) => hk[p].hook_hold_pct.v < 70) ? ' Under 70% means the opening loses people before the story starts.' : ''}`);
  const now = resNow(), mo = now ? N.momentum(posts, now).filter((m) => m.perHour >= 1) : [];
  if (mo.length) li.push([`${plural(mo.length, 'post was', 'posts were')} still gaining views at the last readings (up to ${shortDay(now)}). The fastest, `, link(mo[0].p), ` on ${PNAME[mo[0].p.platform]}, gained ${resOne(mo[0].perHour)} an hour.`]);
  const cad = N.cadence(P, S.M.now, 7); li.push(`New videos a day in the 7 full days before ${shortDay(S.M.now)}: ${N.BRANDS.filter(inBrand).map((b) => `${b} ${resOne(cad.avg[b])}`).join(', ')}. The plan was ${N.PLAN_PER_DAY} per brand.`);
  return figure('In plain words', { id: 'res-words', sub: resReadText(posts) }, h('ul', { style: 'margin:0;padding-left:18px;max-width:95ch;line-height:1.6' }, li.map((x) => h('li', null, x))));
}
function rungs(g) {
  const top = [...g.ladder].reverse().find((r) => r.n > 0), next = top && g.ladder[g.ladder.indexOf(top) + 1];
  return figure('How far the posts got', { id: 'res-rungs', sub: 'Counted at each post\u2019s last figure', info: 'Each number is how many posts passed that many views. A post counts at every step it passed. The last step is your bar.',
    table: { cols: ['Views', 'Posts that reached it', 'Share of posts'], rows: g.ladder.map((r) => [num(r.at), num(r.n), g.posts ? pct((100 * r.n) / g.posts) : '–']) },
    means: !g.posts ? null : !top ? 'No post has passed 100 views yet.' : !next ? `${plural(top.n, 'post')} reached your bar. That is the kind of post to study and repeat.` : `Every post so far stops before ${num(next.at)} views. That is the next step to aim for.` },
  g.posts ? h('div.ladder', null, g.ladder.map((r) => h('span', null, h('b', null, num(r.n)), ` of ${num(g.posts)} reached ${num(r.at)}`))) : null);
}

function gainCard(posts) {
  const t = resViewTimes(posts), sub = 'From one stored figure to the next';
  if (!t.length) return figure('New views per day', { id: 'res-gain', sub }, resEmpty('No figures stored.'));
  const days = N.dayStarts(Math.min(...posts.map((p) => p.t)), Math.max(...t)).slice(-60), by = N.dailyViews(posts, days), plats = PLATS.filter((p) => posts.some((x) => x.platform === p));
  // a day without a reading is not a day without views: cut the days exactly where dailyViews does
  const read = Object.fromEntries(plats.map((p) => { const ts = resViewTimes(posts.filter((x) => x.platform === p)); return [p, days.map((d, i) => ts.some((x) => x >= (i ? days[i - 1] + N.DAY : d) && x < d + N.DAY))]; }));
  const v = Object.fromEntries(plats.map((p) => [p, days.map((_, i) => (read[p][i] ? by[p][i] : null))])), any = days.map((_, i) => plats.some((p) => read[p][i])), sum = days.map((_, i) => plats.reduce((a, p) => a + (v[p][i] || 0), 0)), none = days.filter((_, i) => !any[i]);
  const xs = days.map((d, i) => ({ name: shortDay(d), tip: dayName(d), more: !any[i] ? ['Nothing was read that day'] : [`Together ${num(sum[i])} new views`, ...plats.filter((p) => !read[p][i]).map((p) => `${PNAME[p]}: not read that day`)] }));
  const chart = columns(`New views per day, ${spanText(days[0], days[days.length - 1])}, most on one day ${num(Math.max(...sum))}`, xs, plats.map((p) => ({ k: p, name: PNAME[p], v: v[p] })), { fmt: num, total: false, labels: true });
  chart.classList.add('bars');
  return figure('New views per day', { id: 'res-gain', sub, info: 'Each column is one day; its colours are the platforms. New views are the difference between two readings, so views from a day nobody read land on the next day that was read. Point at a day to see its figures. Only the posts in the picked dates count. When a platform lowers a count later, that isn\u2019t taken off here, so all days together can be a little above the views together.',
    table: { cols: ['Day', ...plats.map((p) => PNAME[p]), 'Together'], rows: days.map((d, i) => [dayName(d), ...plats.map((p) => (v[p][i] == null ? 'not read' : num(v[p][i]))), any[i] ? num(sum[i]) : 'not read']).reverse() } },
  legend(plats.map((p) => [p, PNAME[p], num(v[p].reduce((a, x) => a + (x || 0), 0)) + ' together'])), chart,
  none.length ? h('p.note', null, `Nothing was read on ${plural(none.length, 'day')}: ${none.slice(0, 8).map(shortDay).join(', ')}${none.length > 8 ? ' and more' : ''}.`) : null);
}

// 7 full days against the 7 before, counted back from the newest views figure: follower figures can be newer, and then both weeks are empty
function resBoard(P) {
  const end = resNow(), title = 'Scoreboard', all = 'All posts of this choice, whatever dates are picked';
  if (!end || !P.length) return figure(title, { id: 'res-board', sub: all }, resEmpty('No views are stored for this choice.'));
  const days = N.fullDays(end, 14), sum = (a) => a.reduce((x, y) => x + y, 0), rows = [];
  for (const b of N.BRANDS) for (const p of PLATS) {
    const ps = P.filter((x) => x.brand === b && x.platform === p); if (!ps.length) continue;
    const t = resViewTimes(ps), read = t.length ? Math.max(...t) : null, dv = N.dailyViews(ps, days)[p], now = read != null && read >= days[7] ? sum(dv.slice(7)) : null, was = read != null && read >= days[0] ? sum(dv.slice(0, 7)) : null;
    const a = S.M.accounts.filter((x) => x.brand === b && x.platform === p && x.followers != null), z = a[a.length - 1], w = z && earlier(a, z);
    rows.push({ b, p, read, now, was, full: read != null && read >= days[13], typical: N.median(ps.filter((x) => x.r48 && x.r48.m.views != null && x.t >= end - 30 * N.DAY).map((x) => x.r48.m.views)), z, w });
  }
  const most = Math.max(1, ...rows.map((r) => r.now || 0)), change = (r) => (r.full && r.was > 0 ? N.fmtLift(Math.log(r.now / r.was)) : '–'), late = rows.filter((r) => !r.full);
  const gain = (r) => (r.w ? `${r.z.followers - r.w.x.followers >= 0 ? '+' : '−'}${num(Math.abs(r.z.followers - r.w.x.followers))} in ${plural(r.w.days, 'day')}` : 'no earlier figure');
  return figure(title, { id: 'res-board', sub: `${spanText(days[7], days[13])} against ${spanText(days[0], days[6])}. ${all}`,
    info: `New views in the last 7 full days with stored figures, against the 7 full days before. It counts back from ${dayName(end)}, the newest views figure, not from today. Typical is the middle post of the 30 days before that, two days after posting. The change is left out when an account wasn\u2019t read up to the end, because its newer week is then too low.`,
    means: late.length ? `${late.map((r) => `${r.b} on ${PNAME[r.p]}`).join(', ')}: not read up to ${shortDay(days[13])}, so the newer week holds only the views up to the last reading and can\u2019t be compared.` : null },
  h('div.sheetbox', { style: 'margin-bottom:0;border-radius:0' }, h('table.sheet', null, h('thead', null, h('tr', null, ['Account', 'New views', '7 days before', 'Change', 'Typical post', 'Followers', 'Views read'].map((t) => h('th', null, t)))),
    h('tbody', null, rows.map((r) => h('tr', null, h('td', null, `${r.b}, ${PNAME[r.p]}`), h('td', null, r.now == null ? 'not read' : num(r.now), r.now ? h('div.meter', { 'aria-hidden': 'true', style: 'margin:5px 0 0' }, h('i', { style: `--p:${((100 * r.now) / most).toFixed(1)}%` })) : null), h('td', null, r.was == null ? 'not read' : num(r.was)), h('td', null, change(r)), h('td', null, num(r.typical)),
      h('td', null, r.z ? [num(r.z.followers), h('small', { title: 'Read ' + when(r.z.t) }, gain(r)), h('small', null, 'read ' + shortDay(r.z.t))] : 'unknown'), h('td', null, r.read ? shortDay(r.read) : 'never')))))));
}

function compareCard(posts) {
  const rows = N.compare(posts), lead = (k) => rows.filter((r) => r[k] != null).sort((a, b) => b[k] - a[k])[0], acct = (r) => `${r.brand} on ${PNAME[r.platform]}`, two = (x) => (x == null ? '–' : x.toFixed(2));
  const t = lead('typical'), w = lead('pct'), s = lead('shares'), top = (k, r, text) => (r[k] != null && rows.filter((x) => x[k] != null).length > 1 && lead(k)[k] > 0 && r[k] === lead(k)[k] ? h('b', null, text) : text);
  const says = [t && `${acct(t)} has the biggest typical post (${num(t.typical)} views)`, w && `${acct(w)} keeps people watching longest (${pct(w.pct)})`, s && s.shares > 0 && `${acct(s)} gets shared most (${resOne(s.shares)} per 1,000 views)`].filter(Boolean);
  return figure('Brands and platforms', { id: 'res-compare', sub: 'Typical = the middle post, two days after posting', info: 'One row per account. The best figure of each column is bold. Best post is the last views figure of the account\u2019s best post; the rest was read about two days after posting. A dash means the platform never gave that figure, not zero. Point at a typical figure to see how many posts it stands on.',
    means: says.length ? says.join('; ') + '. Shares and watch time are what the feeds reward.' : null,
    table: { cols: ['Account', 'Posts', 'With a two-day figure', 'Typical views', 'Best post', 'Watched', 'Likes per 1,000', 'Shares', 'Comments', 'Follows', 'Saves'], rows: rows.map((r) => [`${r.brand}, ${PNAME[r.platform]}`, num(r.posts), num(r.measured), num(r.typical), num(r.best), pct(r.pct), two(r.likes), two(r.shares), two(r.comments), two(r.follows), two(r.saves)]) } },
  h('div.sheetbox', { style: 'margin-bottom:0;border-radius:0' }, h('table.sheet', null,
    h('thead', null, h('tr', null, ['Brand', 'Platform', 'Posts', 'Typical views', 'Best post', 'Watched', 'Likes per 1,000 views', 'Shares per 1,000', 'Last read'].map((x, i) => h('th' + (i === 1 ? '.left' : ''), null, x)))),
    h('tbody', null, rows.map((r) => { const at = posts.filter((p) => p.brand === r.brand && p.platform === r.platform).map((p) => last(p, 'views')).filter(Boolean).map((l) => l.t);
      return h('tr', null, h('td', null, r.brand), h('td.left', null, PNAME[r.platform]), h('td', null, num(r.posts)), h('td', { title: `${r.measured} of ${r.posts} posts have a figure two days after posting` }, top('typical', r, num(r.typical))), h('td', null, top('best', r, num(r.best))), h('td', null, top('pct', r, pct(r.pct))), h('td', null, top('likes', r, resOne(r.likes))), h('td', null, top('shares', r, resOne(r.shares))), h('td', null, at.length ? shortDay(Math.max(...at)) : '–')); })))));
}

// one table: average watch, rates and totals of the picked dates against the same number of days before
function resAverages(P) {
  const s = resSpan(), now = N.periodStats(P, s.from, s.to + 1), old = s.days ? N.periodStats(P, s.before, s.from) : null, prev = old && old.rows.length ? old : null, per = (x) => (x == null ? null : x * 1000);
  const typ = (st) => N.median(st.rows.filter((x) => x.is48).map((x) => x.r.m.views)), has = (k) => now.rows.filter((x) => (k === 'pct' ? N.value(x.p, x.r, 'pct') : x.r.m[k]) != null).length;
  const list = [['Typical post after two days, views', typ, num, now.rows.filter((x) => x.is48 && x.r.m.views != null).length], ['Average watch time', (x) => x.watch, resSecs, has('avg_watch_seconds')], ['Share of a video watched', (x) => x.pct, pct, has('pct')], ['Likes per 1,000 views', (x) => per(x.likeRate), resOne, has('likes')],
    ['Shares per 1,000 views', (x) => per(x.shareRate), resOne, has('shares')], ['Follows per 1,000 views', (x) => per(x.followRate), resOne, has('follows')], ['Comments, all together', (x) => x.comments, num, has('comments')]];
  const change = (f) => { const a = f(now), b = prev ? f(prev) : null; return a == null || b == null ? '–' : b === 0 ? (a ? 'from 0' : 'same') : Math.abs(a / b - 1) < 0.005 ? 'same' : a ? N.fmtLift(Math.log(a / b)) : '−100%'; };
  const half = now.rows.filter((x) => x.is48 && x.r.m.views != null).sort((a, b) => a.p.t - b.p.t), cut = Math.floor(half.length / 2), mid = (l) => N.median(l.map((x) => x.r.m.views)), older = mid(half.slice(0, cut)), newer = mid(half.slice(cut));
  return figure('What a post gets', { id: 'res-averages', sub: 'Two days after posting, or the last figure when there is none',
    info: 'Watch time and share watched count big posts more. The rates only count posts where the platform gave that figure, which is what "read on" says. Few posts make a shaky figure.' + (s.days ? ` Before means the ${s.days} days before the picked ones.` : ' Pick a number of days above to compare with the days before.'),
    means: half.length >= 4 ? `Getting better? ${newer >= older ? 'Yes' : 'Not yet'}: the newer half of ${num(half.length)} posts is typically at ${num(newer)} views after two days, the older half at ${num(older)}.` : 'Too few posts have a two-day figure to say whether they are getting better (4 needed).' },
  h('div.sheetbox', { style: 'margin-bottom:0;border-radius:0' }, h('table.sheet', null, h('thead', null, h('tr', null, ['Figure', 'Value', 'Read on', ...(prev ? ['Before', 'Change'] : [])].map((t) => h('th', null, t)))),
    h('tbody', null, list.map(([t, f, fmt, n]) => h('tr', null, h('td', null, t), h('td', null, n ? fmt(f(now)) : 'not read'), h('td', null, `${num(n)} of ${plural(now.rows.length, 'post')}`), prev ? [h('td', null, f(prev) == null ? '–' : fmt(f(prev))), h('td', null, change(f))] : null))))),
  s.days && !prev ? h('p.note', null, 'No posts with figures in the days before, so there is nothing to compare with.') : null);
}

// the reading to compare the newest one (z) with: a week older, 6 to 8 days counts, the closest to 7 first; with none, the last one before that, whatever its age
function earlier(list, z) {
  const old = list.map((x) => ({ x, days: Math.round((dayOf(date(z.t)) - dayOf(date(x.t))) / DAYMS) })), week = old.filter((o) => o.days >= 6 && o.days <= 8).sort((a, b) => Math.abs(a.days - 7) - Math.abs(b.days - 7) || b.x.t - a.x.t);
  return week[0] || old.filter((o) => o.days > 8).sort((a, b) => b.x.t - a.x.t)[0] || null;
}
function followers(M) {
  const rows = [], lists = {};
  for (const b of N.BRANDS.filter(inBrand)) for (const p of PLATS.filter(inPlat)) {
    const a = M.accounts.filter((x) => x.brand === b && x.platform === p && x.followers != null), z = a[a.length - 1];
    if (!z) { rows.push([b, p, null]); continue; }
    lists[b + p] = a; rows.push([b, p, z, earlier(a, z)]);
  }
  // one point a day (the last figure by then), from an account's first reading to its last one
  const seen = Object.values(lists).flat().map((x) => x.t), days = seen.length ? N.dayStarts(Math.min(...seen), Math.max(...seen)) : [];
  const on = (b, p, d) => { const a = lists[b + p], next = addDays(new Date(d), 1).getTime(); return a && next > a[0].t && d <= a[a.length - 1].t ? N.followersAt(a, b, p, next) : null; };
  const have = rows.filter((r) => r[2]), brands = N.BRANDS.filter((b) => have.some((r) => r[0] === b)), lineOf = (b) => have.filter((r) => r[0] === b).map(([, p]) => ({ k: p, name: PNAME[p], pts: days.map((d) => [d, on(b, p, d)]).filter((x) => x[1] != null) }));
  return figure('Followers', { id: 'res-followers', sub: seen.length ? `Read ${spanText(Math.min(...seen), Math.max(...seen))}` : null, info: 'The table has the newest stored number of each account next to an older one. The lines show every stored number; on a day without a reading a line keeps its last number, and it ends at the last reading.',
    table: { cols: ['Day', ...have.map(([b, p]) => `${b}, ${PNAME[p]}`)], rows: days.map((d) => [dayName(d), ...have.map(([b, p]) => { const v = on(b, p, d); return v == null ? '–' : num(v); })]).reverse() } },
  h('div.sheetbox', { style: 'margin-bottom:0;border-radius:0' }, h('table.sheet', null, h('thead', null, h('tr', null, ['Brand', 'Platform', 'Followers', 'Earlier', 'Read'].map((t, i) => h('th' + (i === 1 ? '.left' : ''), null, t)))),
    h('tbody', null, rows.map(([b, p, z, w]) => h('tr', null, h('td', null, b), h('td.left', null, PNAME[p]), h('td', null, z ? num(z.followers) : 'unknown'), h('td', null, w ? [num(w.x.followers), h('small', null, `${shortDay(w.x.t)}, ${w.days === 7 ? 'a week' : plural(w.days, 'day')} before`)] : z ? h('span.mute', { title: 'No figure from about a week before or older is stored' }, 'unknown') : '–'), h('td', null, z ? when(z.t) : '–')))))),
  brands.length ? h('div.two', null, brands.map((b) => { const l = lineOf(b); return h('div', null, h('p.count', { style: 'margin:0 0 6px' }, b), legend(l.map((s) => [s.k, s.name])), lines(`Followers of ${b}, ${spanText(days[0], days[days.length - 1])}`, l, { fmt: num, height: 170 })); })) : resEmpty('No follower numbers are stored yet.'));
}

// ---- Every post
const resPosts = (posts) => { const shown = posts.filter((p) => match(N.title(p), p.brand, PNAME[p.platform], p.vid)); return S.q.trim() ? [postTable(shown)] : [postTable(shown), resRank(posts), resTop(posts)]; };
// the videos in order: against their typical post first, then pace, then views
function resRank(posts) {
  const by = new Map(), idx = resIndex(); for (const p of posts) by.set(p.vid, [...(by.get(p.vid) || []), p]);
  const rows = [...by].map(([id, ps]) => { const read = ps.filter((p) => p.latest && p.latest.m.views != null), all = N.periodStats(read.map((p) => ({ ...p, r48: null })), -Infinity, Infinity), pace = read.filter((p) => p.latest.age < 72).map((p) => N.paceVsPeers(p, S.M.posts)).filter(Boolean);
    return { id, ps, p: ps[0], t: Math.min(...ps.map((p) => p.t)), views: all.views, pct: N.periodStats(ps, -Infinity, Infinity).pct, li: idx.has(id) ? idx.get(id).li : null, tiny: idx.has(id) ? tinyMark(idx.get(id)) : pace.some((x) => tinyUsual(x.typical)) ? ' (means little)' : '', pace: pace.length ? N.mean(pace.map((x) => x.ratio)) : null, pub: read.length && read.every((p) => p.latest.src === 'public') }; });
  const score = (v) => (v.li != null ? 2e6 + v.li : v.pace != null ? 1e6 + Math.log(v.pace || 1e-3) : v.views != null ? v.views / 1e9 : -1); rows.sort((a, b) => score(b) - score(a) || b.t - a.t);
  const vs = (v) => (v.li != null ? `${N.fmtMult(v.li)} typical${v.tiny}` : v.pace != null ? `${v.pace.toFixed(1)}× the usual pace${v.tiny}` : 'too few to compare'), list = res.allVids ? rows : rows.slice(0, 10);
  return figure('Best against what\u2019s usual for the brand', { id: 'res-rank', sub: resReadText(posts), info: 'Ranked by how a video did against the typical post of its brand on the same platforms around the same time: 1.3× typical means 30% more. That needs a figure two days after posting and at least 3 other posts. Views are the last figure of every platform added up; watched is from two days after posting. "Public page only" means plays, likes and shares without watch time.',
    table: { cols: ['Video', 'Brand', 'Posted', ...PLATS.filter(inPlat).map((p) => PNAME[p]), 'Views', 'Watched', 'Against typical'], rows: rows.map((v) => [N.title(v.p), v.p.brand, shortDay(v.t), ...PLATS.filter(inPlat).map((k) => { const p = v.ps.find((x) => x.platform === k), l = p && last(p, 'views'); return l ? num(l.v) : p ? 'not read' : '–'; }), num(v.views), pct(v.pct), v.views != null ? vs(v) : '–']) } },
  h('div.rows', null, list.map((v, i) => h('button.row', { 'data-vid': v.id, onclick: () => sheet(v.id), title: v.ps.map((p) => { const l = last(p, 'views'); return `${PNAME[p.platform]}: ${l ? num(l.v) + ' views' : 'not read'}`; }).join('\n') }, h('span.mute', { style: 'width:20px;text-align:right' }, i + 1), pic(v.id), h('span.g', null, h('span.t', null, N.title(v.p)), h('small', null, `${v.p.brand}, ${shortDay(v.t)}, ${PLATS.filter((k) => v.ps.some((p) => p.platform === k)).map((k) => PNAME[k]).join(', ')}`)),
    h('span', { style: 'text-align:right;max-width:42%' }, h('b', null, v.views != null ? plural(v.views, 'view') : 'not read'), v.views != null ? h('small', null, vs(v)) : null, h('small', null, [v.pct != null ? pct(v.pct) + ' watched' : null, v.pub ? 'public page only' : null].filter(Boolean).join(', ')))))),
  tinyNote(list.map((v) => idx.get(v.id)).filter(Boolean)),
  rows.length > 10 ? h('div', { style: 'padding-top:12px' }, h('button.btn.small', { onclick: () => { res.allVids = !res.allVids; draw(); } }, res.allVids ? 'Show the top 10' : `Show all ${rows.length} videos`)) : null);
}
function resTop(posts) {
  const by = {}, idx = resIndex(), plats = PLATS.filter((p) => posts.some((x) => x.platform === p));
  for (const x of N.periodStats(posts, -Infinity, Infinity).rows) (by[x.p.vid] = by[x.p.vid] || []).push(x);
  const rows = Object.entries(by).map(([id, xs]) => { const s = N.periodStats(xs.map((x) => x.p), -Infinity, Infinity); return { id, xs, p: xs[0].p, views: s.views || 0, pct: s.pct, like: s.likeRate, li: idx.has(id) ? idx.get(id).li : null, tiny: tinyMark(idx.get(id)), of: (k) => { const x = xs.find((y) => y.p.platform === k); return x ? x.r.m.views : null; } }; }).sort((a, b) => b.views - a.views);
  const vs = (v) => (v.li != null ? N.fmtMult(v.li) + ' typical' + v.tiny : ''), per = (v) => (v.like == null ? '–' : resOne(v.like * 1000));
  return figure('Top videos two days after posting', { id: 'res-top', sub: res48(posts), info: 'The 15 videos with the most views about two days after posting, so older videos have no head start. A post without a two-day figure counts with its last one. The colours are the platforms; click a bar to open the video.',
    table: { cols: ['Video', 'Brand', ...plats.map((p) => PNAME[p]), 'Together', 'Against typical', 'Watched', 'Likes per 1,000 views'], rows: rows.map((v) => [N.title(v.p), v.p.brand, ...plats.map((p) => num(v.of(p))), num(v.views), vs(v) || 'too few to compare', pct(v.pct), per(v)]) } },
  rows.length ? [legend(plats.map((p) => [p, PNAME[p]])), bars('Top videos by views two days after posting', rows.slice(0, 15).map((v) => ({ name: N.title(v.p), sub: `${v.p.brand}, ${shortDay(v.p.t)}, ${voiceName(v.p.voice)}`, parts: plats.map((p) => [p, v.of(p) || 0, PNAME[p]]), note: v.li != null ? N.fmtMult(v.li) + ' typical' : '', vid: v.id,
    tip: [...plats.filter((p) => v.of(p) != null).map((p) => `${PNAME[p]} ${num(v.of(p))}`), `Together ${num(v.views)}`, v.li != null ? `${vs(v)} (${N.fmtLift(v.li)})` : 'Too few posts to compare', `Watched ${pct(v.pct)}`, `Likes per 1,000 views ${per(v)}`] }))), tinyNote(rows.slice(0, 15).map((v) => idx.get(v.id)).filter(Boolean))] : null);
}
const resAge = (p) => (p.latest ? p.latest.age : null), resPace = (p) => (p.latest && p.latest.age < 72 ? resMemo('pace|' + p.key, () => N.paceVsPeers(p, S.M.posts)) : null);
const resLast = (k) => (p) => (last(p, k) || {}).v, resRate = (k) => (p) => N.value(p, p.latest, k);
const COLS = [['title', 'Video', (p) => N.title(p).toLowerCase()], ['platform', 'Platform', (p) => p.platform], ['t', 'Posted', (p) => p.t], ['views', 'Views', resLast('views'), num], ['pct', 'Watched', resLast('pct'), pct], ['likes', 'Likes', resLast('likes'), num], ['comments', 'Comments', resLast('comments'), num], ['shares', 'Shares', resLast('shares'), num],
  ['age', 'Age when read', resAge], ['pace', 'Pace', (p) => (resPace(p) || {}).ratio], ['avg_watch_seconds', 'Average watch', resLast('avg_watch_seconds'), resSecs], ['follows', 'Follows', resLast('follows'), num], ['like_rate', 'Likes per 1,000 views', resRate('like_rate')], ['share_rate', 'Shares per 1,000 views', resRate('share_rate')]];
const RES_COLS = { main: ['views', 'pct', 'likes', 'comments', 'shares'], watch: ['age', 'views', 'pace', 'avg_watch_seconds', 'pct'], rates: ['views', 'follows', 'like_rate', 'share_rate'] };
const resUrl = (p) => S.d.schedule.some((r) => r.video_id === p.vid && r.platform === p.platform && r.url);
// all columns and all posts of this choice, also the ones the table hides; plain numbers, so a spreadsheet can add them up
function resSave(posts) {
  const cols = COLS.slice(3), n = (v) => (v == null ? '' : +v.toFixed(2)), rate = (k) => ['like_rate', 'share_rate'].includes(k);
  saveTable('every-post', { cols: ['Video', 'Id', 'Brand', 'Platform', 'Posted', ...cols.map(([k, t]) => (k === 'age' ? 'Age when read, hours' : t)), 'Views read'], rows: posts.map((p) => { const l = last(p, 'views'); return [N.title(p), p.vid, p.brand, PNAME[p.platform], `${dayName(p.t)} ${clock(p.t)}`, ...cols.map(([k, , f]) => { const v = f(p); return n(v != null && rate(k) ? v * 1000 : v); }), l ? `${dayName(l.t)} ${clock(l.t)}` : '']; }) });
}
function postTable(posts) {
  const cols = ['title', 'platform', 't', ...RES_COLS[res.cols].filter((k) => k !== 'pace' || posts.some(resPace))].map((k) => COLS.find((c) => c[0] === k)), by = cols.find((c) => c[0] === res.sort) || COLS.find((c) => c[0] === 'views'), key = by[2]; // pace only exists for posts under 3 days old
  const sorted = [...posts].sort((a, b) => { const x = key(a), y = key(b); if (x == null || y == null) return (x == null) - (y == null); return (x < y ? -1 : x > y ? 1 : 0) * (res.down ? -1 : 1); }), list = res.all ? sorted : sorted.slice(0, 25), goal = res.cols === 'main';
  const none = (t) => h('span.mute', { title: t || 'No figure is stored' }, 'unknown');
  const cell = (p, [k, , , f]) => { if (f) { const l = last(p, k); return h('td', null, l ? [f(l.v), h('small', { title: when(l.t) }, 'read ' + shortDay(l.t))] : none()); }
    if (k === 'age') { const a = resAge(p); return h('td', null, a == null ? none() : a < 72 ? plural(Math.round(a), 'hour') : plural(Math.round(a / 24), 'day')); }
    if (k === 'pace') { const x = resPace(p); return h('td', null, x ? x.ratio.toFixed(2) + '×' : '–'); }
    const v = N.value(p, p.latest, k); return h('td', null, v == null ? none('The platform gave no figure, or the post has no views') : resOne(v * 1000)); };
  return h('div.card', null, h('div.chead', null, h('h3', null, 'Every post'), h('span.count', null, `${plural(posts.length, 'post')}. Under each figure: the day it was read.`), h('div.ctrls', null, pills('cols', [['main', 'Main'], ['watch', 'Watching'], ['rates', 'Rates']], res.cols, (k) => { res.cols = k; if (!['title', 'platform', 't', ...RES_COLS[k]].includes(res.sort)) { res.sort = 'views'; res.down = true; } draw(); }, 'Columns'), posts.length ? h('button.link', { onclick: () => resSave(sorted) }, 'Export...') : null)), posts.length ? h('div.sheetbox', null, h('table.sheet', null,
    h('thead', null, h('tr', null, cols.map(([k, t]) => h('th' + (k === 'platform' ? '.left' : ''), { 'aria-sort': by[0] === k ? (res.down ? 'descending' : 'ascending') : null }, h('button', { onclick: () => { res.down = res.sort === k ? !res.down : !['title', 'platform'].includes(k); res.sort = k; draw(); } }, t, by[0] === k ? icon(res.down ? 'below' : 'up') : null))), goal ? h('th', null, '250,000') : null)),
    h('tbody', null, list.map((p) => { const l = last(p, 'views');
      return h('tr', { 'data-vid': p.vid }, h('td', null, h('button.link', { onclick: () => sheet(p.vid) }, N.title(p)), h('small', null, p.brand, resUrl(p) ? [' · ', h('button.link.inrow', { title: 'Opens the post in your browser', 'aria-label': `Open ${N.title(p)} on ${PNAME[p.platform]} in the browser`, onclick: () => openPost(p.vid, p.platform) }, 'Open')] : null)), h('td.left', null, PNAME[p.platform]), h('td', null, shortDay(p.t), h('small', null, clock(p.t))), cols.slice(3).map((c) => cell(p, c)), goal ? h('td', null, !l ? h('span.mute', null, 'unknown') : l.v >= N.GOAL_VIEWS ? h('span.badge', { k: 'ok' }, 'Reached') : h('span.mute', null, 'Not reached')) : null); })))) : resEmpty('Nothing matches.'),
    list.length < posts.length ? h('div.all', null, h('button.btn', { onclick: () => { res.all = true; draw(); } }, `Show all ${posts.length}`)) : null);
}
