// Ideas: the project's ranked list and the three notes behind it, to read.
const idea = { view: 'list' };
function ideasView() {
  const T = S.d.texts || {}, I = S.d.ideas, name = { brief: 'Trend brief', bank: 'Idea bank', viewers: 'Viewers\u2019 ideas' };
  const head = title('Ideas', h('span.count', null, T.brief ? `Trend brief from ${dayName(I && I.brief ? I.brief + 'T12:00' : T.brief.changed)}` : 'No trend brief'),
    h('div.ctrls', null, pills('ideaview', [['list', 'Ranked'], ...Object.entries(name)], idea.view, (v) => redrawn(() => { idea.view = v; }), 'Show'), idea.view === 'list' ? brandPills() : null));
  if (idea.view !== 'list') { const t = T[idea.view]; return [head, h('div.card', null, t ? [h('p.count', { style: 'margin:0 0 12px' }, 'Last changed ' + when(t.changed)), md(t.text)] : h('p.empty', null, `The file for "${name[idea.view]}" isn\u2019t there.`))]; }
  if (!I) return [head, h('div.card', null, h('p.empty', null, 'The ideas could not be ranked. The notes themselves are under the other buttons.'))];
  const list = I.ideas.filter((x) => (inBrand(x.brand) || !x.brand) && match(x.title, x.text, x.brand, x.note)), today = dayOf(new Date());
  const old = Math.round((today - dayOf((I.brief || '') + 'T12:00')) / DAYMS), gone = (x) => { const m = !x.by && /(?:\bby |\d\d-\d\d\s*\.\.\s*)(\d\d)-(\d\d)/.exec(x.note || ''), y = +String(x.id).slice(0, 4); return m && y && new Date(y, m[1] - 1, +m[2] + 1) < today ? new Date(y, m[1] - 1, +m[2]) : null; };
  const now = list.filter((x) => !gone(x)), past = list.filter(gone);
  const row = (x) => { const g = gone(x); return h('div.idea', null, h('div.hd', null, h('b.copyable', null, x.title), x.brand ? h('span.badge', null, x.brand) : null, h('span.badge', { k: 'info', title: 'Score, 0 to 100' }, num(x.score)), x.by ? h('span.badge', { k: x.days_left <= 3 ? 'warn' : '' }, `by ${shortDay(x.by + 'T12:00')}`) : null, g ? h('span.badge', { k: 'warn' }, `its note says by ${shortDay(g)}`) : null), h('p.copyable', null, String(x.text || '').replace(/`/g, '')), h('p.note', { style: 'margin-top:4px' }, (x.why || []).filter((w) => !(g && /no deadline/i.test(w))).join(' · '))); };
  return [head, old > 7 ? h('div.notice', { k: 'warn' }, `The trend brief is ${plural(old, 'day')} old, so its trends have probably passed.${resPaused() ? ' Nobody renews it while content work is paused.' : ''}`) : null,
    h('div.card', null, h('div.chead', null, h('h3', null, plural(now.length, 'open idea')), h('span.count', null, `Best first, scored 0 to 100. Left out: ${num(I.skipped.expired)} past their date, ${num(I.skipped.made)} already made under the same title. A made idea with another title can still be listed.`)),
      now.length ? now.map(row) : h('p.empty', null, list.length ? 'Every idea here is past the date in its own note.' : 'Nothing matches.')),
    past.length ? h('div.card', null, h('div.chead', null, h('h3', null, `${plural(past.length, 'idea')} past the date in their own note`)), h('p.count', { style: 'margin:0' }, 'The project\u2019s ranking still counts them as open, because it doesn\u2019t read these dates.'), more('Show them', h('div', { style: 'margin-top:12px' }, past.map(row)))) : null];
}
