const gon = { part: 'feed', area: 'all' };
const GON_TONE = { bad: ['Problem', 'bad'], warn: ['To watch', 'warn'], good: ['Good news', 'ok'], info: ['For your information', 'info'] };
const GON_AREA = [['all', 'All'], ['workflow', 'Workflow'], ['videos', 'Videos'], ['accounts', 'Accounts'], ['trends', 'Trends']];
const GON_TAB = { schedule: 'calendar', review: 'drafts', analytics: 'results', today: 'today', calendar: 'calendar', drafts: 'drafts', results: 'results', ideas: 'ideas', goingon: 'goingon', system: 'system' };
const GON_TABNAME = { today: 'Today', calendar: 'Calendar', drafts: 'Drafts', results: 'Results', ideas: 'Ideas', goingon: 'Going on', system: 'System' };

// a bare day has no time: read it as local noon, or it shows as the evening before
// the shared lookups expect a video list; these also hold when it could not be read
const gonVideo = (id) => (S.d.videos || []).find((v) => v.id === id);
const gonTitle = (id) => { const v = gonVideo(id); return v ? v.title : N.title({ vid: id }) || 'an unknown video'; };
const gonDay = (s) => (/^\d{4}-\d\d-\d\d$/.test(s) ? s + 'T12:00' : s);
const gonStamp = (s) => (/^\d{4}-\d\d-\d\d$/.test(s || '') ? dayName(gonDay(s)) : when(s));
function gonAge(s) { // whole days between then and the day the files were read
  const a = date(gonDay(s)), b = date(S.d.read_at);
  if (!a || !b) return '';
  const n = Math.round((new Date(b).setHours(0, 0, 0, 0) - new Date(a).setHours(0, 0, 0, 0)) / 86400000);
  return n <= 0 ? 'same day as this reading' : plural(n, 'day') + ' old';
}

// who would deal with an item; no run is promised while the work is paused
function gonWho(text) {
  if (!text) return null;
  const i = text.indexOf(':'), head = i < 0 ? text : text.slice(0, i), note = i < 0 ? '' : text.slice(i + 1).trim();
  const tried = head.match(/tried (\d+) times/), needs = /needs you/i.test(head);
  const who = needs ? 'Needs you' + (tried ? ` (Claude tried ${tried[1]} times)` : '') : /^Claude/.test(head) ? 'Claude, once the work goes on' : /clears by itself/i.test(head) ? 'Nobody: it clears by itself' : head;
  return { needs, who, note };
}

// where an item leads: a tab of this app, or one video's page
function gonLink(to) {
  const t = String(to || ''), [head, id] = t.split('/');
  if (head === 'video') return gonVideo(id) ? { name: 'the video', open: () => sheet(id) } : null;
  const tab = Object.hasOwn(GON_TAB, head) ? GON_TAB[head] : null;
  return tab && tab !== 'goingon' ? { name: GON_TABNAME[tab], open: () => go(tab) } : null;
}

// retention flags and music versions are worked out in the page, as the old one did
function gonExtra() {
  const out = [], M = S.M;
  const R = M && M.posts.length ? N.retention(M.posts, M.now - 7 * N.DAY) : null;
  for (const f of R ? R.flags : []) {
    const p = f.post, what = f.kind === 'pct' ? `${Math.round(f.value)}% watched` : `${num(f.value)} views two days after posting`;
    out.push({ tone: f.tone, area: 'videos', title: `${gonTitle(p.vid)} on ${PNAME[p.platform] || p.platform}: ${what}`,
      detail: f.typical == null ? '' : `Usual for ${p.brand} there: ${f.kind === 'pct' ? Math.round(f.typical) + '%' : num(f.typical)}.`, go: 'video/' + p.vid, brand: p.brand });
  }
  const music = (S.d.videos || []).filter((v) => v.music && (v.music.status === 'ready' || v.music.status === 'rereview') && inBrand(v.brand)).length;
  if (music && !((S.d.going_on || {}).items || []).some((i) => /music version/i.test(i.title || '')))
    out.push({ tone: 'warn', area: 'videos', title: `${plural(music, 'music version')} to approve`, detail: 'Music versions are approved in the content dashboard, where the sound can be heard.', go: 'drafts', handling: 'Needs you' });
  return { items: out, R };
}

function gonItem(i) {
  const [tone, k] = GON_TONE[i.tone] || GON_TONE.info, w = gonWho(i.handling), link = elsewhere(i.fix) ? null : gonLink(i.go); // no way to a screen that only the content dashboard has
  const tag = i.brand || (GON_AREA.find(([a]) => a === i.area) || [0, words(i.area)])[1];
  return h(link ? 'button.row' : 'div.row', link ? { onclick: link.open } : null,
    h('span.g.gonrow', null,
      h('span.gonhead', null, h('span.badge', { k }, tone), h('span.count', null, tag + (i.at ? ', ' + gonStamp(i.at) : ''))),
      h('span.t', null, plainHead(i.title)),
      i.detail ? h('small', null, i.detail) : null,
      /^Claude is/.test(i.title || '') && resPaused() ? h('small', null, 'The work is paused, so nothing is being worked on now.') : null,
      w ? h('small', null, h('b', null, 'Who: '), w.who) : null,
      i.fix ? h('small', null, systemNote(i.fix)) : null,
      w && w.note ? h('small', null, 'Note on who has it: ' + w.note) : null,
      link ? h('small.gonopen', null, 'Open ' + link.name) : null));
}

const gonCard = (title, sub, ...body) => h('section.card', null, h('div.chead', null, h('h3', null, title), sub ? h('span.count', null, sub) : null), body);
const gonList = (rows, none) => (rows.length ? h('div.rows', null, rows) : h('p.empty', null, none));
const gonLine = (lead, title, sub, end) => h('div.row', null, lead == null ? null : h('span.gonnum', null, lead), h('span.g', null, h('span.t', null, title), sub ? h('small', null, sub) : null), end ? h('span.count', null, end) : null);
const gonCols = (...c) => h('div.goncols', null, c);

function gonRetention(R) {
  const M = S.M, posts = M ? M.posts.filter((p) => inBrand(p.brand)) : [];
  const pcts = posts.map((p) => N.value(p, p.r48 || p.latest, 'pct')).filter((x) => x != null);
  const plays = posts.filter((p) => p.latest && p.latest.m.views != null).length;
  const flags = (R ? R.flags : []).filter((f) => inBrand(f.post.brand)), weak = flags.filter((f) => f.tone === 'warn').length;
  const newest = M && posts.length ? `Newest figure read ${when(M.now)}` : '';
  return figure('Videos and how long people watch', {
    id: 'gon-retention', sub: newest,
    info: 'Posts live: posts on record. Typical % watched: the middle post, taken two days after posting where there is such a figure. Flagged: posts put up in the 7 days before the newest reading that did far better or worse than usual. Watch figures come only from the platforms\u2019 Studio pages.',
    table: flags.length ? { cols: ['Video', 'Platform', 'What', 'Usual'], rows: flags.map((f) => [gonTitle(f.post.vid), PNAME[f.post.platform], f.kind === 'pct' ? pct(f.value) + ' watched' : num(f.value) + ' views', f.typical == null ? '–' : f.kind === 'pct' ? pct(f.typical) : num(f.typical)]) } : null,
  }, posts.length ? [h('dl.facts', null,
    h('dt', null, 'Posts live'), h('dd', null, `${num(posts.length)}, ${num(plays)} with a view count`),
    h('dt', null, 'Typical % watched'), h('dd', null, pcts.length ? `${pct(N.median(pcts))}, from ${num(pcts.length)} of ${num(posts.length)} posts` : 'No watch figures stored'),
    h('dt', null, 'Flagged'), h('dd', null, flags.length ? `${num(weak)} weak, ${num(flags.length - weak)} strong` : 'None among posts from the last 7 days of readings')),
  h('button.link', { onclick: () => go('results') }, 'Open Results')] : h('p.empty', null, 'No posts are on record for this choice.'));
}

function gonTrends(G) {
  const T = G.trends, L = G.live || {}, list = ((T && T.list) || []).slice().sort((a, b) => a.days_left - b.days_left), google = (L.google || []).slice(0, 8);
  return gonCard('Trends', 'Old readings, not current', gonCols(
    h('div', null, h('h4', null, 'Picked for us'),
      h('p.count', null, T && T.date ? `Scan of ${gonStamp(T.date)}, ${gonAge(T.date)}` : 'No scan is stored'),
      gonList(list.map((t) => gonLine(null, t.name, t.kind === 'topic' ? 'Use the topic' : 'Use the format only', t.days_left === 0 ? 'Last day at the scan' : `${num(t.days_left)} days left at the scan`)), 'No trend from the last scan is still open.')),
    h('div', null, h('h4', null, 'What people were searching'),
      h('p.count', null, L.google_at ? `Google, read ${when(L.google_at)}, ${gonAge(L.google_at)}` : 'Google was not read'),
      gonList(google.map((t, i) => gonLine(i + 1, t.title, t.news && t.news[0], t.traffic)), 'Nothing is stored.'),
      google.length ? h('p.note', null, 'Raw searches, mostly news and people. We never use real people or their stories.') : null)));
}

function gonMusic(G) {
  const So = G.sounds || {}, L = G.live || {}, by = So.by || {}, lib = So.library || {};
  const ours = Object.entries((S.d.sounds || {}).brands || {}).filter(([b]) => inBrand(b)).flatMap(([b, rows]) => (rows || []).filter((r) => r.measured).map((r) => ({ ...r, brand: b }))).sort((a, b) => b.score - a.score).slice(0, 5);
  const ref = So.reference || [], songs = (L.songs || []).slice(0, 8), age = So.date ? gonAge(So.date) : '';
  return gonCard('Music', So.date ? `Sound scan of ${gonStamp(So.date)}, ${age}` : 'No sound scan is stored',
    So.age_days >= 3 ? h('p.note', null, `The newest sound list was ${num(So.age_days)} days old at this reading. Music picks stop using a list after 3 days.`) : null,
    gonCols(PLATS.map((p) => h('div', null, h('h4', null, PNAME[p]), h('p.count', null, lib[p] ? 'Checked in the app' : So.date ? `Scan of ${gonStamp(So.date)}` : 'No scan'),
      gonList((by[p] || []).slice(0, 5).map((s) => gonLine(s.rank, s.title, s.artist, s.rising ? 'Rising then' : '')), 'None in the last scan.'),
      (by[p] || []).slice(0, 5).some((s) => s.link) ? more('Where they were found', (by[p] || []).slice(0, 5).filter((s) => s.link).map((s) => h('p.note.copyable', { style: 'overflow-wrap:anywhere' }, `${s.title}: ${s.link}`))) : null))),
    gonCols(
      h('div', null, h('h4', null, 'Best for us so far'), gonList(ours.map((r) => gonLine(null, r.title || r.key, `${r.brand} on ${PNAME[r.platform] || r.platform}`, r.score.toFixed(1) + 'x typical')), 'No sound has a score yet.'),
        ref.length ? [h('h4', null, 'Used by the reference pages'), gonList(ref.map((r) => gonLine(null, r.title, r.artist, r.seen ? 'Seen ' + gonStamp(r.seen) : '')), '')] : null),
      h('div', null, h('h4', null, 'Top songs then'), h('p.count', null, L.songs_at ? `iTunes chart, read ${when(L.songs_at)}, ${gonAge(L.songs_at)}` : 'The chart was not read'),
        gonList(songs.map((t) => gonLine(t.rank, t.title, t.artist)), 'Nothing is stored.'))));
}

// every account in one table: followers, posts, plays, the last post and what is planned
function gonAccounts() {
  const M = S.M, now = date(S.d.read_at) || new Date(), rows = [], sch = S.d.schedule || [];
  for (const b of N.BRANDS.filter(inBrand)) for (const p of PLATS) {
    const f = M.accounts.filter((a) => a.brand === b && a.platform === p && a.followers != null).pop(), ps = M.posts.filter((x) => x.brand === b && x.platform === p), seen = ps.map((x) => last(x, 'views')).filter(Boolean);
    const mine = sch.filter((r) => r.brand === b && r.platform === p), ahead = mine.filter((r) => r.state === 'scheduled' && date(r.at) > now).map((r) => r.at).sort((x, y) => date(x) - date(y)), phone = mine.filter((r) => r.state === 'phone').length;
    rows.push([`${b} on ${PNAME[p]}`, f ? [num(f.followers), h('small', null, 'read ' + shortDay(f.t))] : 'not read', num(ps.length), seen.length ? num(seen.reduce((a, l) => a + l.v, 0)) : '–', ps.length ? shortDay(Math.max(...ps.map((x) => x.t))) : '–',
      [ahead.length ? `${num(ahead.length)} planned, next ${when(ahead[0])}` : null, phone ? `${num(phone)} waiting for the phone` : null].filter(Boolean).join('; ') || 'Nothing planned']);
  }
  const cols = ['Account', 'Followers', 'Posts', 'Plays', 'Last post', 'Coming up'];
  return h('section.card.fig', null, h('div.chead', null, h('h3', null, 'Accounts'), h('span.count', null, 'As last read; plays are the last figure of every post added up'), h('div.ctrls', null, h('button.link', { onclick: () => saveTable('gon-accounts', { cols, rows }) }, 'Export...'))),
    h('div.sheetbox', null, h('table.sheet', null, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c))))))));
}

function gonNames(G) {
  const n = (G.names || []).filter((x) => inBrand(x.brand));
  return n.length ? gonCard('Name changes waiting', null, gonList(n.map((x) => gonLine(null, `${x.brand} on ${x.platform}`, x.change, x.after)), '')) : null;
}

function gonActivity(G) {
  const list = (G.activity || []).slice(0, 10);
  return gonCard('What happened', 'The latest entries in the project\u2019s reports, newest first', list.length ? list.map((a) => {
    const t = String(a.text || '');
    return h('details.gonact', null, h('summary', null, icon('next'), gonStamp(a.at) + ': ' + (t.length > 90 ? t.slice(0, 90) + '\u2026' : t)), h('p.copyable', null, t));
  }) : h('p.empty', null, 'No entries could be read.'));
}

function gonFeed() {
  const G = S.d.going_on;
  if (!G) return [h('div.card', null, h('p.empty', null, 'What\u2019s going on could not be read.'))];
  const extra = gonExtra();
  const items = [...(G.items || []), ...extra.items].filter((i) => (!i.brand || inBrand(i.brand)) && (gon.area === 'all' || i.area === gon.area) && match(i.title, i.detail, i.brand || '', i.area));
  const order = { bad: 0, warn: 1, good: 2, info: 3 }, sorted = items.slice().sort((a, b) => (order[a.tone] ?? 3) - (order[b.tone] ?? 3));
  const needs = sorted.filter((i) => (gonWho(i.handling) || {}).needs);
  const bad = sorted.filter((i) => !needs.includes(i) && (i.tone === 'bad' || i.tone === 'warn'));
  const rest = sorted.filter((i) => !needs.includes(i) && !bad.includes(i));
  const group = (title, list, none) => gonCard(title, plural(list.length, 'item'), gonList(list.map(gonItem), none));
  return [
    h('div.notice', { k: 'plain' }, (resPaused() ? 'The work is paused, so nothing on this list is being worked on. ' : 'This app only shows the list; it works on nothing itself. ') + (G.at ? `The list was put together ${when(G.at)} from stored figures. ` : ''), 'It is about the work; whether the data is fresh and readable is under ', h('button.link', { onclick: () => go('system') }, 'System'), '.'),
    G.error ? h('div.notice', { k: 'bad' }, 'Part of this could not be read: ' + G.error) : null,
    h('div', null, pills('gonarea', GON_AREA, gon.area, (a) => { gon.area = a; draw(); }, 'Area')),
    group('Needs you', needs, 'Nothing here needs you.'),
    group('Problems', bad, 'No other problems.'),
    group('For your information', rest, 'Nothing else to tell.'),
    gonRetention(extra.R), gonAccounts(), gonNames(G), gonTrends(G), gonMusic(G),
    gonCard('Video ideas', null, h('p', { style: 'margin:0' }, G.ideas && G.ideas.ideas ? `${plural(G.ideas.ideas.length, 'idea')} ranked. ` : 'The ranked ideas could not be read. ', h('button.link', { onclick: () => go('ideas') }, 'Open Ideas'))),
    gonActivity(G),
  ];
}

function goingonView() {
  const G = S.d.going_on || {};
  return [title('Going on', h('span.count', null, `Files read ${when(S.d.read_at || G.at)}`), h('div.ctrls', null, pills('gonpart', [['feed', 'What\u2019s going on'], ['replies', 'Replies']], gon.part, (p) => redrawn(() => { gon.part = p; }), 'Part'), brandPills())),
  ...(gon.part === 'replies' ? repliesPart() : gonFeed())];
}
