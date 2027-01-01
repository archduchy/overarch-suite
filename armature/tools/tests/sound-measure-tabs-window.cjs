// Loudness and Spectrum with two files open: what is measured in one while the other comes to the front stays with the first, is there when that one comes back, and Stop gives up only what was begun in the file in front. Never a sound.
const J = JSON.stringify;
module.exports = async (h) => {
	const X = await require("./lib-sound-tabs.cjs")(h), { sound, wait, go, turn, said, pressAndTurn, design, choose } = X, { attempt } = require("./lib.cjs")(h), LO = '.sm-page[data-page="loudness"]', SP = '.sm-page[data-page="spectrum"]';
	const look = () => h.js(`(()=>{const p=document.querySelector('${LO}'),q=(s)=>p.querySelector(s);return {whole:q('[data-measured="whole"]').textContent,peak:q('[data-measured="truePeak"]').textContent,words:[...p.querySelectorAll(".ms-words li")].map(n=>n.textContent).join(" "),hint:q(".ms-hint").textContent,busy:!!q(".ms-busy"),each:!q(".ms-each").hidden}})()`), none = (v) => v.whole === "–" && v.peak === "–" && !v.words && !v.hint && !v.busy && !v.each;
	const idle = (q) => h.until(`!document.querySelector('${q} .ms-busy')`, 30000), run = (q) => `[...document.querySelectorAll('${q} .ms-run')].find(b=>/^(Measure|Stop)$/.test(b.textContent))`;
	// the first is four times as loud, over the top without its limiter: then the ceiling that helps is looked for as well
	await go(0); await h.store(`s.apply(d=>({...d,sound:{...d.sound,tracks:d.sound.tracks.map(t=>({...t,volume:12})),master:{...d.sound.master,limiter:false}}}),"k")`); await wait();

	await attempt("loudness", async () => {
		await design("loudness"); await wait(); const t = await h.js(`(()=>{const b=${run(LO)};b.click();const a=b.textContent;${turn(1)};const c=b.textContent;b.click();const d=b.textContent;b.click();return [a,c,d]})()`); h.check("the button is the one of the file in front", J(t) === J(["Stop", "Measure", "Stop"]), t); await idle(LO); let v = await look(); h.check("stopped in the second: it has nothing, neither of its own nor of the first", none(v), v);
		await go(0); await idle(LO); const a = await look(); h.check("the first was not stopped by that: its numbers, and what helps", /\d/.test(a.whole) && /limiter/.test(a.words) && !/changed since/.test(a.words), a);
		await pressAndTurn(LO, "Measure", 1); await wait(2500); v = await look(); h.check("measured again, and turned away at once: still nothing in the second", none(v), v); await X.button(LO, "Measure"); await idle(LO); const b = await look(); h.check("the second has its own, lower ones", /\d/.test(b.whole) && b.whole !== a.whole && !/limiter|changed since/.test(b.words), [a, b]);
		await go(0); await idle(LO); v = await look(); h.check("back in the first: as they were", J(v) === J(a), [v, a]); await go(1); v = await look(); h.check("and in the second too", J(v) === J(b), [v, b]);
	});
	await attempt("the clips", async () => {
		await go(0); await choose("c1"); await wait(); await pressAndTurn(LO, "Look at Each", 1); await wait(1500); h.check("looked at each: the list is not in the second", !(await look()).each); await go(0); await idle(LO); h.check("but in the first", (await look()).each);
		const one = J(await sound()); await said(); await pressAndTurn(LO, "Normalise Peak", 1); const two = J(await sound()); await wait(1500); h.check("a change that comes too late changes the second not", J(await sound()) === two); const t = await said(); h.check("and it is said", t.some((x) => /another file was opened meanwhile/.test(x)), t); h.check("but not written on the second's page", !(await look()).hint, await look()); await go(0); h.check("nor was the first changed", J(await sound()) === one);
	});
	await attempt("spectrum", async () => {
		const seen = () => h.js(`(()=>{const p=document.querySelector('${SP}');return [!p.querySelector(".ms-mine").hidden,p.querySelector('[data-band="mids"] b').textContent,p.querySelector(".ms-hint").textContent,!!p.querySelector(".ms-busy")]})()`); await design("spectrum"); await wait(); await pressAndTurn(SP, "Measure", 1); await wait(2500); let v = await seen(); h.check("no curve and no bands of the first in the second", J(v) === J([false, "–", "", false]), v); await go(0); await idle(SP); v = await seen(); h.check("they are in the first", v[0] && /\d/.test(v[1]) && !v[2], v);
	});
	h.check("no faults", (await X.faults()).length === 0, await X.faults());
};
