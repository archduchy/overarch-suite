// Results, Viewers: what people do with the videos. Mostly figures read about two days after posting.
const vie = { pair: 'tiktok|youtube' };
const VIE_PAIRS = [['tiktok|youtube', 'TikTok and YouTube'], ['tiktok|instagram', 'TikTok and Instagram'], ['youtube|instagram', 'YouTube and Instagram']];
const vieTip = (p, ...more) => [N.title(p), `${p.brand}, ${PNAME[p.platform]}, ${shortDay(p.t)}`, ...more];
const viePlats = (posts) => PLATS.filter((p) => posts.some((x) => x.platform === p));

function viewersPart(posts) {
  const early = [vieHooks(posts), vieSources(posts)];
  if (!posts.some((p) => p.r48)) return [h('div.card', null, resEmpty('What viewers do, when to post and how much is watched need at least one post read about two days after it went up. None of these posts has that.')), ...early];
  return [vieDoes(posts), vieWhen(posts), vieWatched(posts), vieLength(posts), vieSpread(posts), vieCross(posts), ...early];
}

// compare() with the brands put together, not funnel(): funnel counts a figure a platform never gave as 0
function vieDoes(posts) {
  const rows = N.compare(posts.map((p) => ({ ...p, brand: N.BRANDS[0] }))), acts = [['likes', 'Likes'], ['shares', 'Shares'], ['comments', 'Comments'], ['follows', 'Follows']];
  const base = (r) => posts.filter((p) => p.platform === r.platform && p.r48 && p.r48.m.views), read = (r, k) => base(r).filter((p) => p.r48.m[k] != null).length, two = (x) => (x == null ? 'not read' : x.toFixed(2));
  const list = acts.flatMap(([k, t]) => rows.filter((r) => r[k] != null).map((r) => ({ name: t, sub: `${PNAME[r.platform]}, ${plural(read(r, k), 'post')}`, k: r.platform, v: r[k], tip: [`${two(r[k])} per 1,000 views`] }))), gone = rows.flatMap((r) => { const m = acts.filter(([k]) => r[k] == null).map(([, t]) => t.toLowerCase()); return m.length ? [`${PNAME[r.platform]}: ${m.join(', ')}`] : []; });
  return figure('What viewers do', { id: 'vie-does', sub: `Per 1,000 views. ${res48(posts)}`, info: 'How many likes, shares, comments and follows come with 1,000 views. Only posts where the platform gave that figure count; the small line says how many. A bar on one or two posts says little.',
    table: { cols: ['Platform', 'Posts', 'Views', 'Watched', ...acts.map((a) => a[1])], rows: rows.map((r) => [PNAME[r.platform], num(base(r).length), num(base(r).reduce((a, p) => a + p.r48.m.views, 0)), pct(r.pct), ...acts.map(([k]) => two(r[k]))]) } },
  list.length ? [legend(rows.map((r) => [r.platform, PNAME[r.platform], r.pct == null ? 'watched: not read' : `${pct(r.pct)} watched`])), bars('Likes, shares, comments and follows per 1,000 views', list, { fmt: resOne })] : resEmpty('No likes, shares, comments or follows were read two days after posting.'),
  gone.length ? h('p.note', null, `Not read two days after posting. ${gone.join('. ')}.`) : null);
}

function vieWhen(posts) {
  const g = N.timeGrid(posts), cols = N.SLOTS.map(resSlot), c1 = (c) => (c ? `${N.fmtMult(c.li)} (${plural(c.n, 'post')})` : '–'), n = g.byDay.reduce((a, c) => a + (c ? c.n : 0), 0);
  return figure('When to post', { id: 'vie-when', sub: `${plural(n, 'post')} that can be compared. ${res48(posts)}`, info: 'Each box is a day and a time of posting, in this PC\u2019s time. 1.2× means the middle post there got 20% more views than is typical for its brand and platform. Faded boxes have fewer than 3 posts: too few to go by.',
    table: { cols: ['Day', ...cols, 'Whole day'], rows: [...N.WEEKDAYS.map((d, i) => [d, ...g.cells[i].map(c1), c1(g.byDay[i])]), ['All days', ...g.bySlot.map(c1), '']] } },
  tinyPosts(posts),
  n ? heat(g.cells, cols, N.WEEKDAYS) : resEmpty('Needs at least 4 posts of one brand on one platform with views two days after posting.'));
}

function vieWatched(posts) {
  const by = {}; for (const p of posts) (by[p.vid] = by[p.vid] || []).push(p);
  const rows = Object.entries(by).map(([id, ps]) => { const s = N.periodStats(ps, -Infinity, Infinity); return { id, p: ps[0], pct: s.pct, views: s.views, on: s.rows.filter((x) => N.value(x.p, x.r, 'pct') != null).map((x) => PNAME[x.p.platform]) }; }).filter((v) => v.pct != null).sort((a, b) => b.pct - a.pct);
  return figure('How much of a video is watched', { id: 'vie-watched', sub: `${plural(rows.length, 'video')} with this figure. Two days after posting, or the last figure`, info: 'The average share of a video that people watch. A video on several platforms gets one figure, where the platform with more views counts more. The 12 best are drawn; click one to open it.',
    table: { cols: ['Video', 'Brand', 'Watched', 'Read on', 'Views, all platforms'], rows: rows.map((v) => [N.title(v.p), v.p.brand, pct(v.pct), v.on.join(', '), num(v.views)]) } },
  rows.length ? bars('Average share watched, best videos', rows.slice(0, 12).map((v) => ({ name: N.title(v.p), sub: `${v.p.brand}, ${shortDay(v.p.t)}`, v: v.pct, vid: v.id, tip: [`${resOne(v.pct)}% watched`, `Read on ${v.on.join(', ')}`] })), { fmt: pct, top: 100 }) : resEmpty('No watch time was read for these posts.'));
}

function vieLength(posts) {
  const { pts, fit } = N.lengthEffect(posts), ten = fit ? fit.slope * 10 : 0;
  return figure('Length and how much is watched', { id: 'vie-length', sub: res48(posts), info: 'Each dot is a post: further right is longer, higher is watched to a larger part. The line shows the general direction. Click a dot to open the video.',
    table: { cols: ['Video', 'Platform', 'Length', 'Watched'], rows: pts.map((q) => [N.title(q.p), PNAME[q.p.platform], resSecs(q.x), pct(q.y)]) },
    means: fit ? `Each extra 10 seconds goes with ${ten >= 0 ? '+' : '−'}${Math.abs(ten).toFixed(1)} points watched (${plural(fit.n, 'post')}; link ${fit.r == null ? 'unknown' : fit.r.toFixed(2).replace('-', '−')}, where 0 is none and 1 or −1 is perfect). A longer video also has more seconds to lose, so this mixes length with story.` : null },
  fit ? [legend(viePlats(pts.map((q) => q.p)).map((p) => [p, PNAME[p]])), dots('Length and share watched', pts.map((q) => ({ x: q.x, y: q.y, k: q.p.platform, vid: q.p.vid, tip: vieTip(q.p, `${resSecs(q.x)} long`, `${resOne(q.y)}% watched`) })), { fmt: (v) => num(v) + ' s', name: 'Length' }, { fmt: pct })] : resEmpty(`Needs at least 3 posts of different lengths with watch time two days after posting. There ${pts.length === 1 ? 'is' : 'are'} ${num(pts.length)}.`));
}

function vieSpread(posts) {
  const all = viePlats(posts).map((k) => ({ k, name: PNAME[k], ps: posts.filter((p) => p.platform === k && p.r48 && p.r48.m.views != null) })), rows = all.map((r) => ({ ...r, pts: r.ps.filter((p) => p.r48.m.views > 0).map((p) => ({ v: p.r48.m.views, vid: p.vid, tip: vieTip(p, `${num(p.r48.m.views)} views after two days`) })) })).filter((r) => r.pts.length);
  const zero = all.map((r) => [r.name, r.ps.filter((p) => p.r48.m.views === 0).length]).filter((x) => x[1]), chart = spread('Views two days after posting, by platform', rows);
  return figure('How spread out the results are', { id: 'vie-spread', sub: res48(posts), info: 'Each dot is a post; further right is more views, and each step to the right multiplies them. The grey box holds the middle half, the upright line is the middle post. Posts with 0 views can\u2019t be drawn here, but they are in the numbers.',
    table: { cols: ['Platform', 'Posts', 'Lowest', 'A quarter is under', 'Middle', 'A quarter is over', 'Highest'], rows: all.map((r) => { const v = r.ps.map((p) => p.r48.m.views); return [r.name, num(v.length), ...[0, 0.25, 0.5, 0.75, 1].map((q) => num(N.quantile(v, q)))]; }) } },
  chart || resEmpty('Needs at least 2 posts with views two days after posting.'), zero.length ? h('p.note', null, `Not drawn, because they had 0 views: ${zero.map(([n, c]) => `${plural(c, 'post')} on ${n}`).join(', ')}.`) : null);
}

function vieCross(posts) {
  const [a, b] = vie.pair.split('|'), all = S.platform === 'all', { pts, rho } = N.crossPlatform(posts, a, b), name = (q) => N.title({ vid: q.id, video: S.M.vids[q.id] }), views = (p) => ({ fmt: short, log: true, name: `Views on ${PNAME[p]}` });
  return figure('Does a video do well everywhere?', { id: 'vie-cross', sub: res48(posts.filter((p) => p.platform === a || p.platform === b)), info: 'Each dot is a video that has views on both platforms two days after posting. When the dots climb from the lower left to the upper right, the same videos do well on both. Click a dot to open the video.',
    right: all ? resWide(pills('viepair', VIE_PAIRS, vie.pair, (k) => { vie.pair = k; draw(); }, 'Two platforms')) : null, table: all ? { cols: ['Video', 'Brand', PNAME[a], PNAME[b]], rows: pts.map((q) => [name(q), q.brand, num(q.x), num(q.y)]) } : null,
    means: all && rho != null ? `The two orders agree to ${rho.toFixed(2)}, where 1 is the same order and 0 is no link (${plural(pts.length, 'video')}). ${rho > 0.6 ? 'Good videos are good on both: the content matters more than the platform.' : rho > 0.3 ? 'Partly the same: content counts, but each audience picks differently.' : 'Each platform picks its own winners.'}` : null },
  !all ? resEmpty('Choose "All platforms" above to compare two of them.') : pts.length < 2 ? resEmpty(`Needs at least 2 videos with views on both platforms. There ${pts.length === 1 ? 'is 1' : 'are none'}.`)
    : [legend(N.BRANDS.filter((x) => pts.some((q) => q.brand === x)).map((x) => [x, x])), dots(`Views on ${PNAME[a]} and ${PNAME[b]}`, pts.map((q) => ({ x: q.x, y: q.y, k: q.brand, vid: q.id, tip: [name(q), q.brand, `${PNAME[a]} ${num(q.x)}`, `${PNAME[b]} ${num(q.y)}`] })), views(a), { fmt: short, log: true }), rho == null ? h('p.note', null, 'With fewer than 4 videos there is no saying whether the orders agree.') : null]);
}

const VIE_HOOKS = [['hook_hold_pct', 'Stayed past the opening'], ['completion_pct', 'Watched to the end'], ['pct', 'Average share watched']];
function vieHooks(posts) {
  const { plats, rows } = N.hooks(posts), on = viePlats(posts), w = (p) => plats[p].avg_watch_seconds, best = [...rows].sort((a, b) => (b.hook ?? -1) - (a.hook ?? -1)).slice(0, 10), hh = on.filter((p) => plats[p].hook_hold_pct);
  const list = VIE_HOOKS.flatMap(([k, t]) => on.filter((p) => plats[p][k]).map((p) => ({ name: t, sub: `${PNAME[p]}, ${plural(plats[p][k].n, 'post')}`, k: p, v: plats[p][k].v }))), none = on.filter((p) => !w(p) && !VIE_HOOKS.some(([k]) => plats[p][k]));
  return figure('The first seconds and the finish', { id: 'vie-hooks', sub: 'Two days after posting, or the last figure. From the platforms\u2019 own studio pages only', info: 'Stayed past the opening is the share still watching after the first seconds. Watched to the end is the share that saw the whole video. Posts with more views count more. Platforms don\u2019t give every figure, so some are missing.',
    table: { cols: ['Platform', 'Stayed past the opening', 'Watched to the end', 'Average watch', 'Average share watched', 'Posts'], rows: on.map((p) => [PNAME[p], ...['hook_hold_pct', 'completion_pct', 'avg_watch_seconds', 'pct'].map((k) => (!plats[p][k] ? 'not read' : k === 'avg_watch_seconds' ? resSecs(plats[p][k].v) : pct(plats[p][k].v))), num(Math.max(0, ...N.HOOK_KEYS.map(([k]) => (plats[p][k] || {}).n || 0)))]) },
    means: hh.length ? `${hh.map((p) => `${pct(plats[p].hook_hold_pct.v)} stay past the opening on ${PNAME[p]}`).join(', ')}. ${hh.some((p) => plats[p].hook_hold_pct.v < 70) ? 'Under 70% is the first thing to fix: a clearer first picture, and the conflict in the first line.' : 'The openings are holding.'}` : 'The opening seconds were not read for these posts.' },
  list.length ? [legend(on.filter((p) => !none.includes(p)).map((p) => [p, PNAME[p], w(p) ? `${resSecs(w(p).v)} watched on average` : null])), bars('First seconds and finish, by platform', list, { fmt: pct, top: 100 })] : resEmpty('No watch figures were read for these posts.'), none.length && list.length ? h('p.note', null, `Not read: ${none.map((p) => PNAME[p]).join(', ')}.`) : null,
  best.length ? [h('p.count', { style: 'margin:16px 0 8px' }, rows.length > 10 ? `The 10 best openings of ${num(rows.length)} posts with such a figure` : 'Each post with such a figure'), h('div.sheetbox', { style: 'margin-bottom:0;border-radius:0' }, h('table.sheet', null, h('thead', null, h('tr', null, ['Video', 'Views', 'Stayed', 'To the end', 'Read'].map((t) => h('th', null, t)))),
    h('tbody', null, best.map((r) => h('tr', { 'data-vid': r.p.vid }, h('td', null, h('button.link', { onclick: () => sheet(r.p.vid) }, N.title(r.p)), h('small', null, `${r.p.brand}, ${PNAME[r.p.platform]}`)), h('td', null, num(r.views)), h('td', null, pct(r.hook)), h('td', null, pct(r.done)), h('td', null, shortDay((r.p.r48 || r.p.latest).t)))))))] : null);
}

function vieSources(posts) {
  const tr = N.traffic(posts), on = viePlats(posts).filter((p) => tr[p].posts), t = posts.flatMap((p) => { const r = [...p.rs].reverse().find((x) => x.traffic && Object.keys(x.traffic).length); return r ? [r.t] : []; }), few = on.some((p) => tr[p].sources.some((s) => s.share < 1)), tidy = (x) => (x > 0 && x < 1 ? 'under 1%' : pct(x));
  return figure('Where the views come from', { id: 'vie-sources', sub: t.length ? `Read ${spanText(Math.min(...t), Math.max(...t))}` : null, info: 'How viewers found the videos, as the platforms\u2019 own studio pages say. Posts with more views count more. The shares of one platform add up to 100%.' + (few ? ' Sources under 1% are only in the numbers.' : ''),
    table: { cols: ['Source', 'Platform', 'Share of views', 'Posts'], rows: on.flatMap((p) => tr[p].sources.map((s) => [s.name, PNAME[p], tidy(s.share), num(tr[p].posts)])) },
    means: on.length ? `${on.map((p) => `${PNAME[p]}: ${tr[p].sources[0].name} ${pct(tr[p].sources[0].share)}`).join('; ')}. ${on.some((p) => /feed|for you|browse/i.test(tr[p].sources[0].name)) ? 'The feed brings almost everyone: hardly anybody searches for these videos, so the cover and the first second do the work.' : 'Search and pages bring a real share, so titles and descriptions matter here.'}` : null },
  on.length ? [legend(on.map((p) => [p, PNAME[p], plural(tr[p].posts, 'post')])), bars('Where the views come from, by platform', on.flatMap((p) => tr[p].sources.filter((s) => s.share >= 1).map((s) => ({ name: s.name, sub: PNAME[p], k: p, v: s.share }))), { fmt: pct, top: 100 })] : resEmpty('No traffic sources were read for these posts.'));
}
