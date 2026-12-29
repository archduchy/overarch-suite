// Replies: viewer comments that pitch a video idea, with the drafted answer. To read only: the app never answers a comment.
const rep = { filter: 'todo' };
const REP_FILTERS = [['todo', 'To decide'], ['approved', 'Approved'], ['held', 'Held'], ['all', 'All']];
const REP_STATE = { todo: ['To decide', 'info'], approved: ['Approved', 'ok'], rejected: ['No reply', 'bad'], sent: ['Sent', 'ok'] };

function repState(q) {
  const d = q.decision && q.decision.decision;
  if ((q.sent || []).some((s) => s.mode === 'live')) return 'sent';
  return d === 'approve' ? 'approved' : d === 'reject' ? 'rejected' : 'todo';
}
function repIn(q, f) {
  const s = repState(q);
  return f === 'all' || (f === 'held' ? q.status === 'held' : f === 'todo' ? s === 'todo' : s === f || (f === 'approved' && s === 'sent'));
}

function repCard(q) {
  const s = repState(q), [label2, k] = REP_STATE[s], text = s !== 'rejected' && q.decision && q.decision.decision === 'approve' ? q.decision.text : (q.draft && q.draft.text) || '';
  const words2 = h('p.copyable.reptext', null, text), reasons = q.reasons || [], blocked = (q.blocked || []).filter((r) => !/^held for a human look/.test(r)), sent = q.sent || [];
  return h('section.card', null,
    h('div.chead', null, h('span.badge', { k }, label2), h('span.count', null, `${PNAME[q.platform] || q.platform}, ${q.brand}`), q.status === 'held' ? h('span.badge', { k: 'warn' }, 'Held for a look') : null),
    h('p.copyable.reptext', null, '\u201c' + (q.text || 'The comment\u2019s words are no longer stored.') + '\u201d'),
    h('p.note', null, `${q.likes == null ? 'Likes not read' : plural(q.likes, 'like')}${q.likes_needed == null ? '' : ` (needs ${num(q.likes_needed)} to count)`}, read ${when(q.read_at)}. On `,
      gonVideo(q.video_id) ? h('button.link', { 'data-vid': q.video_id, onclick: () => sheet(q.video_id) }, gonTitle(q.video_id)) : gonTitle(q.video_id || ''), '.'),
    reasons.length && q.status === 'held' ? h('p.note', null, 'Why it is held: ' + reasons.join('; ')) : null,
    q.idea ? h('p.copyable', null, h('b', null, 'Idea: '), q.idea) : null,
    q.plan ? h('p.note', null, `Video ${q.plan.status}: ${q.plan.episode}`) : null,
    h('h4', null, s === 'approved' || s === 'sent' ? 'Approved reply' : 'Drafted reply'),
    text ? [words2, h('p.note', null, `${num(text.length)}${q.max_chars ? ' of ' + num(q.max_chars) : ''} characters`), h('div.acts', null, copyButton(words2, 'Copy reply'))] : h('p.empty', null, 'No reply was drafted.'),
    sent.length ? h('p.note', null, 'History: ' + sent.map((x) => `${x.mode === 'live' ? 'sent' : x.mode === 'dry-run' ? 'practice run, nothing sent' : x.mode} ${when(x.at)}`).join('; ')) : null,
    blocked.length ? h('p.note', null, 'Can\u2019t be sent automatically: ' + blocked.join('; ')) : null);
}

function repliesPart() {
  const R = S.d.replies;
  if (!R) return [h('div.card', null, h('p.empty', null, 'The comment replies could not be read. This app never answers a comment.'))];
  const all = (R.queue || []).filter((q) => inBrand(q.brand) && match(q.text || '', q.idea || '', q.brand, gonTitle(q.video_id || '')));
  const shown = all.filter((q) => repIn(q, rep.filter)), c = R.counts || {};
  const on = Object.entries(R.send || {}).filter(([, v]) => v).map(([p]) => PNAME[p] || p);
  const kpi = (l, v, s) => h('section.card.kpi', null, h('span', null, l), h('b', null, num(v)), h('span', null, s));
  return [
    h('div.notice', { k: 'plain' }, h('b', null, 'This app never answers a comment. '), 'This screen only shows what was read and drafted. ',
      !R.send ? '' : on.length ? `The content project\u2019s own sending switch is on for ${on.join(', ')}.` : 'The content project\u2019s own sending is off on every platform.',
      R.rules ? ` The rules for replies are in ${R.rules}.` : ''),
    R.error ? h('div.notice', { k: 'bad' }, 'The comment store could not be read: ' + R.error) : null,
    h('div.kpis', null, kpi('Accepted ideas', c.accepted, 'Comments that pitch a video'), kpi('Held for a look', c.held, 'Need your own eyes'), kpi('Waiting for likes', c.waiting_likes, 'Not enough likes yet'), kpi('Turned down', c.rejected, 'Not ideas, or unsafe')),
    h('p.note', null, `Counts cover all brands, as stored when the files were read ${when(S.d.read_at)}.`),
    h('div', null, pills('repfilter', REP_FILTERS.map(([k, t]) => [k, `${t} (${all.filter((q) => repIn(q, k)).length})`]), rep.filter, (f) => { rep.filter = f; draw(); }, 'Which replies')),
    ...(shown.length ? shown.map(repCard) : [h('div.card', null, h('p.empty', null, (R.queue || []).length ? 'Nothing matches this choice. Try another one.' : 'No idea comments are stored. Comments are read by the daily review' + (resPaused() ? ', which is paused.' : '.')))]),
  ];
}
