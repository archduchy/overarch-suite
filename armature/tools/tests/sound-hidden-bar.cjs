// The switches for the keyframes and the sounds' own keys in the Sound view's bar (docs/150-sounds-dragged.md): switched off they are in sight at every width, under the same name, and nothing on the bar cut off.
module.exports = async (h) => {
	const T = await require("./lib-strip.cjs")(h), { S, wait } = T, { attempt } = require("./lib.cjs")(h); await T.fresh();
	for (const [w, high] of [[1600, 950], [1280, 800], [1000, 640], [800, 500]]) await attempt(`signs at ${w}x${high}`, async () => {
		h.win.setContentSize(w, high); await wait(400); await T.front("sound"); for (const [keys, sounds] of [[true, true], [false, true], [true, false], [false, false]]) {
			await h.js(`${S}.setPref("keyRow",${keys});${S}.setPref("soundKeys",${sounds})`); await wait(200); const r = await h.js(`(()=>{const b=document.querySelector(".sv-bar"),R=b.getBoundingClientRect(),all=[...b.querySelectorAll(":scope>.btn")],see=(t)=>{const e=all.find(x=>x.getAttribute("aria-label")===t);if(!e)return "none";const r=e.getBoundingClientRect();if(!r.width)return "away";if(e.textContent!==t||r.width<20||r.left<R.left-.5||r.right>R.right+.5)return "bad";return e.getAttribute("aria-pressed")==="true"&&e.classList.contains("on")?"on":"off"},cut=all.concat([...b.querySelectorAll(".seg button")]).filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>R.right+.5}).map(e=>e.textContent);return {room:b.dataset.room,keys:see("Keyframes"),sounds:see("Sound Keys"),cut,over:b.scrollWidth-b.clientWidth}})()`);
			h.check(`keyframes ${keys ? "shown" : "hidden"}, sound keys ${sounds ? "shown" : "hidden"}: said in the bar, nothing cut off`, (keys ? ["on", "away"] : ["off"]).includes(r.keys) && (sounds ? ["on", "away"] : ["off"]).includes(r.sounds) && !r.cut.length && r.over <= 0, r); h.note(`${w}x${high} ${keys} ${sounds}: ${r.room}`);
		}
	});
	const bad = await T.faults(); h.check("no faults in the page", bad.length === 0, bad);
};
