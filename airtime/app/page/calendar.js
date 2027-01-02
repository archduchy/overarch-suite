// Calendar: every post the project knows, by month, week or day. Nothing here can plan or move one.
const DAYMS = 864e5;
const dayOf = (x) => { const d = new Date(x); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const weekOf = (x) => { const d = dayOf(x); return addDays(d, -((d.getDay() + 6) % 7)); };
const sameDay = (a, b) => dayOf(a).getTime() === dayOf(b).getTime();
const cal = { mode: 'week', at: null };
const calStep = (d, n) => (cal.mode === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate())) : addDays(d, n * (cal.mode === 'week' ? 7 : 1)));
const calMode = (m) => { if (m !== cal.mode) redrawn(() => { cal.mode = m; }); };
function calKey(e) { // true: the key was for the calendar
  const k = e.key.toLowerCase(), n = { arrowleft: -1, arrowright: 1 }[k], m = { m: 'month', w: 'week', d: 'day' }[k];
  if (n) { cal.at = calStep(cal.at, n); draw(); } else if (m) calMode(m); else if (k === 't') { cal.at = new Date(); draw(); } else return false;
  return true;
}

const entries = () => byVideo(S.d.schedule.filter((r) => date(r.at) && inBrand(r.brand) && inPlat(r.platform) && match(titleOf(r.video_id), r.brand, r.platform, r.video_id)));
function byVideo(list) { // one entry for each video and day, with its posts in it
  const by = new Map();
  for (const r of list) {
    const k = r.video_id + dayOf(r.at).getTime(), e = by.get(k) || { id: r.video_id, brand: r.brand, rows: [] };
    e.rows.push(r); by.set(k, e);
  }
  for (const e of by.values()) { e.rows.sort((a, b) => date(a.at) - date(b.at)); e.at = date(e.rows[0].at); }
  return [...by.values()].sort((a, b) => a.at - b.at);
}
// a planned post has already been set up on its platform, which sends it by itself: the pause doesn't hold it back
const postSays = (r) => { const p = PNAME[r.platform] || r.platform, music = r.version === 'music' ? ', with music' : ''; return r.state === 'scheduled' ? `Planned on ${p} for ${when(r.at)}${music}. The platform sends it by itself${S.d.mode && S.d.mode.paused ? ', also while the work is paused' : ''}.` : `${p}: ${(POST[r.state] || [r.state])[0] || 'posted'} ${when(r.at)}${music}`; };
const platMarks = (rows, out = '') => h('span.pl', null, rows.map((r) => { const [t, k] = POST[r.state] || [r.state, ''], say = t || out; return h('span', { k, title: postSays(r) }, (PNAME[r.platform] || r.platform) + (say ? ', ' + say : '')); }));
// one video's posts of a day as a row: here in the view of a day, and under the dots on Today
const dayRow = (e, out) => h('button.row', { 'data-vid': e.id, onclick: () => sheet(e.id) }, h('span.when', null, clock(e.at)), pic(e.id), h('span.g', null, h('span.t', null, titleOf(e.id)), h('small', null, e.brand + ' · ' + e.rows.map((r) => `${PNAME[r.platform] || r.platform} ${clock(r.at)}`).join(' · ')), e.rows.filter((r) => r.why).map((r) => h('small', null, r.why))), platMarks(e.rows, out));

function calendarView() {
  const all = entries(), today = new Date(), newest = all.length ? all[all.length - 1].at : null;
  if (!cal.at) cal.at = newest && weekOf(newest) < weekOf(today) ? newest : today; // opens on the last week that has something
  const { mode } = cal, week = mode === 'week', month = mode === 'month', from = month ? new Date(cal.at.getFullYear(), cal.at.getMonth(), 1) : week ? weekOf(cal.at) : dayOf(cal.at), to = calStep(from, 1);
  const here = all.filter((e) => e.at >= from && e.at < to);
  const move = (n) => { cal.at = calStep(month ? cal.at : from, n); draw(); }, set = (d, mode) => { if (mode) { trailAdd(hereNow()); redrawn(() => { cal.at = d; cal.mode = mode; }); } else { cal.at = d; draw(); } };
  const span = month ? from.toLocaleDateString(EN, { month: 'long', year: 'numeric' }) : week ? `${shortDay(from)} to ${shortDay(addDays(from, 6))}` : dayName(from, true);
  const later = all.filter((e) => e.at >= today).length;
  const bar = title('Calendar', h('span.count', null, span + ' · ' + plural(here.length, 'video')),
    h('div.ctrls', null, h('button.iconbtn', { 'aria-label': 'Previous ' + mode, onclick: () => move(-1) }, icon('back')), h('button.btn', { onclick: () => set(today) }, 'Today'), h('button.iconbtn', { 'aria-label': 'Next ' + mode, onclick: () => move(1) }, icon('next')),
      pills('calmode', [['month', 'Month'], ['week', 'Week'], ['day', 'Day']], mode, calMode, 'View'), brandPills(), platPills(), platMenu()));
  const out = [bar];
  if (!S.d.schedule.length) out.push(h('div.card', null, h('p.empty', null, failed('posts') ? lookUp('No posts could be read.') : 'No posts yet.')));
  if (newest && !later) out.push(h('p.count', null, 'Nothing is planned. ', here.some((e) => sameDay(e.at, newest)) ? `The last post went out ${when(all.flatMap((e) => e.rows).map((r) => r.at).sort((a, b) => date(a) - date(b)).pop())}.` : h('button.link', { onclick: () => set(newest) }, `The last post was on ${dayName(newest)}. Go there`)));
  // what each brand still has ahead, from now on
  const ahead = S.d.schedule.filter((r) => r.state !== 'posted' && date(r.at) >= today && inPlat(r.platform));
  if (S.d.mode && S.d.mode.paused && ahead.some((r) => r.state === 'scheduled')) out.push(h('p.count', null, 'The work is paused, so nothing new is planned. What is planned here is with the platforms already and still goes out.'));
  out.push(legend(N.BRANDS.filter(inBrand).map((b) => { const n = ahead.filter((r) => r.brand === b).length; return [b, b, n ? plural(n, 'post') + ' ahead' : 'nothing ahead']; })));
  if (month) { // only to look at: one line per video, and a click anywhere in a day opens that day
    const first = weekOf(from), weeks = Math.ceil(Math.round((to - first) / DAYMS) / 7), most = 5;
    out.push(h('div.month', null, Array.from({ length: 7 }, (_, i) => h('div.mhead', { 'aria-hidden': 'true' }, addDays(first, i).toLocaleDateString(EN, { weekday: 'short' }))), Array.from({ length: weeks * 7 }, (_, i) => {
      const d = addDays(first, i), es = all.filter((e) => sameDay(e.at, d)), open = () => set(d, 'day'), shown = es.length > most ? es.slice(0, most - 1) : es;
      return h('section.mday' + (sameDay(d, today) ? '.today' : '') + (d < from || d >= to ? '.off' : ''), { 'data-box': true, 'aria-label': dayName(d, true), onclick: open }, h('button.dh', { title: 'Show this day', 'aria-label': `${dayName(d, true)}, ${plural(es.length, 'video')}` }, h('b', null, d.getDate())),
        shown.map((e) => h('button.mev', { 'data-vid': e.id, title: `${clock(e.at)}, ${titleOf(e.id)}, ${e.brand}` }, h('i.bdot', { style: 'background:' + toneOf(e.brand), 'aria-hidden': 'true' }), titleOf(e.id))), es.length > shown.length ? h('small', null, `${es.length - shown.length} more`) : null);
    })));
  } else if (week) {
    out.push(h('div.week', null, Array.from({ length: 7 }, (_, i) => {
      const d = addDays(from, i), es = here.filter((e) => sameDay(e.at, d));
      return h('section.day' + (sameDay(d, today) ? '.today' : ''), { 'data-box': true, 'aria-label': dayName(d, true) }, h('button.dh', { title: 'Show this day', 'aria-label': `${dayName(d, true)}, ${plural(es.length, 'video')}`, onclick: () => set(d, 'day') }, h('b', null, d.toLocaleDateString(EN, { weekday: 'short' })), h('b', null, d.getDate()), h('span', null, es.length || '')),
        es.map((e) => h('button.ev', { 'data-vid': e.id, onclick: () => sheet(e.id) }, pic(e.id), h('span.tx', null, h('span.tt', null, titleOf(e.id)), h('small', null, clock(e.at)), h('small', null, h('i.bdot', { style: 'background:' + toneOf(e.brand), 'aria-hidden': 'true' }), e.brand), platMarks(e.rows)))));
    })));
  } else {
    out.push(h('div.card', null, here.length ? h('div.rows', null, here.map((e) => dayRow(e))) : h('p.empty', null, 'Nothing was posted or planned on this day.'), h('p.note', null, DAYS_SET)));
  }
  const open = S.d.videos.filter((v) => v.status !== 'posted' && !S.d.schedule.some((r) => r.video_id === v.id && r.state !== 'posted' && date(r.at)) && inBrand(v.brand) && match(v.title, v.brand, v.id));
  out.push(h('div.card', null, h('div.chead', null, h('h3', null, 'No date yet')), open.length ? h('div.rows', null, open.map((v) => h('button.row', { 'data-vid': v.id, onclick: () => toDraft(v.id) }, pic(v.id), h('span.g', null, h('span.t', null, v.title), h('small', null, v.brand + (v.never_post ? ' · this brand is never posted' : ''))), badge(v.status)))) : h('p.empty', null, !S.d.videos.length ? (failed('videos') ? lookUp('No videos could be read.') : 'No videos yet.') : S.q || S.brand !== 'all' ? 'Nothing matches.' : 'Every video has a date.')));
  const slots = Object.entries(S.d.slots).filter(([b]) => inBrand(b));
  if (slots.length) out.push(h('p.note', null, 'Usual posting times, when posting is on: ' + slots.map(([b, t]) => `${b} ${[...t].sort().map(slotName).join(', ')}`).join('; ') + '. All times are this PC\u2019s local time.'));
  const lost = S.d.schedule.filter((r) => !date(r.at)).length;
  if (lost) out.push(h('p.note', null, plural(lost, 'post') + ' without a readable date can\u2019t be shown here.'));
  return out;
}
