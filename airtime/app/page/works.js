// What works, voices and sounds: which choices go with better results. The project's own rule holds here too: weak evidence
// has to look weak, so every comparison says how many videos it rests on, unclear ones stay grey, and none is called proof.
const wkS = { metric: 'views', item: null };
const WK_METRICS = [['views', 'Views'], ['watch', 'Time watched'], ['pct', 'Part watched'], ['like_rate', 'Likes per view'], ['share_rate', 'Shares per view'], ['follow_rate', 'Follows per view']];
const WK_NEED = 6; // videos before anything is compared; also what the project's learner asks for on each side of a comparison
const WK_LINKS = 'These are links, not proof: a choice can ride along with something else, like the day, the brand or plain luck.';
const wkX = (v) => (v >= 10 ? v.toFixed(0) : String(+v.toFixed(v >= 1.995 ? 1 : 2))) + '×'; // for the axes, where 1.00× is just 1×
const wkSign = (v) => (v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2));
const wkText = (x) => String(x == null ? '' : x).replace(/\*\*|`/g, '');
const wkList = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const wkDay = (x) => dayName(/^\d{4}-\d\d-\d\d$/.test(x) ? x + 'T12:00' : x); // a bare date would be read as midnight in London
const wkMid = (lis) => Math.exp(N.median(lis)); // the middle one as N.byTag and the chart (spread) take it, so card, chart and table say the same
const wkTiny = (vidx) => (wkS.metric === 'views' ? tinyNote(vidx) : null), wkTip = (v) => (wkS.metric === 'views' ? tinyTip(v) : []), wkMark = (v) => (wkS.metric === 'views' ? tinyMark(v) : ''); // rates are no views: a small one is normal
const wkPaused = () => !!(S.d.hold || (S.d.mode && S.d.mode.paused));
const wkBrands = (list) => { const b = N.BRANDS.filter((x) => list.some((p) => p.brand === x)); return b.length ? legend(b.map((x) => [x, x])) : null; };
const wkCell = (small) => ({ style: 'margin:0 -24px;border-radius:0' + (small ? ';' + small : '') }); // a table that isn't the last thing in its card
// when the figures behind a comparison were read
function wkRead(posts) {
  const t = posts.filter((p) => p.r48).map((p) => p.r48.t); if (!t.length) return 'no figures read';
  const a = shortDay(Math.min(...t)), b = shortDay(Math.max(...t)); return 'read ' + (a === b ? a : a + ' to ' + b);
}
// the luck checks draw thousands of shuffles: worked out once per choice of posts, not at every redraw
let wkSeen = { M: null, got: {} };
function wkOnce(name, posts, make) {
  if (wkSeen.M !== S.M) wkSeen = { M: S.M, got: {} };
  const k = name + '|' + posts.map((p) => p.key).join(); return k in wkSeen.got ? wkSeen.got[k] : (wkSeen.got[k] = make());
}

// ---- what works
function worksPart(posts) {
  const m = wkS.metric, name = WK_METRICS.find((x) => x[0] === m)[1].toLowerCase(), vidx = wkOnce('v' + m, posts, () => N.indexVideos(posts, m)), used = wkOnce('p' + m, posts, () => N.indexPosts(posts, m).size);
  const out = [wkTop(posts, vidx, used, name)];
  if (vidx.length >= WK_NEED) out.push(wkChoices(posts, vidx, m, name), h('div.two', null, wkGate(posts, vidx, m, name)), wkTrend(vidx, name));
  const tags = wkTags(vidx, name); if (tags.length) out.push(h('div.two', null, tags));
  out.push(wkTimes(posts), ...wkLearner());
  return out;
}
function wkTop(posts, vidx, used, name) {
  const left = posts.length - used;
  return figure('What goes with better results', { id: 'wk-top', sub: `${plural(vidx.length, 'video')} compared, ${wkRead(posts)}`,
    info: 'Every video is held against the typical post of its own brand and platform from around the same time. 1× is typical, 2× is twice that. This way a big account or a good week does not make a choice look better than it is. All figures are the ones read about 48 hours after posting.' },
  h('div', { style: 'overflow-x:auto;padding:2px;margin:-2px' }, pills('wkmetric', WK_METRICS, wkS.metric, (k) => { wkS.metric = k; wkS.item = null; draw(); }, 'Compare the videos on')),
  h('p.note', null, WK_LINKS, left ? ` ${num(used)} of ${plural(posts.length, 'post')} could be compared on ${name}. The other ${num(left)} had no such figure two days after posting, 0 views, or too few similar posts to be held against.` : ''),
  wkTiny(vidx),
  vidx.length < WK_NEED ? h('p.empty', { style: 'margin-top:12px' }, `Comparing choices needs at least ${WK_NEED} videos with this figure read about 48 hours after posting. There ${vidx.length === 1 ? 'is' : 'are'} ${num(vidx.length)} so far.`) : null);
}

const wkSmall = (r) => Math.min(r.nA, r.nB) < WK_NEED;
const wkSure = (r) => (r.tag === 'strong' || r.tag === 'likely') && !wkSmall(r);
const wkRating = (r) => (r.tag === 'few' ? 'Too few videos' : r.tag === 'brand' ? 'Only one brand uses it' : r.tag === 'unclear' ? 'Not clear' : wkSmall(r) ? 'A hint, too few videos' : r.tag === 'strong' ? 'Clear' : 'Likely');
const WK_KEYS = { character: 'Main character', engine: 'Video format', premise: 'Story type', hud: 'On-screen figures', loop: 'Loops back to the start', trend: 'Topic', length_band: 'Length' };
const wkVal = (v) => (String(v).length > 1 ? N.label(v).toLowerCase() : String(v)), wkKey = (k) => WK_KEYS[k] || N.label(k), wkPair = (k, v) => `${wkKey(k)}: ${k === 'loop' ? (v === 'linked' ? 'yes' : v === 'none' ? 'no' : v) : wkVal(v)}`;
const wkChoice = (r) => wkPair(r.key, r.val);
function wkChoices(posts, vidx, m, name) {
  const fx = wkOnce('f' + m, posts, () => N.featureEffects(vidx)), shown = fx.filter((r) => ['strong', 'likely', 'unclear'].includes(r.tag) && r.est != null), sure = shown.filter(wkSure), hints = shown.filter((r) => r.tag !== 'unclear' && wkSmall(r));
  const brand = [...new Set(fx.filter((r) => r.tag === 'brand').map(wkChoice))], few = fx.filter((r) => r.tag === 'few').length, noted = vidx.some((v) => v.video && v.video.features);
  const says = (r) => `${wkChoice(r)} (${N.fmtMult(r.est)} the videos without it; ${num(r.nA)} with, ${num(r.nB)} without)`;
  return figure('Choices compared', { id: 'wk-choices', sub: shown.length ? `${plural(sure.length, 'clear link')} among ${plural(shown.length, 'choice')}` : null,
    info: `The dot is the difference in ${name} between the middle video with a choice and the middle video without it. (3 of 24) means 3 of the 24 videos have it. The line is the likely range: where the true difference probably lies. A line that crosses "no difference" means nothing can be said yet. Coloured means it passed the check against luck with at least ${WK_NEED} videos on each side; everything else is grey. Differences too big for the chart are drawn at its edge, the table has the real number.`,
    table: { cols: ['Choice', 'Videos with it', 'Videos without', 'Posting days', 'Difference', 'Likely range, low', 'Likely range, high', 'Luck check (0.10 or less passes)', 'How sure'], rows: fx.map((r) => [wkChoice(r), num(r.nA), num(r.nB), num(r.days), N.fmtLift(r.est), N.fmtLift(r.lo), N.fmtLift(r.hi), r.q == null ? null : r.q.toFixed(2), wkRating(r)]) },
    means: !shown.length ? null : [sure.length ? `${sure.map(says).join('; ')} stood out. ${WK_LINKS}` : 'No choice is clearly better or worse yet.', hints.length ? ` ${hints.map(says).join('; ')} passed the luck check, but on fewer than ${WK_NEED} videos, so it is a hint to test, not a finding.` : ''].join('') },
  shown.length ? ranges(`Difference in ${name} for each choice`, shown.map((r) => ({ name: `${N.label(wkPair(r.key, r.val).split(': ').pop())} (${num(r.nA)} of ${num(r.nA + r.nB)})`, sub: wkKey(r.key), est: r.est, lo: r.lo, hi: r.hi, sure: wkSure(r),
    tip: [wkKey(r.key), `${num(r.nA)} videos with it, ${num(r.nB)} without`, `Difference ${N.fmtLift(r.est)}`, `Likely range ${N.fmtLift(r.lo)} to ${N.fmtLift(r.hi)}`, `Middle video with it: ${N.fmtMult(N.median(vidx.filter((v) => r.ids.includes(v.id)).map((v) => v.li)))} typical`, `Posted on ${plural(r.days, 'day')}`, wkRating(r)] })))
    : h('p.empty', null, noted ? 'No choice has been used in at least 3 videos and left out of 3 others yet, so nothing can be compared.' : 'The notes on each video\u2019s choices (opening, ending, story and so on) were not read, so they can\u2019t be compared here.'),
  brand.length ? h('p.note', null, `Not shown, because only one brand uses them and they can\u2019t be told apart from the brand itself: ${brand.join(', ')}.`) : null,
  few ? h('p.note', null, `${plural(few, 'more choice')} had too few videos to draw; ${few === 1 ? 'it is' : 'they are'} in the numbers.`) : null);
}

const WK_GATE = { predicts: 'higher scores did better', backwards: 'higher scores did worse', none: 'no link', unclear: 'not clear', few: 'too few videos', flat: 'all got the same score' };
const wkItem = (g) => (g.item === '_mean' ? 'Average of all scores' : N.label(g.item));
function wkGate(posts, vidx, m, name) {
  const gc = wkOnce('g' + m, posts, () => N.gateCalibration(vidx)), items = gc.filter((g) => g.item !== '_mean'), drawn = gc.filter((g) => g.rho != null).sort((a, b) => b.rho - a.rho), byLink = [...items].sort((a, b) => Math.abs(b.rho || 0) - Math.abs(a.rho || 0));
  if (!gc.some((g) => g.item === wkS.item && g.n)) wkS.item = (byLink[0] || gc[0] || {}).item || null;
  const passed = (g) => g.verdict === 'predicts' || g.verdict === 'backwards', top = Math.max(0.5, ...drawn.map((g) => Math.abs(g.rho))), none = items.filter((g) => g.rho == null);
  const chart = (list) => bars('Link between each score and the result', list.map((g) => ({ name: wkItem(g), sub: `${WK_GATE[g.verdict]}, ${plural(g.n, 'video')}`, v: g.rho, on: g.item === wkS.item, onpick: () => { wkS.item = g.item; draw(); }, tip: [`Link ${wkSign(g.rho)}`, plural(g.n, 'video'), WK_GATE[g.verdict], 'Click to see its videos'] })), { fmt: wkSign, middle: 'no link', top });
  const clear = drawn.filter(passed), vague = drawn.filter((g) => !passed(g)), good = clear.filter((g) => g.rho > 0 && g.item !== '_mean'), bad = clear.filter((g) => g.rho < 0 && g.item !== '_mean');
  const say = (l) => wkList(l.map((g) => `${wkItem(g)} (${wkSign(g.rho)}, ${plural(g.n, 'video')})`));
  return [figure('Do the scores given before rendering match the results?', { id: 'wk-gate', sub: 'Click a score to see its videos',
    info: `Before a video is rendered it gets a score from 1 to 5 on each of these points. If a score is any good, videos that scored higher should also get better ${name}. +1 would be a perfect match, 0 no link at all, and below 0 means higher scores did worse. Grey bars did not pass the check against luck.`,
    table: { cols: ['Score', 'Videos', 'Link (−1 to +1)', 'Luck check (0.10 or less passes)', 'Reading'], rows: gc.map((g) => [wkItem(g), num(g.n), g.rho == null ? null : wkSign(g.rho), g.q == null ? null : g.q.toFixed(2), WK_GATE[g.verdict]]) },
    means: !drawn.length ? null : [good.length ? `${say(good)}: higher scores went with better results. ` : '', bad.length ? `${say(bad)}: higher scores went with worse results, so the way it is judged may need a look. ` : '', clear.length ? 'That is a link on few videos, not proof.' : `No score is clearly linked with ${name} yet, so a high score is no promise.`].join('') },
  drawn.length ? [clear.length ? chart(clear) : null, clear.length && vague.length ? h('p.note', { style: 'margin:12px 0 4px' }, 'Not clear, could well be chance:') : null,
    vague.length ? h('div', { style: '--pos:var(--mute);--neg:var(--mute)' }, chart(vague)) : null] : h('p.empty', null, 'No two of these videos have different scores to compare.'),
  drawn.length && none.length ? h('p.note', null, `Not drawn: ${none.map((g) => `${wkItem(g)} (${g.n ? WK_GATE[g.verdict] : 'no compared video has this score'})`).join(', ')}.`) : null), wkScore(gc.find((g) => g.item === wkS.item), vidx, name)];
}
function wkScore(g, vidx, name) {
  if (!g || !g.points.length) return figure('Score against result', { id: 'wk-score' }, h('p.empty', null, 'None of these videos has a score.'));
  const by = {}, of = (id) => vidx.find((v) => v.id === id) || { id }, mean = g.item === '_mean', xs = g.points.map((q) => q.x), whole = [1, 2, 3, 4, 5].filter((s) => s >= Math.min(...xs) && s <= Math.max(...xs));
  for (const q of g.points) (by[Math.round(q.x)] = by[Math.round(q.x)] || []).push(q.y);
  const one = (x) => (Number.isInteger(+x.toFixed(2)) ? x.toFixed(0) : x.toFixed(1));
  return figure('Score against result', { id: 'wk-score', sub: `${wkItem(g)}, ${WK_GATE[g.verdict]}`,
    info: `Each dot is one video: further right is a higher score, further up is better ${name}. The dashed line is a typical post, the solid line the overall direction. Dots spread all over mean the score says little. Click a dot to open the video.`,
    table: { cols: ['Video', 'Brand', 'Score', `Its ${name} against typical`], rows: [...g.points].sort((a, b) => b.x - a.x || b.y - a.y).map((q) => [N.title(of(q.id)), q.brand, one(q.x), N.fmtMult(q.y) + wkMark(of(q.id))]) } },
  wkBrands(g.points), dots(`${wkItem(g)} against ${name}`, g.points.map((q) => ({ x: q.x, y: Math.exp(q.y), k: q.brand, vid: q.id, tip: [N.title(of(q.id)), q.brand, `Score ${one(q.x)}`, `${N.fmtMult(q.y)} typical`, ...wkTip(of(q.id))] })), { fmt: one, name: 'Score before rendering', ticks: mean || !whole.length ? null : whole }, { fmt: wkX, log: true }, { ref: [1, 'typical'] }) || h('p.empty', null, 'One video is not enough to draw.'),
  h('p.note', null, `Middle video by ${mean ? 'rounded ' : ''}score: ${Object.keys(by).sort().map((s) => `${s} got ${N.fmtMult(N.median(by[s]))} (${plural(by[s].length, 'video')})`).join(', ')}.`));
}

function wkTrend(vidx, name) {
  const v = vidx.filter((x) => x.li != null).sort((a, b) => a.t - b.t), half = Math.floor(v.length / 2), old = N.median(v.slice(0, half).map((x) => x.li)), late = N.median(v.slice(half).map((x) => x.li));
  const days = v.length ? N.dayStarts(v[0].t, v[v.length - 1].t).filter((d) => d >= v[0].t) : [], gap = v.length >= 8 ? Math.abs(late - old) : null;
  return figure('Are the videos getting better?', { id: 'wk-trend', sub: `Each video\u2019s ${name} against typical, by the day it went up`,
    info: 'Each dot is one video. The dashed line is a typical post, the solid line the overall direction. A video is held against its own account at that time, so an account that simply grows does not show up here: this only shows whether newer videos stand out. Click a dot to open the video.',
    table: { cols: ['Video', 'Brand', 'Posted', `Its ${name} against typical`], rows: v.map((x) => [N.title(x), x.brand, dayName(x.t), N.fmtMult(x.li) + wkMark(x)]) },
    means: gap == null ? null : `The newer half (${plural(v.length - half, 'video')}) got ${N.fmtMult(late)} typical, the older half (${num(half)}) ${N.fmtMult(old)}. ${gap < Math.log(1.5) ? 'A gap this small is mostly chance.' : 'With this few videos that is a hint, not proof.'}` },
  wkBrands(v), dots(`Videos by posting day, ${name} against typical`, v.map((x) => ({ x: x.t, y: Math.exp(x.li), k: x.brand, vid: x.id, tip: [N.title(x), `${x.brand}, posted ${shortDay(x.t)}`, `${N.fmtMult(x.li)} typical`, ...wkTip(x)] })), { fmt: shortDay, name: 'Posted', ticks: days.length ? days : v.length ? [v[0].t] : [] }, { fmt: wkX, log: true }, { ref: [1, 'typical'] }),
  gap == null ? h('p.note', null, `Comparing the newer half with the older half needs 8 videos. There are ${num(v.length)}.`) : null);
}

// one row per opening, ending, world ...: every video is a dot, so a lead that rests on one lucky video can be seen
const WK_LEN = ['Under 45 s', '45 to 60 s', '60 to 75 s', '75 to 90 s', 'Over 90 s'], wkFeat = (k) => (v) => v.video && v.video.features && v.video.features[k];
const wkLen = (v) => { const s = v.video && v.video.duration; return s > 0 ? WK_LEN[[45, 60, 75, 90].filter((b) => s >= b).length] : null; }; // the learner's own steps
const WK_TAGS = [['opening', 'Openings', 'opening', wkFeat('opening')], ['ending', 'Endings', 'ending', wkFeat('ending')], ['premise', 'Story types', 'story type', wkFeat('premise')], ['length', 'Lengths', 'length', wkLen], ['world', 'Worlds', 'world', (v) => v.video && v.video.world]];
function wkTags(vidx, name) {
  return WK_TAGS.map(([key, title, one, of]) => {
    const vids = (r) => vidx.filter((v) => v.li != null && String(of(v)) === r.tag), all = N.byTag(vidx, of, 1), rows = all.filter((r) => r.n >= 2).map((r) => ({ ...r, mid: wkMid(vids(r).map((v) => v.li)) })).sort((x, y) => y.mid - x.mid); if (rows.length < 2) return null;
    const a = rows[0], z = rows[rows.length - 1], gap = a.mid / z.mid, sets = rows.map((r) => [...new Set(vids(r).map((v) => v.brand))]);
    const apart = sets.every((s) => s.length === 1) && new Set(sets.map((s) => s[0])).size > 1, single = all.length - rows.length;
    return figure(title + ' compared', { id: 'wk-tag-' + key, sub: `${name[0].toUpperCase() + name.slice(1)} against typical, 2 or more videos each`,
      info: 'Each dot is one video, 1× is a typical post. The upright line is the middle video of the row, the grey block the middle half. A row with few dots, or dots far apart, says little. Click a dot to open the video.',
      table: { cols: [one[0].toUpperCase() + one.slice(1), 'Videos', 'Middle video against typical', 'Best video'], rows: rows.map((r) => [N.label(r.tag), num(r.n), wkX(r.mid), `${N.title(r.best)} (${N.fmtMult(r.best.li)})` + wkMark(r.best)]) },
      means: `${gap < 1.5 ? 'No real difference: a gap this small is mostly chance.' : 'With this few videos the gap is a hint at most.'} Highest is ${N.label(a.tag).toLowerCase()} with ${wkX(a.mid)} typical (${plural(a.n, 'video')}), lowest ${N.label(z.tag).toLowerCase()} with ${wkX(z.mid)} (${plural(z.n, 'video')}).${apart ? ' Each is used by one brand only, so this may just as well be the brand.' : ''}${wkS.metric === 'views' ? tinyMost(N.label(a.tag), vids(a)) : ''}` },
    spread(`${title} compared on ${name}`, rows.map((r) => ({ name: `${N.label(r.tag)} (${r.n})`, pts: vids(r).map((v) => ({ v: Math.exp(v.li), vid: v.id, tip: [N.title(v), `${v.brand}, posted ${shortDay(v.t)}`, `${N.fmtMult(v.li)} typical`, ...wkTip(v)] })) })), wkX, true),
    single ? h('p.note', null, `Left out: ${plural(single, one)} with only one video.`) : null);
  }).filter(Boolean);
}

const WK_SLOTS = ['12 to 4 AM', '4 to 8 AM', '8 AM to 12 PM', '12 to 4 PM', '4 to 8 PM', '8 PM to 12 AM'], WK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
function wkTimes(posts) {
  const g = N.timeGrid(posts), n = g.bySlot.reduce((a, c) => a + (c ? c.n : 0), 0), slots = g.bySlot.map((c, i) => ({ c, i })).filter((x) => x.c && x.c.n >= 4).sort((a, b) => b.c.li - a.c.li), a = slots[0], z = slots[slots.length - 1];
  const thin = g.cells.flat().filter((c) => c && c.n < 3).length, cells = g.cells.flat().filter(Boolean).length, row = (name, c) => [name, num(c ? c.n : 0), c ? N.fmtMult(c.li) : null];
  return figure('Best time to post', { id: 'wk-times', sub: n ? `Views against typical, ${plural(n, 'post')}, ${wkRead(posts)}` : null,
    info: 'Rows are the day a post went up, columns the time, on this computer\u2019s clock. Each box shows its middle post against the typical post of the same account: 1× is typical. Faded boxes hold fewer than 3 posts, empty ones none. A video posted on two platforms counts twice.',
    table: n ? { cols: ['Time or day', 'Posts', 'Middle post against typical'], rows: [...WK_SLOTS.map((s, i) => row(s, g.bySlot[i])), ...WK_DAYS.map((s, i) => row(s, g.byDay[i]))] } : null,
    means: !n ? null : (slots.length >= 2 && a.c.li - z.c.li > Math.log(1.25) ? `Posts from ${WK_SLOTS[a.i]} did best so far: ${N.fmtMult(a.c.li)} typical (${plural(a.c.n, 'post')}), against ${N.fmtMult(z.c.li)} from ${WK_SLOTS[z.i]} (${plural(z.c.n, 'post')}). One of six times always looks best partly by chance: a hint to test, not a finding.` : 'No time of day stands out yet.') + (thin ? ` ${num(thin)} of the ${num(cells)} boxes with posts hold fewer than 3.` : '') },
  tinyPosts(posts),
  n ? heat(g.cells, WK_SLOTS, N.WEEKDAYS) : h('p.empty', null, 'No post has views that can be held against similar posts yet, so no time can be compared.'));
}

// ---- what the learner has decided: its report in plain words, its own wording one click away
const WK_LEARN = [['Confirmed', 'Confirmed rules', 'Proven on your own figures'], ['Candidates', 'Being tested', 'Promising, not rules yet'], ['Moving', 'Starting to show', 'Needs new videos to confirm it'], ['Breakouts', 'Breakouts', 'One video far above its brand'], ['Explore next', 'Not tried enough', 'Too few videos to judge']];
const WK_PROBLEMS = { views_only_snapshot: 'Only the views were read, no likes or time watched', no_48h_snapshot: 'No figure from about 48 hours after posting', unparsed_posted_at: 'The posting time could not be read', untagged_videos: 'No notes on the video\u2019s choices', unknown_tags: 'A choice the learner doesn\u2019t know', bad_episode_files: 'The video\u2019s own file could not be read', bad_brand_or_platform: 'Unknown brand or platform', unreadable_numbers: 'A figure that is not a number',
  music_post_without_sound: 'Posted with music, but which sound is not noted', bad_row: 'A line in the posting list that could not be read' };
const wkRow = (t, small, more) => h('div.row', null, h('span.g', null, h('span.t', null, t), small ? h('small', null, small) : null, more));
const wkOwn = (x) => more('The learner\u2019s own words', h('p.note.copyable', { style: 'overflow-wrap:anywhere' }, wkText(x)));
const wkWhere = (x) => { const [id, p] = String(x).split('@'); return p && PNAME[p] ? `${titleOf(id)} on ${PNAME[p]}` : titleOf(id) || String(x); };
function wkFinding(kind, x) {
  const b = kind === 'Breakouts' && /^(\d{4}-\d\d-\d\d_[a-z]+_v\d+_[\w-]+)/.exec(x), e = /^(\w+)=([\w-]+) \((\d+) measured\)$/.exec(x);
  if (e) return wkRow(wkPair(e[1], e[2]), +e[3] ? `${plural(+e[3], 'video')} measured` : 'No video measured');
  if (!b) return wkRow(wkText(x));
  const rep = /(\d+)\/(\d+) replications/.exec(x), tags = /Tags: ([^.]*)\./.exec(x);
  return wkRow(video(b[1]) ? h('button.link', { 'data-vid': b[1], onclick: () => sheet(b[1]) }, titleOf(b[1])) : titleOf(b[1]), [/ONE platform/.test(x) ? 'It jumped on one platform only, so it is most likely luck. ' : '', rep ? (+rep[2] ? `${rep[1]} of ${plural(+rep[2], 'follow-up video')} did as well.` : 'No follow-up video has been measured.') : ''].join(''),
    [tags ? h('small', null, 'Its choices: ' + tags[1].split(',').map((t) => t.trim().split('=')).filter((t) => t[0] !== 'brand').map(([k, v]) => (v ? wkPair(k, v) : wkText(k))).join(', ')) : null, wkOwn(x)]);
}
const wkProblems = (list) => list.map(([k, v]) => h('div.row', null, h('span.g', null, h('span.t', null, WK_PROBLEMS[k] || N.label(k)), h('small', null, plural(v.length, k === 'untagged_videos' || k === 'bad_episode_files' ? 'video' : 'post')), more('Which ones', h('p.note', null, v.map(wkWhere).join(', '))))));
const wkFull = (o) => Object.entries(o || {}).filter(([, v]) => Array.isArray(v) && v.length);
function wkLearner() {
  const L = S.d.learner, out = [], G = (L && L.guidance) || {}, of = (k) => { const key = Object.keys(G).find((g) => g.startsWith(k)); return (Array.isArray(G[key]) ? G[key] : []).map(String).filter((x) => x && !/^(none|nothing)/i.test(x)); };
  const lists = WK_LEARN.map(([k, t, s]) => [k, t, s, of(k)]), got = lists.filter((l) => l[3].length), none = lists.filter((l) => !l[3].length && l[0] !== 'Confirmed'), bad = wkFull(L && L.problems), at = L && L.report_date ? 'Report of ' + wkDay(L.report_date) : null;
  if (!Object.keys(G).length) out.push(figure('What the learner has decided', { id: 'wk-learn' }, h('p.empty', null, 'The learner\u2019s report was not read.')));
  else {
    const rules = lists[0][3].length;
    out.push(figure('What the learner has decided', { id: 'wk-learn', sub: at, info: 'The learner is the part of the content project that turns results into rules for new videos. It is stricter than the charts above: a choice has to hold up again on new videos before it becomes a rule.' },
      h('p', { style: 'margin:0' }, rules ? `${plural(rules, 'rule')} confirmed so far.` : 'No rule is confirmed yet: nothing here has been proven to work.', none.length ? ` Also empty in its report: ${none.map((l) => l[1].toLowerCase()).join(', ')}.` : ''),
      wkPaused() ? h('p.note', null, 'The work is paused, so no new videos are being made to settle any of this.') : null));
    const cards = got.map(([k, t, s, items]) => figure(t, { id: 'wk-learn-' + k, sub: `${s}, ${num(items.length)}` }, h('div.rows', null, items.map((x) => wkFinding(k, x)))));
    if (bad.length) cards.push(figure('Figures the learner could not fully use', { id: 'wk-learn-bad', sub: at }, h('div.rows', null, wkProblems(bad))));
    if (cards.length) out.push(h('div.two', null, cards));
  }
  if (S.d.next_changes) out.push(figure('Changes for the next videos', { id: 'wk-next', sub: 'The old dashboard\u2019s notes, newest first' }, wkPaused() ? h('p.note', { style: 'margin-top:0' }, 'The work is paused: nothing here is being carried out now.') : null, more('Read them', md(S.d.next_changes))));
  return out;
}

// ---- voices
function voicesPart(posts) { return [wkVoiceTest(), wkVoiceSpread(posts)]; }
function wkVoiceTest() {
  const V = S.d.voice, title = 'Narrator voice test', st = V && V.state, table = (V && V.table) || [];
  if (!V || (!st && !V.error)) return figure(title, { id: 'wk-voice' }, h('p.empty', null, 'The voice test was not read.'));
  if (!st) return figure(title, { id: 'wk-voice' }, h('div.notice', { k: 'warn', style: 'margin:0' }, `The voices could not be scored: ${wkText(V.error)}`));
  const alive = st.alive || [], rounds = st.rounds || [], at = st.round || 0, rnd = rounds[at] || {}, need = rnd.videos_per_voice, made = {};
  for (const a of st.assignments || []) if (!a.released) made[a.voice] = (made[a.voice] || 0) + 1;
  const row = (v) => table.find((r) => r.voice === v) || { voice: v, score: null, measured_videos: 0 }, down = (a, b) => (b.score == null ? -99 : b.score) - (a.score == null ? -99 : a.score);
  const inn = alive.map(row).sort(down), gone = table.filter((r) => !alive.includes(r.voice)).sort(down), scores = inn.map((r) => r.score).filter((x) => x != null), differ = new Set(scores).size > 1, short1 = need ? inn.filter((r) => (r.measured_videos || 0) < need).length : 0;
  const tip = (r) => [`Score ${wkSign(r.score)}`, `${plural(r.measured_videos || 0, 'video')} measured, ${plural(r.posts || 0, 'post')}`, `Typical views ${num(r.median_views)}`, `Typical time watched ${r.median_avg_watch_s == null ? 'unknown' : r.median_avg_watch_s.toFixed(1) + ' s'}`];
  const eleven = [...alive, ...table.map((r) => r.voice)].length > 0 && [...alive, ...table.map((r) => r.voice)].every((v) => String(v).startsWith('el:')); // the ids say whose voice it is
  const line = (r, still) => h('tr', null, h('td', null, voiceName(r.voice)), h('td.left', null, still ? h('span.badge', { k: 'info' }, st.winner === r.voice ? 'Winner' : 'Still in') : h('span.badge', null, 'Out')), h('td', null, wkSign(r.score)),
    h('td', null, still && need ? [`${num(r.measured_videos || 0)} of ${num(need)}`, h('div.meter', { 'aria-hidden': 'true', style: 'margin:5px 0 0' }, h('i', { style: `--p:${Math.min(100, (100 * (r.measured_videos || 0)) / need)}%` }))] : num(r.measured_videos || 0)),
    h('td', null, num(made[r.voice] || 0)), h('td', null, num(r.median_views)), h('td', null, r.median_avg_watch_s == null ? '–' : r.median_avg_watch_s.toFixed(1) + ' s'), h('td', null, r.median_like_rate == null ? '–' : (1000 * r.median_like_rate).toFixed(1)));
  return figure(title, { id: 'wk-voice', sub: st.winner ? `Winner: ${voiceName(st.winner)}${st.runner_up ? `, second ${voiceName(st.runner_up)}` : ''}` : `Round ${num(at + 1)} of ${rounds.length ? num(rounds.length) : 'an unknown number'}, ${plural(alive.length, 'voice')} left`,
    info: 'The score puts together views, time watched and likes per view of a voice\u2019s videos, two days after posting, against the middle post of the same brand and platform. 0 is the middle, above is better. This score decides which voice goes on. Typical means the middle post over all platforms, so posts with 0 views pull it down. The brand, platform and date choices do not change this card.',
    means: st.winner || !inn.length ? null : [scores.length && !differ ? `All ${num(scores.length)} voices still in have the same score (${wkSign(scores[0])}), so the test can\u2019t tell them apart yet.` : scores.length ? `${voiceName(inn[0].voice)} is ahead for now.` : 'No voice has a score yet.',
      short1 ? ` ${num(short1)} of ${num(inn.length)} still need more measured videos before the next cut, so it is too early to pick one.` : '', wkPaused() ? ' The work is paused, so no new ones are coming in.' : ''].join('') },
  V.error ? h('div.notice', { k: 'warn', style: 'margin:0 0 12px' }, `Something went wrong while scoring: ${wkText(V.error)}`) : null,
  st.winner || !need ? null : h('p.note', { style: 'margin:0 0 12px' }, `Each voice needs ${plural(need, 'measured video')} in this round${rnd.keep ? `, then the best ${rnd.keep === 1 ? 'one stays' : num(rnd.keep) + ' go on'}` : ''}. Worked out ${when(S.d.read_at)} from stored figures (${wkRead(S.M.posts)}).`),
  eleven ? h('div.notice', { k: 'info', style: 'margin:0 0 12px' }, 'All voices in this test are ElevenLabs voices. The content project has used no ElevenLabs voice for new videos since Nov 30, 2026, so the winner would not be used as things stand.') : null,
  differ ? h('div', { style: `margin-bottom:14px${short1 ? ';--pos:var(--mute);--neg:var(--mute)' : ''}` }, bars('Score of each voice still in', inn.filter((r) => r.score != null).map((r) => ({ name: voiceName(r.voice), sub: `${plural(r.measured_videos || 0, 'video')} measured`, v: r.score, tip: tip(r) })), { fmt: wkSign, middle: 'middle post' })) : null,
  inn.length + gone.length ? h('div.sheetbox', wkCell(), h('table.sheet', null, h('thead', null, h('tr', null, ['Voice', 'In the test', 'Score', 'Videos measured', 'Videos made', 'Typical views', 'Typical time watched', 'Likes per 1,000 views'].map((t, i) => h('th' + (i === 1 ? '.left' : ''), null, t)))), h('tbody', null, inn.map((r) => line(r, true)), gone.map((r) => line(r, false))))) : h('p.empty', null, 'No voice is in the test yet.'));
}
function wkVoiceSpread(posts) {
  const vidx = wkOnce('vviews', posts, () => N.indexVideos(posts, 'views')).filter((v) => v.li != null && v.voice), vids = (r) => vidx.filter((v) => v.voice === r.tag), rows = N.byTag(vidx, (v) => v.voice, 1).map((r) => ({ ...r, mid: wkMid(vids(r).map((v) => v.li)) })).sort((x, y) => y.mid - x.mid), most = Math.max(0, ...rows.map((r) => r.n)), least = Math.min(...rows.map((r) => r.n));
  return figure('Every video, by voice', { id: 'wk-voices', sub: vidx.length ? `Times the typical views, ${plural(vidx.length, 'video')}, ${wkRead(posts)}` : null,
    info: 'Each dot is one video: its views two days after posting, divided by the typical post of the same brand and platform, put together over its platforms. These are times typical, not views: 2× is twice as many as typical. The upright line is the voice\u2019s middle video, the grey block its middle half. The voice test above decides, not this chart. Click a dot to open the video.',
    table: { cols: ['Voice', 'Videos', 'Middle video, times typical', 'Lowest', 'Highest'], rows: rows.map((r) => { const l = vids(r).map((v) => v.li); return [voiceName(r.tag), num(r.n), wkX(r.mid), N.fmtMult(Math.min(...l)), N.fmtMult(Math.max(...l))]; }) },
    means: rows.length < 2 ? null : `${voiceName(rows[0].tag)} has the best middle video (${wkX(rows[0].mid)} typical), but each voice has only ${least === most ? num(most) : `${num(least)} to ${num(most)}`} ${most === 1 ? 'video' : 'videos'}${most < 8 ? ', so one lucky video can still turn the order around' : ''}. A link, not proof.${tinyMost(voiceName(rows[0].tag), vids(rows[0]))}` },
  vidx.length < 2 ? h('p.empty', null, `Comparing voices needs at least 2 videos with views that can be held against similar posts. There ${vidx.length === 1 ? 'is 1' : 'are none'}.`)
    : spread('Every video by voice, times typical views', rows.map((r) => ({ name: `${voiceName(r.tag)} (${r.n})`, pts: vids(r).map((v) => ({ v: Math.exp(v.li), vid: v.id, tip: [N.title(v), `${v.brand}, posted ${shortDay(v.t)}`, `${N.fmtMult(v.li)} typical`, ...tinyTip(v)] })) })), wkX, true),
  tinyNote(vidx));
}

// ---- sounds
const WK_SOUND = { winner: ['Doing well', 'ok', 'Above typical views, with enough uses to go by'], typical: ['Typical', '', 'About the usual views'], provisional: ['Too early', '', 'Too few uses: a hint at most'], measuring: ['Waiting for figures', '', 'Posted, its 48-hour figure is not in yet'], weak: ['Doing worse', 'warn', 'Below typical views'], untested: ['Not tried', '', 'On the trending list, not used by this brand'] };
const wkPlain = (x) => String(x || '').replace(/^(id:)?(yt:)?/, '').replace(/[-|]+/g, ' ').trim();
const wkSound = (r) => (r.title ? r.title + (r.artist ? ', ' + r.artist : '') : words(wkPlain(r.key || r.sound_id)) || 'Unknown sound');
function soundsPart(posts) {
  const O = S.d.sounds;
  if (!O) return [figure('Sounds', { id: 'wk-sounds' }, h('p.empty', null, 'Nothing about sounds was read.'))];
  if (O.error) return [figure('Sounds', { id: 'wk-sounds' }, h('div.notice', { k: 'warn', style: 'margin:0' }, `The sounds could not be scored: ${wkText(O.error)}`))];
  const c = O.config || {}, or = (x, y) => (x == null ? y : x), bad = wkFull(O.problems);
  return [figure('How a sound gets its score', { id: 'wk-sounds', sub: O.date ? `Worked out ${wkDay(O.date)} from stored figures` : null },
    h('p', { style: 'margin:0;max-width:95ch' }, `Views two days after posting are held against the brand\u2019s other posts on the same platform from the same weeks. New posts count most: after ${plural(or(c.half_life_days, 7), 'day')} a post counts half. With fewer than ${num(or(c.min_uses, 3))} measured uses a sound is marked "too early". A sound not used for ${num(or(c.retire_after_days, 30))} days drops off the list.`),
    h('p.note', null, WK_LINKS + ' A sound is only one part of a video.'),
    O.trending_list === false ? h('div.notice', { k: 'plain' }, `No list of trending sounds from the last ${plural(or(c.max_list_age_days, 3), 'day')} is stored${wkPaused() ? ', and the work is paused' : ''}. So what is trending now is not known here.`) : null,
    bad.length ? [h('h4', null, 'Posts that could not be used'), h('div.rows', null, wkProblems(bad))] : null),
  ...N.BRANDS.filter(inBrand).flatMap((b) => [wkSoundNow(b, O, c), wkSoundPast(b, O, posts)])];
}
// the sounds still on the project's list
function wkSoundNow(b, O, c) {
  const all = ((O.brands || {})[b] || []), rows = all.filter((r) => inPlat(r.platform)), used = rows.filter((r) => r.uses), meas = rows.filter((r) => r.measured), gone = (O.retired || {})[b], days = c.retire_after_days == null ? 30 : c.retire_after_days;
  const best = PLATS.map((p) => meas.filter((r) => r.platform === p).sort((x, y) => y.score - x.score)[0]).filter(Boolean), sure = (r) => !r.provisional;
  const chart = (list) => bars(`Sound scores for ${b}`, list.map((r) => ({ name: wkSound(r), sub: `${PNAME[r.platform] || r.platform}, ${num(r.measured)} measured`, v: r.score, tip: [`${N.fmtMult(r.score)} typical`, (WK_SOUND[r.status] || [r.status])[0], `Newest use: ${num(r.last_views)} views at 48 hours`] })), { fmt: N.fmtMult, middle: 'typical', top: Math.max(Math.log(1.6), ...meas.map((r) => Math.abs(r.score))) });
  const badgeOf = (r) => { const [t, k, why] = WK_SOUND[r.status] || [words(r.status) || 'Unknown', '', '']; return h('span.badge', { k, title: why }, t); }, firm = meas.filter(sure), early = meas.filter((r) => !sure(r));
  const trend = { up: 'Newer uses better', down: 'Newer uses worse', steady: 'Steady' };
  if (!rows.length) return figure(`Sounds on the list now, ${b}`, { id: 'wk-sound-' + b }, h('p.empty', null, gone && !all.length ? `None. All ${num(gone)} dropped off, because their last use was more than ${num(days)} days ago (a sound counts once for each platform it was used on).` : 'No sound is on the list for this choice.'));
  const save = { cols: ['Sound', 'Platform', 'Status', 'Score, times typical', 'Its views at 48 hours', 'Usual views then', 'Measured', 'Uses', 'Waiting', 'Weight left', 'Last used', 'Direction', 'Trending', 'Push', 'Picked lately', 'Share of picks'],
    rows: rows.map((r) => [wkSound(r), PNAME[r.platform] || r.platform, (WK_SOUND[r.status] || [words(r.status)])[0], r.measured ? N.fmtMult(r.score) : '', num(r.median_views), num(r.median_peer_views), num(r.measured || 0), num(r.uses || 0), num(r.pending || 0), r.measured && r.effective_uses != null ? r.effective_uses.toFixed(1) : '', r.last_used ? shortDay(r.last_used) : '', trend[r.trend_label] || '', r.trending_now ? 'Yes' : 'No', wkSign(r.pick_bonus || 0), num(r.picked || 0), r.pick_share == null ? '' : pct(r.pick_share * 100)]) };
  return figure(`Sounds on the list now, ${b}`, { id: 'wk-sound-' + b, sub: `${num(used.length)} used, ${num(rows.length - used.length)} not tried${gone == null ? '' : `, ${num(gone)} dropped off (all platforms)`}`,
    info: 'A score of 1× is the brand\u2019s typical post on that platform. "Weight left" is how much its uses still count, since old ones fade. "Push" is what the score adds to or takes off a sound when the project picks one. "Picked" is how often it was chosen lately, and its share of that platform\u2019s picks. Grey bars rest on too few uses.',
    means: best.length ? best.map((r) => `Best on ${PNAME[r.platform]}: ${wkSound(r)}, ${N.fmtMult(r.score)} typical over ${plural(r.measured, 'post')}${sure(r) ? '' : ' (too early to go by)'}${tinyUsual(r.median_peer_views) ? `, but the usual post had under ${TINY} views, so it means little` : ''}.`).join(' ') + ' A link, not proof.' : null },
  firm.length ? chart(firm) : null, early.length ? [h('p.note', { style: 'margin:12px 0 4px' }, 'Too early, few uses:'), h('div', { style: '--pos:var(--mute);--neg:var(--mute)' }, chart(early))] : null,
  h('div.sheetbox', wkCell('margin-top:14px;max-height:420px;overflow:auto'), h('div.save', null, h('button.link', { onclick: () => saveTable('wk-sound-' + b, save) }, 'Save as a file')), h('table.sheet', null, h('thead', null, h('tr', null, ['Sound', 'Platform', 'Status', 'Score, times typical', 'Its views at 48 hours', 'Usual views then', 'Measured of uses', 'Waiting', 'Weight left', 'Last used', 'Direction', 'Trending', 'Push', `Picked, last ${num(c.pick_days == null ? 14 : c.pick_days)} days`].map((t, i) => h('th' + (i === 1 || i === 2 ? '.left' : ''), null, t)))),
    h('tbody', null, rows.map((r) => h('tr', null, h('td', null, wkSound(r)), h('td.left', null, PNAME[r.platform] || r.platform), h('td.left', null, badgeOf(r)), h('td', null, r.measured ? [N.fmtMult(r.score), tinyUsual(r.median_peer_views) ? h('small', null, 'means little') : null] : '–'), h('td', null, num(r.median_views)), h('td', null, num(r.median_peer_views)), h('td', null, `${num(r.measured || 0)} of ${num(r.uses || 0)}`), h('td', null, num(r.pending || 0)),
      h('td', null, r.measured && r.effective_uses != null ? r.effective_uses.toFixed(1) : '–'), h('td', null, r.last_used ? shortDay(r.last_used) : '–'), h('td', null, trend[r.trend_label] || '–'), h('td', null, r.trending_now ? (r.trending_now.rank == null ? 'Yes' : 'Number ' + num(r.trending_now.rank)) + (r.trending_now.rising ? ', rising' : '') : 'No'), h('td', null, wkSign(r.pick_bonus || 0)), h('td', null, r.picked ? num(r.picked) + (r.pick_share == null ? '' : ` (${pct(r.pick_share * 100)})`) : '–')))))));
}
// every use so far, also of sounds that dropped off: the only sound results there are while nothing new is posted
function wkSoundPast(b, O, posts) {
  const mine = new Set(posts.filter((p) => p.brand === b).map((p) => p.vid + '|' + p.platform)), uses = (O.uses || []).filter((u) => u.brand === b && mine.has(u.video_id + '|' + u.platform)), ok = uses.filter((u) => u.index != null && u.peer_median > 0), by = {};
  for (const u of ok) { const k = wkPlain(u.key).toLowerCase() + '|' + u.platform, g = (by[k] = by[k] || { platform: u.platform, uses: [] }); g.uses.push(u); if (u.title || !g.name) g.name = wkSound(u); } // one sound is written down in two ways
  const rows = Object.values(by).map((g) => ({ ...g, n: g.uses.length, mid: wkMid(g.uses.map((u) => u.index)) })).sort((x, y) => y.mid - x.mid), more = rows.filter((r) => r.n >= 3), read = posts.filter((p) => mine.has(p.vid + '|' + p.platform) && ok.some((u) => u.video_id === p.vid && u.platform === p.platform));
  if (!uses.length) return figure(`Sounds used so far, ${b}`, { id: 'wk-soundpast-' + b }, h('p.empty', null, 'No post with a sound in this choice.'));
  const out = uses.length - ok.length, cut = ok.some((u) => Math.abs(u.index) >= 3), small = ok.filter((u) => tinyUsual(u.peer_median)).length;
  return figure(`Sounds used so far, ${b}`, { id: 'wk-soundpast-' + b, sub: ok.length ? `Times the usual views, ${plural(ok.length, 'post')}, ${wkRead(read)}` : null,
    info: 'Each dot is one post with that sound: its views two days after posting, divided by the usual views of the brand\u2019s other posts on that platform in the same weeks. 1× is usual. Only sounds used at least 3 times are drawn, the rest are in the numbers. Click a dot to open the video.' + (cut ? ' The project counts no post as more than 20 times the usual, or less than a twentieth.' : ''),
    table: { cols: ['Sound', 'Platform', 'Posts', 'Middle post, times usual', 'How sure'], rows: rows.map((r) => [r.name, PNAME[r.platform] || r.platform, num(r.n), wkX(r.mid), r.n < 3 ? 'Too few posts' : 'A hint at most']) },
    means: more.length < 2 ? null : `${more[0].mid / more[more.length - 1].mid < 1.5 ? 'No real difference between the sounds used at least 3 times.' : 'There is a gap between the sounds used at least 3 times, but it rests on few posts.'} Highest is ${more[0].name} on ${PNAME[more[0].platform]} with ${wkX(more[0].mid)} the usual views (${plural(more[0].n, 'post')}), lowest ${more[more.length - 1].name} on ${PNAME[more[more.length - 1].platform]} with ${wkX(more[more.length - 1].mid)} (${plural(more[more.length - 1].n, 'post')}). The same videos also differ in much else, so this is a link, not proof.` },
  more.length ? [legend(PLATS.filter((p) => more.some((r) => r.platform === p)).map((p) => [p, PNAME[p]])), spread(`Sounds used by ${b}, times the usual views`, more.map((r) => ({ name: r.name, k: r.platform, pts: r.uses.map((u) => ({ v: Math.exp(u.index), vid: u.video_id, tip: [titleOf(u.video_id), `${PNAME[u.platform]}, posted ${shortDay(u.posted_at)}`, `${num(u.views_48h)} views at 48 hours, usual ${num(u.peer_median)}`, `${N.fmtMult(u.index)} the usual`, ...(tinyUsual(u.peer_median) ? [`Means little: the usual post had under ${TINY} views`] : [])] })) })), wkX, true)]
    : h('p.empty', null, ok.length ? `No sound has been used at least 3 times in this choice, so none is drawn. ${plural(ok.length, 'post')} in the numbers.` : 'None of these posts has views that can be compared.'),
  small ? h('p.note', null, `${plural(small, 'post is', 'posts are')} held against a usual post with under ${TINY} views, so ${small === 1 ? 'its' : 'their'} "times usual" means little.`) : null,
  out ? h('p.note', null, `Left out: ${plural(out, 'post')} whose views, or the usual views of similar posts, were 0 or not read at 48 hours.`) : null);
}
