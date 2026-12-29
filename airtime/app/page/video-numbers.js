// The numbers of one video, for the sheet below its Posts. video.js already shows captions, checks, history, posts and small curves.
const vnKEYS = ['views', 'watch', 'pct', 'like_rate', 'share_rate', 'comment_rate', 'follow_rate'];
const vnVal = (k, x) => (x == null ? '–' : k === 'views' ? num(x) : k === 'watch' ? x.toFixed(1) + ' s' : k === 'pct' ? pct(x) : (x * 100).toFixed(x < 0.01 ? 2 : 1) + '%');
const vnIndex = () => Object.fromEntries(vnKEYS.map((k) => [k, N.indexPosts(S.M.posts, k)]));
const vnPeers = (p) => S.M.posts.filter((q) => q.brand === p.brand && q.platform === p.platform && q.vid !== p.vid);

// the post's numbers as one column per platform, so it stays narrow
function vnTable(posts, I) {
  const col = posts.map((p) => {
    const l = last(p, 'views'), r = p.r48 || p.latest, x = I.views.get(p), pace = !x && !p.r48 ? N.paceVsPeers(p, S.M.posts) : null;
    const peers = vnPeers(p).filter((q) => q.r48 && q.r48.m.views != null), beat = p.r48 && peers.length >= 3 ? (100 * peers.filter((q) => q.r48.m.views < p.r48.m.views).length) / peers.length : null;
    const rate = (k) => { const y = I[k].get(p), val = y ? y.value : N.value(p, r, k); return val == null ? '–' : [vnVal(k, val), y ? h('small', null, N.fmtMult(y.li) + ' typical') : null]; };
    return [l ? [num(l.v), h('small', null, 'read ' + shortDay(l.t))] : '–',
      p.r48 ? num(p.r48.m.views) : h('span.mute', null, 'no reading at 2 days'),
      x ? [N.fmtMult(x.li), h('small', null, 'typical ' + num(x.base) + (tinyUsual(x.base) ? ', means little' : ''))] : pace ? [pace.ratio.toFixed(2) + '× so far', h('small', null, `${num(pace.typical)} is typical at ${Math.round(pace.age)} h${tinyUsual(pace.typical) ? ', means little' : ''}`), pace.projected48 == null ? null : h('small', null, `about ${num(pace.projected48)} at 48 h at this pace`)] : h('small', null, 'too few others'),
      beat == null ? h('small', null, 'too few others') : pct(beat), rate('pct'), rate('like_rate'), rate('share_rate'), rate('follow_rate')];
  });
  const names = ['Views now', 'Views after 2 days', 'Against a usual post', 'Beat this share of the brand’s posts there', 'Watched', 'Likes per view', 'Shares per view', 'Follows per view'];
  return h('section.card.fig', null, h('div.chead', null, h('h3', null, 'Platform by platform'), h('span.count', null, 'Each figure as last read')),
    h('div.sheetbox', null, h('table.sheet', null, h('thead', null, h('tr', null, h('th', null, ''), posts.map((p) => h('th', null, PNAME[p.platform])))),
      h('tbody', null, names.map((n, i) => h('tr', null, h('td', null, n), col.map((c) => h('td', null, c[i]))))))));
}

function vnStands(v, posts) {
  const now = (p) => (last(p, 'views') || {}).v, have = posts.filter((p) => now(p) != null);
  if (!have.length) return figure('Where it stands', { id: 'vn-stand' }, h('p.empty', null, 'No views have been read for this video yet.'));
  const tot = have.reduce((a, p) => a + now(p), 0), by = {};
  for (const p of S.M.posts) if (now(p) != null) by[p.vid] = (by[p.vid] || 0) + now(p);
  const ranked = Object.entries(by).sort((a, b) => b[1] - a[1]), at = ranked.findIndex(([id]) => id === v.id) + 1, typ = N.median(Object.values(by)), goal = N.GOAL_VIEWS;
  const mo = N.momentum(posts, S.M.now), up = mo.find((m) => m.perHour >= 1);
  const rows = posts.map((p) => {
    const n = now(p), peers = S.M.posts.filter((q) => q.brand === p.brand && q.platform === p.platform && now(q) != null), m = mo.find((x) => x.p === p), l = last(p, 'views');
    return [PNAME[p.platform], n == null ? '–' : num(n), n == null ? '–' : n === 0 ? 'still at 0 plays' : `${peers.filter((q) => now(q) > n).length + 1} of ${peers.length}`,
      m ? num(m.perHour) : 'not read recently', l ? shortDay(l.t) : '–'];
  });
  const place = at === 1 ? 'It is the best video so far.' : at <= Math.ceil(ranked.length / 4) ? 'It is in the top quarter of all videos.' : at > ranked.length / 2 ? 'It is in the lower half of all videos.' : 'It is in the middle of all videos.';
  const share = (100 * tot) / goal;
  return figure('Where it stands', { id: 'vn-stand', sub: `Read up to ${shortDay(Math.max(...have.map((p) => last(p, 'views').t)))}`,
    info: 'Views at the last reading, all platforms together, against your 250,000 bar. The place counts every video that has a figure. The mark on the bar is the middle video.',
    table: { cols: ['Platform', 'Views', 'Place among the brand’s posts', 'Views an hour lately', 'Read'], rows },
    means: (tot >= goal ? 'It passed 250,000.' : tot ? `It needs ${num(goal - tot)} more views to reach 250,000.` : 'It has no views yet.') + ' ' + place + (up ? ` At the last reading it was still gaining on ${PNAME[up.p.platform]}.` : '') },
    h('p', { style: 'margin:0' }, h('b', null, num(tot) + ' views'), ` · ${share.toFixed(share < 10 ? 1 : 0)}% of 250,000 · number ${num(at)} of ${num(ranked.length)} videos`),
    h('div.meter', { role: 'img', 'aria-label': `${num(tot)} of 250,000 views; the middle video has ${num(typ)}`, style: 'position:relative' }, h('i', { style: `--p:${Math.min(100, share)}%` })),
    h('p.note', { style: 'margin-top:0' }, `The middle video has ${num(typ)} views.`));
}

function vnAgainst(posts, I) {
  let young = [];
  const rows = vnKEYS.map((k) => {
    const per = posts.map((p) => [p, I[k].get(p)]).filter(([, x]) => x);
    let lis = per.map(([, x]) => x.li), pace = false;
    // a video too young for a 2-day figure is compared by its speed so far
    if (k === 'views' && !lis.length) { const so = posts.map((p) => [p, N.paceVsPeers(p, S.M.posts)]).filter(([, x]) => x && x.ratio > 0); lis = so.map(([, x]) => Math.log(x.ratio)); pace = lis.length > 0; young = so.filter(([, x]) => tinyUsual(x.typical)).map(([p]) => PNAME[p.platform]); }
    const li = lis.length ? N.mean(lis) : null;
    return { k, li, pace, per, name: N.METRICS[k].name + (pace ? ' (so far)' : '') };
  });
  const known = rows.filter((r) => r.li != null), lift = (li) => (Math.exp(li) - 1) * 100;
  const views = rows[0];
  // next to a usual post with next to no views, any number looks huge
  const thin = young.length ? young : posts.filter((p) => tinyUsual((I.views.get(p) || {}).base)).map((p) => PNAME[p.platform]);
  return figure('Against a usual post', { id: 'vn-typical', sub: views.li == null ? 'Views need a reading at 2 days' : thin.length ? null : `${N.fmtMult(views.li)} the usual views${views.pace ? ' so far' : ''}`,
    info: 'Each bar says how far this video was above or below a usual post of the same brand and platform, two days after posting. Platforms are averaged. A missing line means there was no reading at 2 days or too few other posts.',
    table: { cols: ['Measure', ...posts.flatMap((p) => [PNAME[p.platform], PNAME[p.platform] + ' usual']), 'Difference'],
      rows: rows.map((r) => [N.METRICS[r.k].name, ...posts.flatMap((p) => { const x = I[r.k].get(p); return x ? [vnVal(r.k, x.value), vnVal(r.k, x.base)] : ['–', '–']; }), r.li == null ? '–' : N.fmtLift(r.li)]) },
    means: views.li == null ? null : thin.length ? `This comparison means little: a usual post on ${thin.join(' and ')} had under ${TINY} views then, so any figure looks huge.` : views.li >= Math.log(1.25) ? 'It drew clearly more views than usual.' : views.li <= Math.log(0.8) ? 'It drew clearly fewer views than usual.' : 'It drew about the usual number of views.' },
    known.length ? bars('Difference from a usual post, in percent', known.map((r) => ({ name: r.name, v: lift(r.li), k: null,
      tip: [N.fmtLift(r.li), ...r.per.map(([p, x]) => `${PNAME[p.platform]}: ${vnVal(r.k, x.value)} against ${vnVal(r.k, x.base)}`)] })), { middle: 'usual', top: Math.min(300, Math.max(25, ...known.map((r) => Math.abs(lift(r.li))))), fmt: (n) => (n >= 0 ? '+' : '−') + num(Math.abs(n)) + '%' })
      : h('p.empty', null, 'Nothing to compare yet: it needs a reading 2 days after posting and at least 3 other posts.'));
}

function vnGrowth(posts) {
  const sets = posts.map((p) => ({ p, band: N.velocity(vnPeers(p)).band, pts: N.curveOf(p) }));
  const ok = sets.filter((s) => s.pts.length && s.band.filter((b) => b.p50 != null).length > 1);
  const note = 'Views by time since posting. The solid line is this video. The shaded area is the middle half of the other posts of the same brand on that platform, with the typical one as a faint line. It shows the first 7 days.';
  if (!ok.length) return figure('How it grew', { id: 'vn-growth', info: note }, h('p.empty', null, 'Too little has been read to draw this: it needs readings of this video and at least 3 other posts.'));
  const rows = N.AGES.map((a, i) => [a < 48 ? a + ' hours' : a / 24 + ' days', ...ok.flatMap((s) => [num(N.interpAt(s.pts, a)), num(s.band[i].p50)])]);
  const said = ok.map((s) => { const at = [...N.AGES].reverse().find((a) => N.interpAt(s.pts, a) != null && s.band[N.AGES.indexOf(a)].p50 != null); if (at == null) return null;
    const mine = N.interpAt(s.pts, at), band = s.band[N.AGES.indexOf(at)];
    return `${PNAME[s.p.platform]}: ${mine > band.p75 ? 'above the middle half' : mine < band.p25 ? 'below the middle half' : 'inside the middle half'} at ${at < 48 ? at + ' hours' : at / 24 + ' days'}`; }).filter(Boolean);
  return figure('How it grew', { id: 'vn-growth', info: note, table: { cols: ['Since posting', ...ok.flatMap((s) => [PNAME[s.p.platform], PNAME[s.p.platform] + ' usual'])], rows }, means: said.length ? said.join('. ') + '.' : null },
    legend(ok.map((s) => [s.p.platform, PNAME[s.p.platform]])),
    growth('Views since posting against the usual curve', ok.map((s) => ({ k: s.p.platform, name: PNAME[s.p.platform], band: s.band })), ok.map((s) => ({ k: s.p.platform, name: PNAME[s.p.platform], pts: s.pts }))));
}

function vnWatched(posts) {
  const hk = N.hooks(posts), tr = N.traffic(posts);
  const NAMES = { hook_hold_pct: 'Still there after the opening', completion_pct: 'Watched to the end', avg_watch_seconds: 'Average time watched', pct: 'Share of the video watched' };
  const val = (p, k) => { const x = hk.plats[p][k]; return !x ? '–' : k === 'avg_watch_seconds' ? x.v.toFixed(1) + ' s' : pct(x.v); };
  const plats = posts.map((p) => p.platform), has = plats.filter((p) => N.HOOK_KEYS.some(([k]) => hk.plats[p][k]) || tr[p].sources.length);
  const src = (s) => words(s), hooked = has.map((p) => [p, hk.plats[p].hook_hold_pct]).filter(([, x]) => x);
  const read = posts.filter((p) => has.includes(p.platform)).flatMap((p) => p.rs.filter((r) => r.src === 'studio').map((r) => r.t));
  const missing = plats.filter((p) => !has.includes(p));
  return figure('How viewers watched it', { id: 'vn-watch', sub: read.length ? `Read up to ${shortDay(Math.max(...read))}` : null,
    info: 'From the creator pages of each platform: how many stayed past the opening, how many finished, and where the views came from. Platforms don’t all show all of it.',
    table: has.length ? { cols: ['Measure', ...has.map((p) => PNAME[p])], rows: [...N.HOOK_KEYS.map(([k]) => [NAMES[k], ...has.map((p) => val(p, k))]),
      ...[0, 1, 2].map((i) => [['Top source of views', 'Second source', 'Third source'][i], ...has.map((p) => { const s = tr[p].sources[i]; return s ? `${src(s.name)} ${pct(s.share)}` : '–'; })])] } : null,
    means: !has.length ? null : hooked.length ? hooked.map(([p, x]) => `${pct(x.v)} stayed past the opening on ${PNAME[p]}`).join(', ') + '. ' + (hooked.some(([, x]) => x.v < 70) ? 'Most of the loss is in the first seconds, so the opening is what to change next time.' : 'The opening held, so what follows decides how many finish.') : 'Watch time is read, but not the opening seconds yet.' },
    has.length ? [h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:16px' }, has.map((p) => h('div', null, h('b', null, PNAME[p]),
      h('dl.facts', null, N.HOOK_KEYS.map(([k]) => [h('dt', null, NAMES[k]), h('dd', null, val(p, k))])),
      tr[p].sources.length ? h('p.note', null, 'Views came from: ' + tr[p].sources.slice(0, 3).map((s) => `${src(s.name)} ${pct(s.share)}`).join(', ')) : null))),
      missing.length ? h('p.note', null, missing.map((p) => PNAME[p]).join(' and ') + ': how people watched has not been read.') : null]
      : h('p.empty', null, 'How people watched has not been read for this video.'));
}

function vnGate(v) {
  const eng = v.engagement || [];
  if (!eng.length) return figure('Quality gate', { id: 'vn-gate' }, h('p.empty', null, 'No quality scores are stored for this video.'));
  const cal = N.gateCalibration(N.indexVideos(S.M.posts, 'views')), SAY = { predicts: 'this score has gone with more views', backwards: 'higher scores have done worse', none: 'no link to views so far' };
  const rows = eng.map((e) => {
    const c = cal.find((r) => r.item === e.item), same = c && typeof e.score === 'number' ? c.points.filter((q) => q.x === e.score && q.id !== v.id).map((q) => q.y) : [];
    const typ = same.length >= 3 ? N.median(same) : null;
    return { name: N.label(e.item), score: typeof e.score === 'number' ? e.score : null, why: e.why, said: (typ != null ? `videos scored ${e.score} got ${N.fmtMult(typ)} usual views (${same.length})` : 'too few videos with this score yet') + (c && SAY[c.verdict] ? '; ' + SAY[c.verdict] : '') };
  });
  const low = rows.filter((r) => r.score != null && r.score < 3), known = rows.filter((r) => r.score != null).map((r) => r.score);
  return figure('Quality gate', { id: 'vn-gate', sub: `Scores from 1 to 5${v.engagement_stage ? ', given at the ' + v.engagement_stage + ' stage' : ''}`,
    info: 'Claude scores each video before it is finished. Under each score: how other videos with the same score did. A few videos can’t prove a link.',
    table: { cols: ['Item', 'Score', 'Videos with the same score'], rows: rows.map((r) => [r.name, r.score, r.said]) },
    means: low.length ? `Scored low: ${low.map((r) => r.name.toLowerCase()).join(', ')}.` : 'No item was scored below 3.' },
    h('div', null, rows.map((r) => h('div', { style: 'margin:0 0 8px' }, h('b', null, `${r.name}: ${r.score == null ? 'not scored' : r.score + ' of 5'}`), h('div.meter', { 'aria-hidden': 'true', style: 'margin:4px 0' }, h('i', { style: `--p:${(r.score || 0) * 20}%` })), h('small.mute', null, r.said)))),
    h('p.note', null, `To pass, every score has to be at least 3, the hook and the payoff at least 4, and the average at least 3.75.${known.length ? ` The average here is ${N.mean(known).toFixed(2)}.` : ''}`),
    v.test_exempt ? h('p.note', null, 'This one is let off part of that for a test' + (typeof v.test_exempt === 'string' ? ': ' + v.test_exempt : '.')) : null,
    rows.some((r) => r.why) ? more('Why each score', rows.map((r) => h('p.copyable', null, h('b', null, r.name + ': '), r.why || 'no reason stored'))) : null);
}

// design tags, when the reader passes them on, plus the world and what the video was testing
function vnTags(v) {
  const tags = [...Object.entries(v.features || {}).filter(([, x]) => x != null && typeof x !== 'object').map(([k, x]) => [N.label(k), N.label(String(x))]),
    v.world ? ['World', words(v.world)] : null, v.test_variable ? ['Testing', words(v.test_variable)] : null].filter(Boolean);
  if (!tags.length) return null;
  return h('section.card', null, h('div.chead', null, h('h3', null, 'Tags'), h('div.ctrls', null, h('button.link', { onclick: () => { sheetClose(); go('results'); } }, 'Results'))),
    h('div.ladder', null, tags.map(([k, x]) => h('span.copyable', null, `${k}: ${x}`))));
}

function videoNumbers(v) {
  if (!v) return [];
  const posts = PLATS.map((q) => S.M.posts.find((p) => p.vid === v.id && p.platform === q)).filter(Boolean);
  const head = h('h4', null, 'Numbers');
  if (!posts.length) return [head, h('p.empty', null, 'Not posted yet, so there are no view figures.'), vnGate(v), vnTags(v)].filter(Boolean);
  const I = vnIndex();
  return [head, vnStands(v, posts), vnTable(posts, I), vnAgainst(posts, I), vnGrowth(posts), vnWatched(posts), vnGate(v), vnTags(v)].filter(Boolean);
}
