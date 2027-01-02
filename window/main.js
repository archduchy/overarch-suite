'use strict';
// A window of the suite's kind. With TRIAL_SOCKET it talks to the Python side that started it; with --out=<file> it
// writes which permissions it has and ends.
const { app, BrowserWindow, ipcMain, systemPreferences, desktopCapturer } = require('electron');
const net = require('node:net'), fs = require('node:fs'), path = require('node:path');
const SOCKET = process.env.TRIAL_SOCKET || '', out = (process.argv.find((a) => a.startsWith('--out=')) || '').slice(6);
app.enableSandbox();
if (out) app.whenReady().then(async () => {
  const r = { screen: systemPreferences.getMediaAccessStatus('screen'), keyboard: systemPreferences.isTrustedAccessibilityClient(false), picture: null };
  if (r.screen === 'granted') try {
    const s = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 320, height: 200 } });
    r.picture = s.map((x) => ({ empty: x.thumbnail.isEmpty(), colours: new Set(x.thumbnail.toBitmap().filter((_, i) => i % 97 === 0)).size }));
  } catch (e) { r.picture = String(e).slice(0, 200); }
  fs.writeFileSync(out, JSON.stringify(r)); app.exit(0);
});
else {
  const line = net.connect(SOCKET); line.setEncoding('utf8');
  const say = (o) => line.write(JSON.stringify(o) + '\n');
  let rest = '', win = null;
  line.on('error', () => app.exit(4)); line.on('close', () => app.exit(0)); // the app has gone: its window goes too
  ipcMain.handle('ask', (_e, what) => new Promise((done) => { ipcMain.once('answer', (_x, a) => done(a)); say({ ev: 'ask', what }); }));
  const take = async (m) => {
    if (m.do === 'answer') ipcMain.emit('answer', null, m.value);
    if (m.do === 'echo') say({ ev: 'echo', size: m.text.length, text: m.text });
    if (m.do === 'size') { win.setBounds({ x: 60, y: 70, width: 640, height: 480 }); setTimeout(() => say({ ev: 'size', bounds: win.getBounds(), shown: win.isVisible() }), 500); }
    if (m.do === 'picture') {
      const p = await win.webContents.capturePage(), b = p.toBitmap(), z = p.getSize(), i = (Math.floor(z.height / 2) * z.width + 20) * 4;
      say({ ev: 'picture', size: z, bgr: [b[i], b[i + 1], b[i + 2]] });
    }
    if (m.do === 'codecs') say({ ev: 'codecs', found: await win.webContents.executeJavaScript('codecs()') });
  };
  line.on('data', (d) => { rest += d; let i; while ((i = rest.indexOf('\n')) >= 0) { const s = rest.slice(0, i); rest = rest.slice(i + 1); take(JSON.parse(s)).catch((e) => say({ ev: 'fault', text: String(e) })); } });
  app.whenReady().then(async () => {
    win = new BrowserWindow({ width: 800, height: 600, frame: false, show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
    await win.loadFile(path.join(__dirname, 'page.html')); win.show();
    say({ ev: 'ready', pid: process.pid, page: win.webContents.getOSProcessId(), switchedOff: app.commandLine.hasSwitch('no-sandbox'), sandboxed: await win.webContents.executeJavaScript('bridge.sandboxed') });
  });
}
