/* Sends a picture to the host and says how far it is. The same address as sync.putPicture, which cannot tell the way in between. */
import { B } from './core.js';

export function send(blob, tell = () => {}) {
  const once = () => new Promise((ok, no) => {
    const r = new XMLHttpRequest(); r.open('POST', `/api/b/${B.id}/pic`); r.setRequestHeader('x-session', B.sync.session); r.setRequestHeader('content-type', 'application/octet-stream'); r.upload.onprogress = (e) => { if (e.lengthComputable) tell(e.loaded / e.total); };
    r.onload = () => { let m = {}; try { m = JSON.parse(r.responseText); } catch { /* not from the host */ } if (r.status === 200) ok(m); else no(Object.assign(new Error(m.why || 'error'), { wait: r.status === 429 ? Math.min(8000, m.ms || 1500) : 0 })); }; r.onerror = r.onabort = r.ontimeout = () => no(new Error('line')); r.timeout = 300_000; tell(0); r.send(blob);
  });
  return (async () => { for (let n = 0; ; n++) try { return await once(); } catch (e) { if (!e.wait || n > 4) throw e; await new Promise((f) => setTimeout(f, e.wait)); } })();
}
// What went wrong, in words
export const why = (e) => ({ full: 'There is no more room for pictures on this board', disk: 'The host cannot save right now', line: 'The connection broke off', big: 'It is too big', size: 'It is too big', picture: 'The host does not take this kind of picture', empty: 'It is empty or damaged', view: 'You may not add pictures here', session: 'The connection is gone. Try again in a moment' }[e?.message] || 'It could not be read');
