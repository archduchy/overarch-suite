const tdOpenDraft = toDraft;
const tdGo = (tab, text) => h('button.link', { onclick: () => go(tab) }, text);
const tdCard = (title, sub, right, ...body) => h('section.card', null, h('div.chead', null, h('h3', null, title), sub ? h('span.count', null, sub) : null, right ? h('div.ctrls', null, right) : null), ...body);
const tdRow = (id, title, small, end, act, vid = id) => h(act ? 'button.row' : 'div.row', { 'data-vid': vid, onclick: act }, id ? pic(id) : null,
  h('span.g', null, h('span.t', null, title), h('small', null, small)), end ? h('span', { style: 'text-align:right;flex:none' }, end) : null);

// "the last 7 days" counts back from the newest post figure, not the newest follower count: otherwise an unread week reads as 0 views
const tdRead = (posts) => { const t = posts.flatMap((p) => p.rs.filter((r) => r.m.views != null).map((r) => r.t)); return t.length ? Math.max(...t) : null; };

function tdPause() {
  const H = S.d.hold;
  const note = String((H && H.note) || ''), said = /"([^"]+)"/.exec(note), day = /\d{4}-\d\d-\d\d/.exec(note);
  return said ? h('div.notice', { k: 'warn' }, h('b', null, `What you said${day ? ' on ' + dayName(day[0] + 'T12:00') : ''}: `), `“${said[1]}”. It stays that way until you say resume.`) : null;
}

// how many followers each account gained since its reading of about a week before (earlier, results.js); an account without one is left out
function tdGain(M, acc) {
  const got = acc.map((a) => { const l = M.accounts.filter((x) => x.brand === a.b && x.platform === a.p && x.followers != null), z = l[l.length - 1], w = z && earlier(l, z); return w ? { n: z.followers - w.x.followers, days: w.days } : null; }).filter(Boolean);
  if (!got.length) return 'No reading from a week before to compare with';
  const n = got.reduce((a, x) => a + x.n, 0), d = got.map((x) => x.days), a = Math.min(...d), b = Math.max(...d);
  return `${n < 0 ? '\u2212' : '+'}${num(Math.abs(n))} since the reading ${a === b ? plural(a, 'day') : `${num(a)} to ${num(b)} days`} earlier` + (got.length < acc.length ? `, on ${num(got.length)} of ${num(acc.length)} accounts` : '');
}
// seven small bars, one per day
const tdSpark = (days, v) => { const top = Math.max(1, ...v); return plot(30, `New views a day: ${v.map((n, i) => `${shortDay(days[i])} ${num(n)}`).join(', ')}`, (W, H) => { const w = Math.min(26, W / v.length); return v.map((n, i) => { const hh = Math.max(2, (n / top) * (H - 2)); return [mark('rect', { class: 'hit', x: i * w, y: 0, width: w, height: H }, [shortDay(days[i]), num(n) + ' new views']), svg('rect', { x: i * w + 2, y: H - hh, width: Math.max(2, w - 4), height: hh, rx: 2, class: 'nohit', ...st('fill:var(--blue)' + (n ? '' : ';fill-opacity:.35')) })]; }); }); };

function tdFigures(M, posts) {
  const kpi = (l, v, s, more) => h('section.card.kpi', null, h('span', null, l), h('div.kpinum', null, h('b', null, v), more), h('span', null, s));
  const wait = waiting().filter((v) => inBrand(v.brand)).length;
  let gained = ['–', 'No figures are stored'], small = null;
  const read = tdRead(posts);
  if (read) {
    const days = N.fullDays(read, 14), by = N.dailyViews(posts, days), tot = days.map((_, i) => PLATS.reduce((a, p) => a + by[p][i], 0));
    const sum = (a) => a.reduce((x, y) => x + y, 0), now = sum(tot.slice(7)), before = sum(tot.slice(0, 7));
    gained = [num(now), `${shortDay(days[7])} to ${shortDay(days[13])}, about ${num(now / 7)} a day` + (before > 0 ? `; ${num(before)} the 7 days before` : '')];
    small = tdSpark(days.slice(7), tot.slice(7));
  }
  const acc = [];
  for (const b of N.BRANDS.filter(inBrand)) for (const p of PLATS) acc.push({ b, p, n: N.followersAt(M.accounts, b, p, M.now + 1) });
  const got = acc.filter((a) => a.n != null), readAt = M.accounts.filter((a) => inBrand(a.brand) && a.followers != null).map((a) => a.t);
  const week = Date.now() - 7 * DAYMS, out = posts.filter((p) => p.t >= week).length;
  const later = S.d.schedule.filter((r) => inBrand(r.brand) && r.state !== 'posted' && date(r.at) > new Date()).length;
  return h('div.kpis', null,
    kpi('Waiting for your OK', num(wait), wait ? (wait === 1 ? 'Video' : 'Videos') + ' to decide in Drafts' : 'Nothing to approve'),
    kpi('New views, last 7 full days read', gained[0], gained[1], small),
    kpi('Followers together', got.length ? num(got.reduce((a, x) => a + x.n, 0)) : '–', got.length ? [`${tdGain(M, acc)}. `, `${got.length} of ${acc.length} accounts read, newest ${shortDay(Math.max(...readAt))}`] : 'No account has been read'),
    kpi('Posts out in the last 7 days', num(out), later ? `${plural(later, 'post')} still planned` : 'Nothing is planned ahead'));
}

function tdNeeds() {
  const vids = S.d.videos.filter((v) => inBrand(v.brand)), wait = vids.filter((v) => ['ready', 'rereview'].includes(v.status));
  const music = vids.filter((v) => v.music && ['ready', 'rereview'].includes(v.music.status));
  const stuck = S.d.schedule.filter((r) => inBrand(r.brand) && ['phone', 'problem'].includes(r.state));
  const replies = ((S.d.replies && S.d.replies.queue) || []).filter((q) => inBrand(q.brand) && repIn(q, 'todo') && q.status !== 'held').length, rows = []; // a held one waits for a look, not for a yes
  for (const v of wait) rows.push(tdRow(v.id, v.title, `${v.brand} · ${(STATUS[v.status] || [''])[0]}` + (free(v).length ? `. It can go out on ${free(v).join(' and ')} without your OK once work resumes` : ''), 'Open', () => tdOpenDraft(v.id)));
  for (const v of music) rows.push(tdRow(v.id, v.title, `${v.brand} · the version with music waits for your OK in the content dashboard`, 'Open', () => sheet(v.id)));
  for (const r of stuck) rows.push(tdRow(r.video_id, titleOf(r.video_id), `${PNAME[r.platform] || r.platform} · ${r.state === 'phone' ? 'needs the phone' : 'problem'}, ${when(r.at)}` + (r.why ? `. ${r.why}` : ''), 'Calendar', () => go('calendar')));
  if (replies) rows.push(tdRow(null, plural(replies, 'comment reply', 'comment replies') + ' waiting', 'Listed under Going on', 'Open', () => go('goingon')));
  return tdCard('Needs you', wait.length ? null : 'No video is waiting to be decided', tdGo('drafts', 'All drafts'),
    rows.length ? h('div.rows', null, rows) : h('p.empty', null, 'Nothing is waiting for you.'));
}

// the time left until a planned post, counted down once a second. In the plan only: nothing is started when it ends
const tdLeft = (t) => { const s = Math.floor((t - Date.now()) / 1000), two = (n) => String(n).padStart(2, '0'); if (s <= 0) return 'now'; const d = Math.floor(s / 86400); return (d ? plural(d, 'day') + ' ' : '') + `${Math.floor(s / 3600) % 24}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; };
setInterval(() => { for (const n of document.querySelectorAll('[data-cd]')) { const x = tdLeft(+n.dataset.cd); if (n.textContent !== x) n.textContent = x; } }, 1000);
function tdUp(plan, paused) { // the next post with its cover, and small covers of the two videos after it
  const r = plan[0], t = +date(r.at), then = [...new Set(plan.map((x) => x.video_id))].filter((id) => id !== r.video_id).slice(0, 2);
  return h('div.upnext', null, h('button.row', { 'data-vid': r.video_id, onclick: () => sheet(r.video_id) }, pic(r.video_id), h('span.g', null, h('span.t', null, titleOf(r.video_id)), h('small', null, `${r.brand} · ${PNAME[r.platform] || r.platform}${r.version === 'music' ? ', with music' : ''} · ${when(r.at)}`),
    h('b', { 'data-cd': t }, tdLeft(t)), h('small', null, r.state !== 'scheduled' ? 'until its planned time. It doesn\u2019t go out by itself' : paused ? 'until it goes out. The platform has it already, so the pause doesn\u2019t stop it' : 'until it goes out'))),
    then.length ? h('div.then', null, h('small.mute', null, 'Then'), then.map((id) => h('button.thenpic', { 'aria-label': titleOf(id), title: titleOf(id), 'data-vid': id, onclick: () => sheet(id) }, pic(id)))) : null);
}
// today's posts on a line of 24 hours, one height per platform: a full dot is out, a ring is still to come
function tdDay() {
  const from = dayOf(new Date()), to = addDays(from, 1), rows = S.d.schedule.filter((r) => inBrand(r.brand) && date(r.at) && date(r.at) >= from && date(r.at) < to).sort((a, b) => date(a.at) - date(b.at));
  if (!rows.length) return null;
  const out = rows.filter((r) => r.state === 'posted').length, state = (r) => (r.state === 'posted' ? 'posted' : (POST[r.state] || [words(r.state)])[0]), used = PLATS.filter((p) => rows.some((r) => r.platform === p));
  return figure('Today\u2019s posts', { id: 'td-day', sub: `${num(out)} of ${plural(rows.length, 'post')} out today`, table: { cols: ['Time', 'Video', 'Platform', 'State'], rows: rows.map((r) => [clock(r.at), titleOf(r.video_id), PNAME[r.platform] || r.platform, state(r)]) },
    info: 'The line runs from midnight to midnight. A full dot is a post that is out, a ring is one that is not. The upright line is the time now. Press a dot or a row to open the video.' },
  legend(used.map((p) => [p, PNAME[p]])), plot(40 + used.length * 14, `${num(out)} of ${plural(rows.length, 'post')} out today`, (W, H) => {
    const L = 26, B = 24, x = (t) => L + ((t - from) / (to - from)) * (W - 2 * L), now = x(Date.now());
    return [svg('line', { x1: L, x2: W - L, y1: H - B, y2: H - B, class: 'base' }), [0, 6, 12, 18, 24].map((n) => label(x(new Date(from).setHours(n)), H - 6, n === 12 ? 'Noon' : resHour(n))), svg('line', { x1: now, x2: now, y1: 2, y2: H - B, class: 'now' }),
      rows.map((r) => mark('circle', { cx: x(+date(r.at)), cy: 10 + used.indexOf(r.platform) * 14, r: 5, class: 'dot', ...st(r.state === 'posted' ? 'fill:' + toneOf(r.platform) : `fill:var(--card);stroke:${toneOf(r.platform)}`) }, [titleOf(r.video_id), `${PNAME[r.platform] || r.platform}, ${clock(r.at)}, ${state(r)}`], r.video_id))];
  }), h('div.rows.dayrows', null, byVideo(rows).map((e) => dayRow(e, 'out'))));
}

function tdNext() {
  const now = new Date(), paused = S.d.mode && S.d.mode.paused;
  const plan = S.d.schedule.filter((r) => inBrand(r.brand) && r.state !== 'posted' && date(r.at) > now).sort((a, b) => date(a.at) - date(b.at));
  const past = S.d.schedule.filter((r) => inBrand(r.brand) && r.state === 'posted' && date(r.at)).sort((a, b) => date(b.at) - date(a.at))[0];
  const lead = !S.d.mode ? 'Whether posting is paused could not be read.' : paused ? (plan.length ? 'The work is paused, so nothing new is planned.' : 'Nothing goes out, because the work is paused.') : plan.length ? null : 'Nothing is planned.';
  const set = plan.filter((r) => r.state === 'scheduled').length, hand = plan.length - set;
  const still = [set ? `${plural(set, 'post')} ${set === 1 ? 'is' : 'are'} with the platforms already and still ${set === 1 ? 'goes' : 'go'} out. ` : '', hand ? `${plural(hand, 'post')} ${hand === 1 ? 'needs' : 'need'} you and ${hand === 1 ? 'doesn\u2019t' : 'don\u2019t'} go out by ${hand === 1 ? 'itself' : 'themselves'}.` : ''].join('');
  return tdCard('Goes out next', null, tdGo('calendar', 'Calendar'),
    lead ? h('p', { style: 'margin:0' }, lead) : null,
    plan.length ? [paused ? h('p.note', null, still) : null, tdUp(plan, paused),
      h('div.rows', null, plan.slice(1, 8).map((r) => tdRow(r.video_id, titleOf(r.video_id), `${r.brand} · ${PNAME[r.platform] || r.platform}${r.version === 'music' ? ', with music' : ''} · ${when(r.at)}`, null, () => sheet(r.video_id)))),
      plan.length > 8 ? h('p.note', null, `${num(plan.length - 8)} more in the Calendar.`) : null] : null,
    past ? h('p.note', null, `The last post went out ${when(past.at)}: ${titleOf(past.video_id)}.`) : null);
}

function tdLatest(M, posts) {
  const vids = new Map();
  for (const p of posts) (vids.get(p.vid) || vids.set(p.vid, []).get(p.vid)).push(p);
  const all = [...vids].map(([id, ps]) => { const l = ps.map((p) => last(p, 'views')).filter(Boolean); return { id, ps, t: Math.min(...ps.map((p) => p.t)), v: l.length ? l.reduce((a, x) => a + x.v, 0) : null, n: l.length, at: l.length ? Math.max(...l.map((x) => x.t)) : null }; }).sort((a, b) => a.t - b.t);
  if (!all.length) return [tdCard('Latest results', null, tdGo('results', 'Results'), h('p.empty', null, failed('results') ? lookUp('The posts could not be read.') : 'No posts yet for this choice.'))];
  const read = all.filter((x) => x.v != null), newest = read.length ? Math.max(...read.map((x) => x.at)) : null, g = N.goal(posts);
  const latest = tdCard('Latest results', newest ? `Newest figure read ${when(newest)}` : 'No figures stored', tdGo('results', 'Results'),
    h('div.rows', null, all.slice(-5).reverse().map((x) => tdRow(x.id, titleOf(x.id), `Posted ${shortDay(x.t)} · ${x.ps.map((p) => PNAME[p.platform]).join(', ')}`, x.v == null ? h('small', null, 'no figures') : [h('b', null, num(x.v)), ' views', h('small', null, 'read ' + shortDay(x.at))], () => sheet(x.id)))),
    g.best ? h('p.note', null, `Best post so far: ${N.title(g.best.p)} on ${PNAME[g.best.p.platform]}, ${num(g.best.v)} views.`) : null);

  // most views gained in the last 7 full days before the newest figure
  // counted over 14 days and then cut, as in the figure above: a lowered count is measured from the highest one before it, and a shorter window forgets that one
  const days = N.fullDays(tdRead(posts) || M.now, 14), span = `${shortDay(days[7])} to ${shortDay(days[13])}`, sum = (a) => a.slice(7).reduce((s, n) => s + n, 0);
  const top = all.map((x) => { const by = N.dailyViews(x.ps, days); return { id: x.id, v: PLATS.reduce((a, p) => a + sum(by[p]), 0), parts: PLATS.map((p) => [p, sum(by[p]), PNAME[p]]) }; })
    .filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 5);
  const week = figure('Gained the most views', { id: 'td-week', sub: span, info: 'The new views each video picked up in the 7 full days before the newest post figure. A platform sometimes lowers a count later: that is not taken off here. Colours show the platform. Press a row to open the video.',
    table: { cols: ['Video', ...PLATS.map((p) => PNAME[p]), 'Together'], rows: top.map((x) => [titleOf(x.id), ...x.parts.map((p) => num(p[1])), num(x.v)]) },
    means: top.length ? `${titleOf(top[0].id)} gained the most, ${num(top[0].v)} views.` : null },
    top.length ? [legend(PLATS.map((p) => [p, PNAME[p]])), bars('Views gained by video', top.map((x) => ({ name: titleOf(x.id), parts: x.parts, vid: x.id, tip: [num(x.v) + ' new views'] })))] : h('p.empty', null, 'No video gained views in those days, or nothing was read then.'));

  const every = figure('Every video so far', { id: 'td-every', sub: `${num(read.length)} of ${num(all.length)} videos counted`,
    info: 'One bar per video, oldest on the left. Its height is the views it had at the last reading, all platforms together.',
    table: { cols: ['Video', 'Posted', 'Views', 'Read'], rows: all.map((x) => [titleOf(x.id), shortDay(x.t), x.v == null ? 'not measured yet' : num(x.v), x.at ? shortDay(x.at) : '–']) },
    means: read.length ? `${num(read.reduce((a, x) => a + x.v, 0))} views together.` + (read.length < all.length ? ` ${plural(all.length - read.length, 'video has', 'videos have')} not been measured yet.` : '') : null },
    read.length ? columns('Views per video', all.map((x) => ({ name: shortDay(x.t), tip: titleOf(x.id), more: [x.v == null ? 'Not measured yet' : 'Read ' + shortDay(x.at)] })), [{ k: null, name: '', v: all.map((x) => x.v) }], { height: 180 }) : h('p.empty', null, 'No video has a stored figure.'));
  return [latest, week, every];
}

// its wording for a person: no statistics terms, no job that runs
const tdPlain = (t) => String(t).replace(/: the learner logs it as a breakout|: rules come only from the learner's stricter tests|Spearman -?[\d.]+, /g, '').replace(/\bMedian\b/g, 'The middle post got');

// the findings, without the "live" ones and the sentences about jobs
function tdSays(M) {
  const list = N.insights(M, { brand: S.brand, platform: 'all' }).filter((x) => !x.live).slice(0, 3);
  const open = (x) => () => (String(x.go).startsWith('video/') ? sheet(x.go.slice(6)) : go('results'));
  return tdCard('What the numbers say', tdRead(M.posts) ? `Posts last read ${shortDay(tdRead(M.posts))}. The date buttons elsewhere don’t change these.` : 'No figures stored', tdGo('results', 'Results'),
    list.length ? h('div.rows', null, list.map((x) => tdRow(null, resPlain(x.title), resPlain(tdPlain(x.detail)) + tinyFound(x, 'all'), badgeSure(x.conf), open(x))))
      : h('p.empty', null, 'Too few posts have been measured to say anything yet.'));
}

// an idea whose own note names a day that has gone by (the ranking doesn't read those)
function tdGone(x) {
  const m = !x.by && /(?:\bby |\d\d-\d\d\s*\.\.\s*)(\d\d)-(\d\d)/.exec(x.note || ''), y = +String(x.id).slice(0, 4);
  return !!(m && y && new Date(y, m[1] - 1, +m[2] + 1) < dayOf(new Date()));
}
function tdIdeas() {
  const I = S.d.ideas, list = ((I && I.ideas) || []).filter((x) => (inBrand(x.brand) || !x.brand) && !tdGone(x)).slice(0, 3);
  return tdCard('Top ideas', I && I.brief ? `Trend brief from ${dayName(I.brief + 'T12:00')}` : null, tdGo('ideas', 'All ideas'),
    list.length ? h('div.rows', null, list.map((x) => tdRow(null, x.title, `${x.brand ? x.brand + ' · ' : ''}${String(x.text || '').replace(/`/g, '')}`, h('span.badge', { k: 'info', title: 'Score, 0 to 100' }, num(x.score)), () => go('ideas'))))
      : h('p.empty', null, I ? 'No open idea for this choice.' : 'The ideas could not be read.'));
}

function tdData(M) {
  const H = S.d.health, src = (H && H.sources) || [], silent = ((H && H.silent) || []).filter((s) => { const v = video(s.video_id); return !v || inBrand(v.brand); });
  const newest = PLATS.map((p) => { const t = M.posts.filter((q) => q.platform === p && inBrand(q.brand)).flatMap((q) => q.rs.map((r) => r.t)); return t.length ? `${PNAME[p]} ${shortDay(Math.max(...t))}` : `${PNAME[p]} none`; });
  return tdCard('How fresh the data is', H && H.at ? `Checked ${when(H.at)}` : null, h('button.link', { onclick: showSources }, 'System'),
    h('p', { style: 'margin:0' }, `Newest post figure: ${newest.join(', ')}.`),
    resFresh(),
    src.length ? h('div.rows', { style: 'margin-top:10px' }, src.map((s) => tdRow(null, sourceName(s.name), [s.detail, s.fix ? h('small', null, systemNote(s.fix)) : null], sysBadge(SYS_STATE, s.state))))
      : h('p.empty', null, 'The state of the sources was not checked here.'),
    silent.length ? more(`${plural(silent.length, 'post')} with no plays at all`, h('div.rows', null, silent.map((s) => tdRow(null, titleOf(s.video_id), `${PNAME[s.platform] || s.platform} · 0 plays ${num(s.hours / 24)} days after posting`, null, () => sheet(s.video_id), s.video_id)))) : null);
}

function todayView() {
  const M = S.M, head = title('Today', h('span.count', null, dayName(new Date(), true)), h('div.ctrls', null, brandPills()));
  const posts = M.posts.filter((p) => inBrand(p.brand));
  return [head, tdPause(), h('div.two', null, tdNeeds(), tdNext()), tdDay(), tdFigures(M, posts), tdLatest(M, posts), tdSays(M), h('div.two', null, tdIdeas(), tdData(M))].flat().filter(Boolean);
}
