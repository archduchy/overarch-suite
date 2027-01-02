// The content project's own names for its checks, in words for a person. The raw text always stays in the tooltip.
// A name that isn't here is shown as words() makes it.
const CHECK = { dimensions_fps_duration: 'Picture size and length', technical_decode: 'Every picture in the file', quantity_arithmetic: 'Numbers in the story', audio_levels: 'Sound level',
  colour_format: 'Colour format', word_check: 'Spoken words', adobe_graphics: 'Captions and graphics', cover_image: 'Cover', sound_design: 'Sound effects', virality: 'Hook, script and tags',
  full_audio_listening: 'Listening to all of it', full_video_playback: 'Watching all of it', motion: 'Smooth movement', picture: 'Flicker in the picture', audio_detail: 'Sound in detail',
  close_look: 'Close-ups', geo: 'Clipping of the models', craft: 'Animation' };
const checkName = (id) => (Object.hasOwn(CHECK, id) ? CHECK[id] : words(id));
const CHECK_SAYS = { missing: 'not done yet', fail: 'not right', unverified: 'still open' };
const STOPS = [[/^no export yet/, 'There is no finished video file yet.'], [/^no readable qa\.json/, 'The checks have not run yet.'], [/^QA ran on .*: run the qa stage/, 'The checks ran on another file, so they have to run again.'],
  [/^export changed after QA/, 'The video was made again after its checks, so they have to run again.'], [/^close look signed after QA/, 'The close-ups were looked at after the checks, so the checks have to run again.'],
  [/^episode\.json changed after QA/, 'Its title, hook or tags changed after the checks, so they have to run again.']];
function plainStop(text) { // one reason why a video can't be approved or posted
  const t = String(text), m = /^QA (\w+): (?:a new video must pass it, not )?(\w+)$/.exec(t), known = STOPS.find(([r]) => r.test(t));
  return m ? `${checkName(m[1])}: ${CHECK_SAYS[m[2]] || words(m[2]).toLowerCase()}` : known ? known[1] : t;
}
function stops(list) { // the same check can be named by two rules: said once, with both raw texts in the tooltip
  const by = new Map(); for (const b of list) { const p = plainStop(b); by.set(p, [...(by.get(p) || []), String(b)]); }
  return h('ul', null, [...by].map(([p, raw]) => h('li', { title: raw.some((r) => r !== p) ? raw.join('\n') : null }, p)));
}
const SOURCE = { 'Public reads': 'Public pages', 'Studio reads': 'Studio pages' };
const sourceName = (n) => SOURCE[n] || n;
const plainHead = (t) => String(t || '').replace(/^(Public reads|Studio reads)(?=:)/, sourceName);
const OLD_SCREEN = /\b(?:on|in|to|open) (?:Schedule|Review|Analytics|Going on)\b|\bSchedule shows\b|With music card/;
const elsewhere = (note) => OLD_SCREEN.test(String(note || '').replace(/comes to Review by itself/g, ''));
const systemNote = (note) => `Note from the content system: ${note}${elsewhere(note) ? `${/[.!?]$/.test(note) ? '' : '.'} This is done in the content dashboard, not in ${INFO.name}.` : ''}`;
// an empty list is only called unreadable when the reading of it failed
const FAILS = { videos: /^(The content folder|The posting code|The dashboard's code|Videos|Video )/, posts: /^(The content folder|The posting code|Calendar)$/, results: /^(The content folder|The posting code|The dashboard's code|Results)$/ };
const failed = (what) => S.d.problems.some((p) => FAILS[what].test(p.part)) || (what !== 'videos' && S.d.sources.some((s) => s.state !== 'ok' && /posts\.csv$|ledger\.jsonl$/.test(s.file)));
const lookUp = (text) => [text + ' ', h('button.link', { onclick: showSources }, 'See what is wrong')]; // the way to the list of files
