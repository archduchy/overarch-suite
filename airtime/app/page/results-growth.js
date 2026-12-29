// Results, Growth: how views build up. Counted back from the newest stored views figure, never from today.
const groTitle = (p) => `${N.title(p)}, ${PNAME[p.platform]}`;
const growthPart = (posts) => [groCurve(posts), groWeeks(), groClimb(posts), groArrive(posts), groUneven(posts), groPace()];

function groCurve(posts) {
  const plats = PLATS.filter((p) => posts.some((x) => x.platform === p)), of = plats.map((k) => ({ k, name: PNAME[k], ...N.velocity(posts.filter((p) => p.platform === k)) })), one = of.length === 1;
  const own = one ? of[0].curves.slice(-60).map((c) => ({ k: of[0].k, name: N.title(c.p), pts: c.pts, thin: true })) : [], few = of.filter((b) => !b.band.some((x) => x.p50 != null));
  const chart = growth('Views since posting, by platform', of, own, 280);
  return figure('Views since posting', { id: 'gro-curve', sub: resReadText(posts), info: 'The line is the middle post of a platform at each age, the shaded band holds the middle half of its posts. The first hours take more room than the later days. At least 3 posts must have been read at an age.' + (one ? ' The thin lines are single posts, the newest 60 at most.' : ' Pick one platform above to see its single posts as thin lines.'),
    table: { cols: ['After posting', ...of.flatMap((b) => [`${b.name}, typical`, 'Middle half', 'Posts'])], rows: N.AGES.map((a, i) => [a < 48 ? plural(a, 'hour') : plural(a / 24, 'day'), ...of.flatMap((b) => { const q = b.band[i]; return [num(q.p50), q.p25 == null ? '–' : `${num(q.p25)} to ${num(q.p75)}`, num(q.n)]; })]) } },
  chart ? [legend(of.map((b) => [b.k, b.name, plural(b.curves.length, 'post')])), chart, few.length ? h('p.note', null, `${few.map((b) => b.name).join(', ')}: fewer than 3 posts were read at the same age, so there is no usual line.`) : null] : resEmpty('Needs at least 3 posts read at the same age.'));
}

// all dates on purpose: the weeks are counted back from the newest thing stored
function groWeeks() {
  const P = resAll(), w = N.weekly(P, S.M.now, 8), plats = PLATS.filter((p) => P.some((x) => x.platform === p)), pts = (p) => w.plats[p].filter((x) => x.median != null), have = plats.filter((p) => pts(p).length), long = have.filter((p) => pts(p).length > 1);
  const moved = long.map((p) => { const [a, b] = pts(p).slice(-2).map((x) => x.median); return a > 0 ? `${PNAME[p]} ${b >= a ? 'up' : 'down'} ${pct(Math.abs(b / a - 1) * 100)}` : null; }).filter(Boolean);
  return figure('Is the typical post getting bigger?', { id: 'gro-weeks', sub: `${res48(P)}. All dates, whatever is picked`, info: `Each point is the middle post of one week, so one hit doesn\u2019t lift it. The 8 weeks are counted back from ${dayName(S.M.now)}, the newest stored figure of any kind.`,
    table: { cols: ['Week from', ...plats.flatMap((p) => [`${PNAME[p]}, typical`, 'Posts'])], rows: w.starts.map((t, i) => [dayName(t), ...plats.flatMap((p) => [num(w.plats[p][i].median), num(w.plats[p][i].n)])]).reverse() },
    means: moved.length ? `In the newest week with posts against the one before: ${moved.join(', ')}.` : have.length && !long.length ? 'Only one week of posts has two-day figures, so there is no line yet. A second week makes one, and a rising line is the first sign that the videos get better.' : null },
  long.length ? [legend(have.map((p) => [p, PNAME[p]])), lines('Typical post per week, by platform', have.map((p) => ({ k: p, name: PNAME[p], pts: pts(p).map((x) => [x.t, x.median]) })), { fmt: num, area: true })]
    : have.length ? resPills(have.map((p) => { const x = pts(p)[0]; return [num(x.median), `views, typical ${PNAME[p]} post, week from ${shortDay(x.t)} (${plural(x.n, 'post')})`]; })) : resEmpty('Needs posts read two days after they went up.'));
}

function groClimb(posts) {
  const now = resNow(), mo = now ? N.momentum(posts, now) : [], top = mo.filter((m) => m.gained > 0).slice(0, 8), hour = (x) => (x > 0 && x < 1 ? (x < 0.01 ? 'under 0.01' : x.toFixed(2)) : resOne(x)) + ' an hour';
  return figure('Still climbing at the last reading', { id: 'gro-climb', sub: now ? `Read in the 3 days up to ${dayName(now)}. Nothing newer is stored` : null, info: 'Views gained per hour between the last two readings of a post, which are at least 2 hours apart. Only posts read in the last 3 days before the newest stored views figure are here. The 8 fastest are drawn; posts that gained nothing are only in the numbers.',
    table: { cols: ['Video', 'Platform', 'Views an hour', 'Gained', 'Hours between', 'Views then', 'Read'], rows: mo.map((m) => [N.title(m.p), PNAME[m.p.platform], hour(m.perHour).replace(' an hour', ''), num(m.gained), num(m.hours), num(m.views), when(m.at)]) },
    means: !mo.length ? null : top.length && top[0].perHour >= 10 ? `${N.title(top[0].p)} was still being pushed on ${PNAME[top[0].p.platform]}. A post that keeps gaining after a day is one the feed likes: its opening and topic are worth repeating.` : 'Nothing was gaining much any more: these posts have had their run. New views come from new posts.' },
  top.length ? [legend(PLATS.filter((p) => top.some((m) => m.p.platform === p)).map((p) => [p, PNAME[p]])), bars('Views gained per hour at the last reading', top.map((m) => ({ name: N.title(m.p), sub: `${PNAME[m.p.platform]}, ${num(m.views)} views`, k: m.p.platform, v: m.perHour, vid: m.p.vid, tip: [hour(m.perHour), `Gained ${num(m.gained)} in ${plural(Math.round(m.hours), 'hour')}`, `Read ${when(m.at)}`] })), { fmt: hour })]
    : resEmpty(mo.length ? `None of the ${num(mo.length)} posts read then had gained a view.` : now ? `None of these posts was read twice, with the last time in the 3 days up to ${shortDay(now)}.` : 'No views are stored.'));
}

function groArrive(posts) {
  const lc = N.lifecycle(posts), day = lc && lc.steps.find((s) => s.age === 24), end = lc && (lc.end < 48 ? plural(lc.end, 'hour') : plural(lc.end / 24, 'day'));
  return figure('When the views arrive', { id: 'gro-arrive', sub: lc ? `Share of the views a post has after ${end}. ${plural(lc.n, 'post')}` : resReadText(posts), info: 'For the middle post: how much of its later views it already had at each age. h is hours and d is days after posting. Posts without any view are left out, and an age needs at least 3 posts.',
    table: lc ? { cols: ['After posting', `Share of the views after ${end}`, 'Posts read'], rows: lc.steps.map((s) => [s.age < 48 ? plural(s.age, 'hour') : plural(s.age / 24, 'day'), pct(s.share * 100), num(s.n)]) } : null,
    means: day ? `A typical post has ${pct(day.share * 100)} of its views after one day. ${day.share > 0.7 ? 'Most of the reach comes in the first day, so the first hours decide a post.' : 'Posts keep growing after the first day, so a slow start isn\u2019t the end.'}` : lc ? 'More readings at different ages are needed to say when views arrive.' : null },
  lc ? columns('Share of later views reached at each age', lc.steps.map((s) => ({ name: AGE(s.age), tip: (s.age < 48 ? plural(s.age, 'hour') : plural(s.age / 24, 'day')) + ' after posting', more: [plural(s.n, 'post') + ' read by then'] })), [{ name: '', v: lc.steps.map((s) => s.share * 100) }], { fmt: pct, top: 100, labels: true }) : resEmpty('Needs at least 3 posts read at several ages.'));
}

function groUneven(posts) {
  const c = N.concentration(posts);
  return figure('How uneven the results are', { id: 'gro-uneven', sub: resReadText(posts), info: 'How much of all views the biggest posts hold. Posts without any view are left out.',
    table: c ? { cols: ['Figure', 'Value'], rows: [['Top post', pct(c.top1 * 100)], ['Top 3 posts', pct(c.top3 * 100)], ['Top 10% of posts', pct(c.top10pct * 100)], ['Posts that make half of the views', num(c.half)], ['Posts with views', num(c.posts)], ['Views together', num(c.total)]] } : null,
    means: c ? `${plural(c.half, 'post')} of the ${num(c.posts)} with views brought in half of all ${num(c.total)} views. Short videos live from hits: one post that breaks out matters more than raising the average a little.` : null },
  c ? resPills([[pct(c.top1 * 100), 'of all views: the top post'], [pct(c.top3 * 100), 'the top 3'], [pct(c.top10pct * 100), 'the top 10%']]) : resEmpty('Needs at least 3 posts with views.'));
}

// the 14 days that end with the last new video: counted back from today they would all be empty
function groPace() {
  const P = resAll(), first = {}; for (const p of P) first[p.vid] = Math.min(first[p.vid] || Infinity, p.t);
  const t = Object.values(first), info = `A video counts once, on the day of its first post, and only full days count. The plan was ${N.PLAN_PER_DAY} new videos a day for each brand. All dates, whatever is picked.`;
  if (!t.length) return figure('Posting pace', { id: 'gro-pace', info }, resEmpty('No posts are stored.'));
  const end = Math.max(...t), c = N.cadence(P, Math.min(S.M.now, addDays(dayOf(end), 1).getTime() + 1), 14), brands = N.BRANDS.filter((b) => inBrand(b) && P.some((p) => p.brand === b)), start = Math.min(...t), low = brands.some((b) => c.avg[b] < 2);
  return figure('Posting pace', { id: 'gro-pace', sub: `New videos per day, ${spanText(c.days[0], c.days[c.days.length - 1])}. The last new one: ${dayName(end)}`, info,
    table: { cols: ['Day', ...brands], rows: c.days.map((d, i) => [dayName(d), ...brands.map((b) => num(c.per[b][i]))]).reverse() },
    means: `${brands.map((b) => `${b} put out ${resOne(c.avg[b])}`).join(' and ')} new videos a day over these 14 days (the plan was ${N.PLAN_PER_DAY}).${start > c.days[0] ? ` The first stored post is from ${shortDay(start)}, so the days before it are empty.` : ''}${low ? ' Fewer posts means fewer chances for a hit.' : ''}${resPaused() ? ' The work is paused now.' : ''}` },
  legend(brands.map((b) => [b, b, plural(c.per[b].reduce((a, x) => a + x, 0), 'video')])), columns('New videos per day, by brand', c.days.map((d) => ({ name: shortDay(d), tip: dayName(d) })), brands.map((b) => ({ k: b, name: b, v: c.per[b] })), { fmt: num, top: Math.max(4, ...c.days.map((_, i) => brands.reduce((a, b) => a + c.per[b][i], 0))), labels: true }));
}
