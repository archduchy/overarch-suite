// Record, started again and again while the output is slow and the browser clears away what nobody holds: the microphone is heard every time. Only the browser's made-up microphone and a made-up tone, looked at by name first; no output is opened.
// 1.7.1 and older lost the microphone's source in that moment and said "the microphone gives no sound".
const J = JSON.stringify, STARTS = Number(process.env.RECORD_STARTS || 24), /* each costs five seconds */ ENOUGH = Number(process.env.RECORD_ENOUGH || 4);
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S } = X, { attempt } = require("./lib.cjs")(h); await h.js("window.__animator.quiet=true;0"); const faults = await X.faults(); h.win.setContentSize(1400, 900); await X.wait(300); await X.open();
	const fake = await h.js(`navigator.mediaDevices.enumerateDevices().then(l=>l.filter(d=>d.kind==="audioinput").map(d=>d.label))`); if (!fake.length || !fake.every((n) => /fake/i.test(n))) { h.check("only made-up microphones are here", false, fake); return; }
	const P = '.sm-make [data-page="recording"]', says = () => h.js(`document.querySelector(${J(`${P} .smr-says`)}).textContent`), rows = () => h.js(`document.querySelectorAll(${J(`${P} .smr-take`)}).length`), press = (name) => h.js(`(()=>{const b=[...document.querySelectorAll(${J(`${P} button`)})].find(b=>b.textContent===${J(name)});if(!b||b.disabled)return false;b.click();return true})()`);
	h.check("the browser can be told to clear away", await h.js("typeof gc") === "function");
	await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:4,workArea:[0,.5],loop:false}}),"k")`); if (await h.js(`${S}.prefs.panel`) !== "make") await X.press('[data-panel-button="make"]'); await h.js(`[...document.querySelectorAll(".sm-make .sm-pages button")].find(b=>b.textContent==="Record").click()`); await X.wait(); await h.js(`(()=>{const s=document.querySelector(${J(`${P} [aria-label="Count-in, shown and never heard"]`)});s.value="0";s.dispatchEvent(new Event("change"));return 0})()`);

	// the next output that is opened stands still until the recorder is connected and the browser has cleared away; then it runs. `tone`: a made-up microphone with a tone without a pause instead of the browser's
	const slow = (tone) => h.js(`(()=>{const Was=window.AudioContext,md=navigator.mediaDevices,gum=md.getUserMedia;let end=async()=>{};
		if(${tone}){const X=new Was({sampleRate:48000,sinkId:{type:"none"}}),to=X.createMediaStreamDestination(),o=X.createOscillator();o.connect(to);o.start();md.getUserMedia=async()=>to.stream.clone();end=()=>{o.stop();return X.close()}}
		window.__slow={cleared:false};
		window.AudioContext=class extends Was{#still=true;#wait=[];constructor(...a){super(...a);window.AudioContext=Was;void super.suspend()}
			createMediaStreamSource(s){setTimeout(async()=>{await gc({type:"major",execution:"async"});window.__slow={cleared:true,state:super.state};this.#still=false;await super.resume();for(const f of this.#wait)f()},60);return super.createMediaStreamSource(s)}
			resume(){return this.#still?new Promise(f=>this.#wait.push(f)):super.resume()}};
		window.__undo=()=>{window.AudioContext=Was;md.getUserMedia=gum;return end()};return 0})()`);
	for (const [name, tone] of [["the browser's made-up microphone", false], ["a tone without a pause", true]]) await attempt(name, async () => {
		const bad = [], odd = []; let n = 0; for (; n < STARTS / 2 && bad.length < ENOUGH / 2; n++) {
			const had = await rows(); await h.store("s.setTime(0)"); await slow(tone); await press("Record"); const came = await h.until(`document.querySelectorAll(${J(`${P} .smr-take`)}).length===${had + 1}||/Nothing was recorded/.test(document.querySelector(${J(`${P} .smr-says`)}).textContent)`, 12000); await h.until(`[...document.querySelectorAll(${J(`${P} button`)})].some(b=>b.textContent==="Record"&&!b.disabled)`, 3000);
			const how = await h.js("window.__slow"); await h.js("window.__undo().then(()=>0)"); if (!how.cleared || how.state !== "suspended") odd.push(how); if (!came || await rows() !== had + 1) bad.push(await says());
		}
		h.note(`${name}: ${n} starts, ${bad.length} without a take`); h.check(`${name}: a take came at each of ${STARTS / 2} starts`, n === STARTS / 2 && bad.length === 0, [n, bad]); h.check("each time the output stood still while the browser cleared away", odd.length === 0, odd.slice(0, 2));
	});
	const f = await faults(); h.check("no faults", f.length === 0, f);
};
module.exports.before = () => { const { commandLine } = require("electron").app; commandLine.appendSwitch("use-fake-device-for-media-stream"); commandLine.appendSwitch("js-flags", "--expose-gc"); };
