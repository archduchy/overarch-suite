// A made-up Claude desktop app for tests. Like the real one: closing the window only hides it, "close-app" from Windows
// quits it, one copy per data folder, and at its start it opens the programs in claude_desktop_config.json.
// FAKE_LOG: its diary. <data>/stubborn: says no when Windows asks. <data>/deaf: never starts its programs.
// <data>/slow: needs nine seconds to quit. <data>/session: a program that stands for an open Code session.
const { app, BrowserWindow } = require('electron'); const fs = require('fs'); const path = require('path'); const { spawn } = require('child_process');
const dir = app.getPath('userData'); const has = (n) => fs.existsSync(path.join(dir, n));
const log = (t) => fs.appendFileSync(process.env.FAKE_LOG, `${Date.now()} ${process.pid} ${path.basename(dir)} ${t}\n`);
if (!app.requestSingleInstanceLock()) { log('second copy'); app.exit(0); }
let quitting = false; const kids = [];
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { kids.forEach((k) => k.stdin.end()); log('quit'); });
app.whenReady().then(() => {
  const w = new BrowserWindow({ show: false, width: 300, height: 200 });
  w.on('query-session-end', (e) => { log('asked'); if (has('stubborn')) e.preventDefault(); });
  w.on('session-end', (e) => { const why = (e && e.reasons) || []; log('session-end ' + why.join('+'));
    if (!why.includes('close-app')) return;
    if (has('slow')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 9000);
    app.quit(); });
  w.on('close', (e) => { log('close'); if (!quitting) { e.preventDefault(); w.hide(); } });
  w.loadURL('data:text/html,<title>fake</title>'); log('ready');
  let d = {}; try { d = JSON.parse(fs.readFileSync(path.join(dir, 'claude_desktop_config.json'), 'utf8')); } catch (e) { log('no settings: ' + e.message); }
  if (has('session')) kids.push(spawn(fs.readFileSync(path.join(dir, 'session'), 'utf8'), ['/k'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }));
  if (has('deaf')) return;
  for (const [name, s] of Object.entries(d.mcpServers || {})) {
    const k = spawn(s.command, s.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); kids.push(k);
    k.on('error', (e) => log(`${name} failed: ${e.message}`)); k.stdin.on('error', (e) => log(`${name} stdin: ${e.message}`));
    k.stdout.once('data', () => { log(`${name} answered`); k.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); });
    k.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '0.1.0' } } }) + '\n');
  } });
