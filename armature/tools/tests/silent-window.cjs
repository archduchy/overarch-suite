// Nothing a test plays is heard: the page plays a tone and measures it in full, and Windows' own meter for this program stays at exactly 0.
// The tone is far below hearing (18 kHz at -80 dB) even if the switch were gone. There is no run without the switch to compare with: that the meter sees sound was checked on 2027-01-01 with what the PC was playing by itself (20 sessions, peak .0013).
const { spawn } = require("node:child_process"), path = require("node:path"), LEVEL = 1e-4;
module.exports = async (h) => {
	const { app } = h.electron; h.check("the program runs with the switch", app.commandLine.hasSwitch("mute-audio"));
	await h.js(`(async()=>{const c=window.__c=new AudioContext({sampleRate:48000}),o=c.createOscillator(),g=c.createGain(),a=window.__a=c.createAnalyser();o.frequency.value=18000;g.gain.value=${LEVEL};a.fftSize=4096;o.connect(g).connect(a).connect(c.destination);o.start();await c.resume();return 0})()`);
	await h.nap(500); const ids = app.getAppMetrics().map((m) => m.pid).join(",");
	const t0 = await h.js("__c.currentTime"), s0 = Date.now();
	const meter = await new Promise((done, no) => { let said = "", bad = ""; const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "silent-meter.ps1"), "-Of", ids], { windowsHide: true }); p.stdout.on("data", (b) => said += b); p.stderr.on("data", (b) => bad += b); p.once("error", no); p.once("exit", () => { try { done(JSON.parse(said)); } catch { no(new Error("the meter said: " + said + bad)); } }); });
	const t1 = await h.js("__c.currentTime"), s1 = Date.now(), page = await h.js("(()=>{const b=new Float32Array(4096);__a.getFloatTimeDomainData(b);let m=0;for(const v of b)m=Math.max(m,Math.abs(v));return m})()");
	await h.js("__c.close().then(()=>0)"); h.note(JSON.stringify({ meter, page, clock: (t1 - t0) / ((s1 - s0) / 1000) }));
	h.check("the page measures the tone in full", Math.abs(page - LEVEL) < LEVEL * .02, page);
	h.check("the sound clock keeps real time", Math.abs((t1 - t0) / ((s1 - s0) / 1000) - 1) < .03, (t1 - t0) / ((s1 - s0) / 1000));
	h.check("the meter reads Windows' sound sessions", meter.devices > 0 && meter.sessions > 0, meter);
	h.check("nothing of the tone reaches Windows", meter.peak === 0, meter);
};
