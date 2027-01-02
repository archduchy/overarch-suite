// System: what was stored about the data, the posting setup and the budgets. It shows; it has no switches.
const SYS_STATE = { ok: ['OK', 'ok'], wait: ['Waiting', 'info'], waiting: ['Waiting', 'info'], warn: ['Late', 'warn'], bad: ['Broken', 'bad'] };
const SYS_EVENT = { posted: ['Posted', 'ok'], inbox: ['Draft sent', 'info'], scheduled: ['Planned', 'info'], failed: ['Failed', 'bad'], uncertain: ['Unclear', 'bad'], failed_out: ['Gave up', 'bad'], resolved: ['Resolved', ''] };

const sysCard = (title, sub, ...body) => h('section.card', null, h('div.chead', null, h('h3', null, title), sub ? h('span.count', null, sub) : null), body);
const sysBadge = (map, k) => { const [t, tone] = map[k] || [words(k), '']; return h('span.badge', { k: tone }, t); };
const sysSheet = (cols, rows) => h('div.sheetbox.sysbox', null, h('table.sheet', null, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))));
const sysVideo = (id) => (gonVideo(id) ? h('button.link', { 'data-vid': id, onclick: () => sheet(id) }, gonTitle(id)) : gonTitle(id || ''));
const sysBrandOf = (id) => (gonVideo(id) || {}).brand || String(id || '').split('_')[1];
const sysFor = (x) => inBrand(x.brand || sysBrandOf(x.video_id)) && (!x.platform || inPlat(x.platform));
const sysOpen = openButton;

function sysProblems() {
  const p = S.d.problems || [];
  return p.length ? h('div.notice', { k: 'bad' }, h('b', null, 'Some things could not be read:'), h('ul', null, p.map((x) => h('li', null, `${x.part}: ${x.why}`)))) : null;
}

// the files behind every screen, in the same words as the checks above them: one that is gone or can't be read whole is broken
function sysFiles() {
  const l = S.d.sources || [], bad = l.filter((s) => s.state !== 'ok'), fine = l.filter((s) => s.state === 'ok');
  const row = (s) => h('div.row', null, h('span.g', null, h('span.t', null, s.about), h('small.copyable', null, s.file + (s.changed ? ', changed ' + when(s.changed) : '') + (s.state === 'missing' ? '. The file is missing' : '') + (s.note ? '. ' + words(s.note) : ''))), sysBadge(SYS_STATE, s.state === 'ok' ? 'ok' : 'bad'));
  return [h('h4', null, 'The files this app reads'), h('p.count', null, `Read ${when(S.d.read_at)} from ${S.d.folder}. Nothing is fetched from the internet.`),
    bad.length ? h('div.rows', null, bad.map(row)) : null, fine.length ? more(bad.length ? `Show the ${num(fine.length)} that are fine` : `All ${num(fine.length)} are fine. Show them`, h('div.rows', null, fine.map(row))) : null];
}

function sysHealth() { // "Sources" at the top of the window leads to this card
  const n = sysChecks(), bad = sysProblems(); n.id = 'datasources'; if (bad) n.children[0].after(bad); n.append(...kidsOf([sysFiles()])); return n;
}
function sysChecks() {
  const H = S.d.health;
  if (!H) return sysCard('Data sources', null, h('p.empty', null, 'The data check could not be read.'));
  const list = H.sources || [];
  return sysCard('Data sources', H.at ? `Checked ${when(H.at)}` : '',
    H.error ? h('div.notice', { k: 'bad' }, 'Could not check: ' + H.error) : null,
    list.length ? h('div.rows', null, list.map((s) => h('div.row', null, h('span.g', null, h('span.t', { title: s.name === sourceName(s.name) ? null : s.name }, sourceName(s.name)), h('small', null, s.detail), s.at ? h('small', null, 'Figure dated ' + gonStamp(s.at)) : null, s.fix ? h('small', null, systemNote(s.fix)) : null), sysBadge(SYS_STATE, s.state)))) : h('p.empty', null, 'No sources are listed.'),
    list.some((s) => s.state !== 'ok') ? h('p.note', null, resPaused() ? 'Figures get old because the work is paused. Nothing will be fetched until it goes on again.' : 'This app fetches nothing itself; the content project does that when it runs.') : null);
}

function sysSilent() {
  const H = S.d.health || {}, silent = (H.silent || []).filter(sysFor), gaps = (H.gaps || []).filter(sysFor);
  if (!silent.length && !gaps.length) return null;
  return sysCard('Posts that may not be reaching anyone', H.at ? `As checked ${when(H.at)}` : '',
    gaps.map((g) => h('p.copyable', null, `${g.brand} on ${PNAME[g.platform] || g.platform}: the public profile lists ${plural(g.public, 'post')}, and ${num(g.recorded)} are recorded as posted.`)),
    silent.length ? [h('p.copyable', null, `${plural(silent.length, 'post')} showing 0 plays. They are public, but the platform\u2019s own counter shows nothing. The app on your phone shows whether one is under review or limited.`),
      more('Show them', sysSheet(['Video', 'Platform', 'Up for', ''], silent.map((x) => [sysVideo(x.video_id), PNAME[x.platform] || x.platform, plural(x.hours, 'hour'), x.url ? sysOpen(x.video_id, x.platform) : ''])))] : null);
}

// Claude accounts: how much of each limit was used when it was last measured
function sysWorkers() {
  const L = S.d.live;
  if (!L) return sysCard('Claude accounts', null, h('p.empty', null, 'The account figures could not be read.'));
  const meter = (name, used, a) => h('div', null, h('small', null, `${name}: ${used == null ? 'not measured' : pct(used * 100) + ' used'}`), used == null ? null : h('div.meter', { 'aria-hidden': 'true' }, h('i', { style: `--p:${Math.min(100, Math.max(0, used * 100))}%` })));
  const acc = (L.accounts || []).map((a) => {
    const most = Math.max(a.five_hour || 0, a.weekly || 0), past = a.resets_at && date(a.resets_at) < date(S.d.read_at);
    return h('div', null, h('div.sysline', null, h('b', null, a.account), a.ok === false ? h('span.badge', { k: 'bad' }, a.why || 'At its limit') : most >= 0.9 ? h('span.badge', { k: 'bad' }, 'Nearly at the limit') : most >= 0.75 ? h('span.badge', { k: 'warn' }, 'Getting full') : null),
      meter('5 hour limit', a.five_hour, a), meter('Week limit', a.weekly, a),
      h('small.mute', null, (a.measured ? `Measured ${when(a.measured)}` : 'Never measured') + (a.resets_at ? past ? `. It was due to reset ${when(a.resets_at)}, so these figures are out of date.` : `. Resets ${when(a.resets_at)}.` : '.')));
  });
  const ses = L.sessions || [], ho = L.handoffs || [];
  return sysCard('Claude accounts', L.generated ? `Looked up ${when(L.generated)}` : '',
    L.error ? h('div.notice', { k: 'bad' }, 'Could not read this: ' + L.error) : null,
    L.all_exhausted ? h('div.notice', { k: 'warn' }, 'Every account was at its limit.') : null,
    acc.length ? h('div.goncols', null, acc) : h('p.empty', null, 'No account has been measured.'),
    h('h4', null, 'Content sessions'),
    ses.length || ho.length ? h('div.rows', null, ses.map((s) => h('div.row', null, h('span.g', null, h('span.t', null, s.video ? sysVideo(s.video) : s.key || 'No video yet'), h('small', null, `${s.stage || s.kind || 'Session'} on ${s.account || 'unknown account'}, started ${when(s.started)}, last seen ${when(s.last)}`)))),
      ho.map((x) => h('div.row', null, h('span.g', null, h('span.t', null, 'Handed-off work waiting: ' + x.key), h('small', null, `From ${x.from || 'unknown'} (${x.account || 'unknown account'}), ${when(x.at)}`))))) : h('p.empty', null, 'No content session was running when this was looked up.'));
}

function sysRuns(l) { // the last render runs, newest first, as the ledger has them
  const good = l.filter((r) => r.ok).length, t = (s) => (s == null ? '' : s < 90 ? plural(Math.round(s), 'second') : plural(Math.round(s / 60), 'minute'));
  return [h('h4', null, 'The last render runs'), h('p.count', { style: 'margin:0 0 6px' }, `${num(good)} of the last ${plural(l.length, 'finished run')} worked.`), l.length > 2 && good * 2 < l.length ? h('div.notice', { k: 'warn' }, 'Most of the last runs failed.') : null,
    more('Show them', sysSheet(['When', 'Where', 'What', 'How long', 'Result'], l.map((r) => [when(r.at), r.provider === 'local' ? 'This PC' : words(r.provider), words(r.kind), t(r.seconds), h('span.badge', { k: r.ok ? 'ok' : 'bad' }, r.ok ? 'Worked' : 'Failed')])))];
}
function sysGpu() {
  const G = S.d.gpu, list = (G && G.providers) || [];
  const row = (p) => {
    const left = p.hours_left, limited = p.hours != null && left != null;
    return h('div', null, h('div.sysline', null, h('b', null, p.name === 'local' ? 'This PC' : words(p.name)), p.blocked_until ? h('span.badge', { k: 'warn' }, 'Blocked until ' + when(p.blocked_until)) : null),
      limited ? [h('p', { style: 'margin:4px 0 0' }, `${left.toFixed(1)} of ${num(p.hours)} weekly hours left, by the project\u2019s own count`), h('div.meter', { 'aria-hidden': 'true' }, h('i', { style: `--p:${Math.min(100, Math.max(0, (1 - left / p.hours) * 100))}%` }))] : h('p', { style: 'margin:4px 0 0' }, 'No hour limit'),
      h('small.mute', null, `${plural(p.runs || 0, 'run')} on record${p.last ? ', the last one ' + when(p.last) : ''}.` + (p.pending ? ` ${plural(p.pending, 'run')} never reported back.` : '') + (p.name === 'local' ? '' : p.signed_in == null ? ' Sign-in not checked here.' : p.signed_in ? ' Signed in.' : ' Not signed in.')));
  };
  return sysCard('Render hours', 'Cloud graphics time', !G ? h('p.empty', null, 'The render ledger could not be read.') : G.error ? h('p.empty', null, G.error) : list.length ? h('div.goncols', null, list.map(row)) : h('p.empty', null, 'No render provider is on record.'), G && (G.recent || []).length ? sysRuns(G.recent) : null,
    h('p.note', null, 'ElevenLabs credits are not read here: that needs a key and the internet.'));
}

function sysPipeline() {
  const vids = (S.d.videos || []).filter((v) => inBrand(v.brand)), by = new Map();
  for (const v of vids) { const d = v.date || ''; if (!by.has(d)) by.set(d, {}); by.get(d)[v.status] = (by.get(d)[v.status] || 0) + 1; }
  const batches = [...by].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 4), making = vids.filter((v) => v.status === 'production').slice(0, 6);
  return sysCard('Videos being made', 'The latest four days of videos',
    batches.length ? sysSheet(['Day', 'Videos'], batches.map(([d, c]) => [d ? gonStamp(d) : 'unknown', h('span.sysline', null, Object.entries(c).map(([s, n]) => h('span', null, badge(s), ' ' + n)))])) : h('p.empty', null, 'No videos yet.'),
    making.length ? [h('h4', null, 'Not finished'), h('div.rows', null, making.map((v) => {
      const st2 = v.stages || [], done = st2.filter((x) => x.done).length, next = st2.find((x) => !x.done);
      return h('button.row', { 'data-vid': v.id, onclick: () => sheet(v.id) }, h('span.g', null, h('span.t', null, v.title), h('small', null, `${v.brand}, ${voiceName(v.voice)}`), st2.length ? h('small', null, `${done} of ${st2.length} steps done${next ? ', next: ' + next.name : ''}`) : null));
    }))] : null);
}

function sysPostingTop() {
  const P = S.d.posting, mode = (P && P.posting) || S.d.mode || {}, hold = S.d.hold, r = (P && P.rules) || {};
  if (!P) return sysCard('Posting', null, h('p.empty', null, 'The posting setup could not be read.'));
  const stagger = r.stagger_minutes || {};
  return sysCard('Posting', P.at ? `Worked out ${when(P.at)}` : '',
    P.error ? h('div.notice', { k: 'bad' }, 'Could not read this: ' + P.error) : null,
    h('div.notice', { k: mode.paused ? 'warn' : 'info' }, mode.paused ? 'Posting is paused: nothing new is posted.' : mode.paused === false ? 'The project does not have posting paused.' : 'Whether posting is paused could not be read.', hold ? ` The work is on hold${hold.until_at ? ' until ' + when(hold.until_at) : ''}. Note on file: ${hold.note || 'none'}` : ''),
    h('dl.facts', { style: 'margin-top:12px' }, h('dt', null, 'Mode'), h('dd', null, mode.mode === 'auto_after_qa' ? 'A draft that passes every check can post without your approval' : words(mode.mode) || 'unknown'),
      h('dt', null, 'Windows task'), h('dd', null, (P.task || 'Content Poster') + (P.task_installed == null ? ': not checked here' : P.task_installed ? ': installed' : ': not installed'))),
    r.per_brand_per_day ? h('p.note', null, `Rules: each brand posts ${num(r.per_brand_per_day)} videos a day at its times, at least ${num(r.min_gap_hours)} hours apart on one platform. ${PLATS.map((p) => `${PNAME[p]} ${num(stagger[p] || 0)} minutes after`).join(', ')}. A time missed by under ${num(r.catch_up_hours)} hours still runs. Every upload is checked against the quality checks, your decisions and the exact file.`) : null);
}

function sysBrand(name, b) {
  const paused = ((S.d.posting.posting || S.d.mode) || {}).paused, plats = Object.entries(b.platforms || {}).filter(([p]) => inPlat(p));
  const rows = plats.map(([p, x]) => {
    const why = (x.why_off || []).map((w) => (/^\w+ posting is off for /.test(w) ? 'Switched off' : w.replace(/\s*\([^()]*poster\.py[^()]*\)/, '').replace(' via /post-batch', '')));
    return [PNAME[p] || p, x.connected == null ? 'Not checked here' : x.connected ? 'Yes' : 'No', x.enabled ? 'On' : 'Off',
      x.live ? (paused ? h('span.badge', { k: 'warn' }, 'Held by the pause') : [h('span.badge', { k: 'ok' }, 'Ready to post'), h('small', null, ' if its sign-in works, which isn\u2019t checked here')]) : h('span', null, why.length ? why.join('; ') : 'Off'),
      x.route || '–', x.next_video ? sysVideo(x.next_video) : 'Nothing waiting'];
  });
  return sysCard(name, 'Times of day: ' + ((b.slots || []).map(slotName).join(', ') || 'none set'),
    b.next_slot ? h('p', { style: 'margin-top:0' }, `Next time slot if posting were on: ${when(b.next_slot)}. ${plural((b.ready || []).length, 'video')} ready.`) : null,
    rows.length ? sysSheet(['Platform', 'Signed in', 'Turned on', 'State', 'How it posts', 'Up next'], rows) : h('p.empty', null, 'No platform is set up for this choice.'));
}

const sysCaption = (t) => { const p = h('p.notice.copyable.systext', null, t); return [p, h('div.acts', null, copyButton(p, 'Copy caption'))]; };
function sysWaiting() {
  const P = S.d.posting || {}, wait = (P.waiting_for_user || []).filter(sysFor), links = (P.links_pending || []).filter(sysFor), bad = (P.problems || []).filter(sysFor);
  const head = (x) => [sysVideo(x.video_id), ' on ' + (PNAME[x.platform] || x.platform)];
  return [sysCard('Posting problems', null, bad.length ? h('div.rows', null, bad.map((x) => h('div.row', null, h('span.g', null, h('span.t', null, head(x)), h('small', null, x.error || 'No reason stored')), sysBadge(SYS_EVENT, x.state)))) : h('p.empty', null, 'No upload is stuck or unclear.')),
    wait.length ? sysCard('Needs you', plural(wait.length, 'item'), wait.map((x) => h('div.sysitem', null, h('b', null, head(x)), h('p.note.copyable', null, systemNote(x.what)), x.caption ? sysCaption(x.caption) : null))) : null,
    links.length ? sysCard('Post links not recorded yet', null, h('div.rows', null, links.map((x) => h('div.row', null, h('span.g', null, h('span.t', null, head(x)), h('small', null, 'Was planned for ' + when(x.publish_at))))))) : null];
}

function sysRecent() {
  const P = S.d.posting || {}, rec = (P.recent || []).filter(sysFor).slice(0, 25), runs = P.runs || [];
  return sysCard('Recent posting', 'Newest first, up to 25', rec.length ? sysSheet(['When', 'Brand', 'Platform', 'Video', 'What happened', ''], rec.map((e) => [when(e.at), e.brand || sysBrandOf(e.video_id), PNAME[e.platform] || e.platform, h('span', null, sysVideo(e.video_id), e.version === 'music' ? ' (with music)' : ''),
    h('span', null, sysBadge(SYS_EVENT, e.event), e.private ? ' private' : '', e.error ? h('small', null, e.error) : null), e.url ? sysOpen(e.video_id, e.platform) : ''])) : h('p.empty', null, 'Nothing on record for this choice.'),
    runs.length ? more('Last runs of the poster', h('ul', null, runs.map((x) => h('li', null, `${when(x.at)}${x.live ? '' : ' (practice run)'}: ${N.BRANDS.filter((b) => (x[b] || []).length).map((b) => `${b} ${x[b].map((a) => String(a).split(':').slice(0, 2).join(' ')).join(', ')}`).join('; ') || 'no time slot was due'}`))))
      : h('p.note', null, 'No runs of the poster are on record.'));
}

function systemView() {
  const brands = Object.entries((S.d.posting || {}).brands || {}).filter(([n]) => inBrand(n));
  return [title('System', h('span.count', null, `Files read ${when(S.d.read_at)}`), h('div.ctrls', null, brandPills(), platPills())),
    h('p.count', null, 'This screen is about the data and the setup. What is wrong with the work itself is under ', h('button.link', { onclick: () => { gon.part = 'feed'; go('goingon'); } }, 'Going on'), '.'), sysHealth(), sysSilent(), sysPostingTop(), ...brands.map(([n, b]) => sysBrand(n, b)), ...sysWaiting(), sysRecent(), sysWorkers(), sysGpu(), sysPipeline()].filter(Boolean);
}
