// Reads what Relay shows, with Relay's own code, and prints one JSON answer. Every text goes through Relay's redact().
// It asks no session anything, writes nothing, and never opens Relay's keys, devices or security log.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const answer = (d) => new Promise((r) => process.stdout.write(JSON.stringify(d), r));
const at = (v) => { const d = new Date(v); return v && !Number.isNaN(+d) ? d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown'; };

async function typedOf(file, list) {
  const yes = new Set(), mine = list.filter((x) => x.role === 'user' && /^k[0-9a-z]+\./.test(x.key || ''));
  if (!file || !mine.length) return yes;
  const fh = await fs.open(file, 'r');
  try {
    for (const x of mine) {
      const parts = [], start = parseInt(x.key.slice(1), 36);
      for (let at = start; at - start < LINE;) {
        const { buffer, bytesRead } = await fh.read(Buffer.alloc(65_536), 0, 65_536, at), piece = buffer.subarray(0, bytesRead), nl = piece.indexOf(10);
        parts.push(nl < 0 ? piece : piece.subarray(0, nl));
        if (nl >= 0 || !bytesRead) break;
        at += bytesRead;
      }
      let o = null;
      try { o = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) { console.error(`a line could not be read: ${e.message}`); }
      if ((o?.type === 'attachment' ? o.attachment?.origin : o?.origin)?.kind === 'human') yes.add(x);
    }
  } finally { await fh.close(); }
  return yes;
}
const LINE = 64_000_000;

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
    const { scanSessions, readMessages, findHistory, stopReading } = await load('src/sessions/index.js');
    if (ask.do === 'sessions') {
      const { sessions } = await scanSessions({ work: false });
      text = sessions.length ? sessions.map((s) => `- ${s.id}: ${one(s.title, 120) || 'no title'} (${one(s.accountLabel, 40)}, ${one(s.project, 60)}), `
        + `${s.flag ? `${one(s.flag, 30)}${s.flagReason ? `: ${one(s.flagReason, 200)}` : ''}` : 'working or idle'}, last active ${at(s.lastActivityAt)}`).join('\n') : 'No Claude session is running.';
    } else if (ask.do === 'messages') {
      const m = await readMessages(ask.session, { limit: ask.limit });
      const typed = await typedOf((await findHistory(ask.session))?.file, m);
      const who = (x) => x.role === 'user' ? (typed.has(x) ? 'the owner' : 'user, NOT PROVEN to be the owner') : x.role === 'peer' ? `another session${x.from ? ` “${one(x.from, 60)}”` : ''}` : one(x.role, 20);
      const body = (s) => redact(String(s ?? '')).split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).join('\n  '); // a line of a message never looks like a head
      text = m.length ? 'Only a [ at the very edge begins a message; its further lines are indented.\n\n' + m.map((x) => `[${who(x)}${x.ts || x.at ? `, ${at(x.ts || x.at)}` : ''}] ${body(x.text)}`).join('\n\n') : 'No messages found for that session.';
    }
    stopReading?.();
  }
  await answer({ text });
} catch (e) {
  console.error(e?.stack || e);
  await answer({ refused: 'Relay’s files can’t be read right now.' });
}
process.exit(0);
