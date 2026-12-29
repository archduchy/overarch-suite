// A guest for tests/window_test.py: node tests/window_guest.mjs <port> <board id> <link secret>. Leaves when its input is closed.
import { live, note, person } from './help.mjs';
const [port, id, edit] = process.argv.slice(2), s = person({ port: +port, http: `http://127.0.0.1:${port}` }, { id, links: { edit } }, 'edit');
await live(s); s.edit([['+', note(0, 0, { tx: 'from the guest' })]]); console.log('here');
process.stdin.resume(); process.stdin.on('end', () => { s.stop(); setTimeout(() => process.exit(), 100); });
