// Reads what Relay shows, with Relay's own code, and prints one JSON answer. Every text goes through Relay's redact().
// It asks no session anything, writes nothing, and never opens Relay's keys, devices or security log.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const answer = (d) => new Promise((r) => process.stdout.write(JSON.stringify(d), r));
const at = (v) => { const d = new Date(v); return v && !Number.isNaN(+d) ? d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown'; };

setInterval(() => {}, 1000); // Relay's own waits don't keep a program alive; the exit below ends it
let raw = ''; for await (const c of process.stdin) raw += c;
const ask = JSON.parse(raw);
try {
  const { redact } = await load('src/sessions/redact.js');
  const one = (s, n = 300) => { s = redact(String(s ?? '')).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
  let text;
  if (ask.do === 'usage') {
    const { UsageStore, ACCOUNT_ORDER, accountLabel } = await load('src/usage.js');
    const { loadConfig, dataPath } = await load('src/config.js');
    const config = loadConfig(), U = config.usage || {};
    const store = new UsageStore({ root: U.root ?? null, liveFile: config.files?.usage ? dataPath(config, 'usage') : null });
    const out = [];
    for (const id of ACCOUNT_ORDER) {
      const r = await store.get(id, accountLabel(id));
      if (!r.windows.length) continue;
      out.push(`${one(r.label, 60)}${r.plan ? ` (${one(r.plan, 40)})` : ''}, read ${at(r.readAt)}${r.stale ? ', old' : ''}\n` + r.windows.map((w) =>
        `  - ${one(w.label, 60)}: ${w.percentUsed === null ? 'no current figure' : `${w.percentUsed} % used`}${w.resetsAt ? `, resets ${at(w.resetsAt)}` : ''}`).join('\n'));
    }
    text = out.join('\n') || 'Relay has no usage figures yet.';
  } else {
    const { scanSessions, readMessages, stopReading } = await load('src/sessions/index.js');
    if (ask.do === 'sessions') {
      const { sessions } = await scanSessions({ work: false });
      text = sessions.length ? sessions.map((s) => `- ${s.id}: ${one(s.title, 120) || 'no title'} (${one(s.accountLabel, 40)}, ${one(s.project, 60)}), `
        + `${s.flag ? `${one(s.flag, 30)}${s.flagReason ? `: ${one(s.flagReason, 200)}` : ''}` : 'working or idle'}, last active ${at(s.lastActivityAt)}`).join('\n') : 'No Claude session is running.';
    } else if (ask.do === 'messages') {
      const m = await readMessages(ask.session, { limit: ask.limit });
      text = m.length ? m.map((x) => `[${one(x.role, 20)}${x.ts || x.at ? `, ${at(x.ts || x.at)}` : ''}] ${redact(String(x.text ?? ''))}`).join('\n\n') : 'No messages found for that session.';
    }
    stopReading?.();
  }
  await answer({ text });
} catch (e) {
  console.error(e?.stack || e);
  await answer({ refused: 'Relay’s files can’t be read right now.' });
}
process.exit(0);
