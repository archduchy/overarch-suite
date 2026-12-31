// "Send to Studio…" in To Roblox Studio (docs/roblox-sound.md): the places that are open in Roblox Studio, one of them picked, one sentence about what will happen there, and sending. The talking is done by main/studio-link.cjs;
// from here go only the sounds and the key of the picked place. Nothing is picked for anybody, also when there is only one.
import { out, soundOf } from "../../shared/sound.mjs";
import { layoutOf } from "../../shared/sound-roblox.mjs";

const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const say = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
/** What is sent: only what the timings are worked out from. */
const partOf = (doc) => ({ name: doc.meta.name, created: doc.meta.created, fps: doc.comp.fps, length: doc.comp.length, loop: doc.comp.loop === true, workArea: [...doc.comp.workArea], sound: out(soundOf(doc)) });
/** The sentence for the end. where: the picked place; r: what Studio answered. */
export function doneText(where, r) {
	const l = [`${r.replaced ? "Renewed" : "Made"} the folder ${r.folder.replace(/^ReplicatedStorage\./, "")} with ${say(r.sounds, "sound")} in ReplicatedStorage of ${where}. Ctrl+Z in Studio takes it back.`];
	if (r.without.length) l.push(`${say(r.without.length, "sound has", "sounds have")} no ID yet and ${r.without.length === 1 ? "stays" : "stay"} silent: ${r.without.slice(0, 5).join(", ")}${r.without.length > 5 ? ", …" : ""}.`);
	if (!r.animation) l.push("Still to do there: click the folder and paste the ID of your published animation into its attribute AnimationId."); return l.join("\n");
}

/** Opens it over the window of the sounds. o: { part, mixed } as chosen there. Resolves with what to tell when the sounds were sent, else false. */
export async function openSendToStudio(hub, { part, mixed }) {
	if (document.querySelector("[data-dialog=\"send-to-studio\"]")) return false; const before = document.activeElement;
	const back = make("div", "modal"), box = make("div", "dialog rbx-dialog"), list = make("div", "rbx-list rbx-places"), says = make("div", "hint rbx-says"), buttons = make("div", "row buttons"), go = make("button", "btn", "Send"), again = make("button", "btn", "Look Again"), no = make("button", "btn", "Cancel");
	box.dataset["dialog"] = "send-to-studio"; go.dataset["send"] = "go"; again.dataset["send"] = "again"; no.dataset["send"] = "cancel"; list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", "Open places"); says.setAttribute("role", "status"); buttons.append(go, again, no);
	box.append(make("h2", "", "Send to Roblox Studio"), make("div", "hint rbx-about", "Pick the open place that gets the sounds. No other place is touched, and nothing is uploaded or published."), list, says, buttons);
	let places = [], picked = null, busy = null, gone = false, sent = null;
	const tell = (text) => { says.textContent = text; }, state = () => { for (const n of list.querySelectorAll("input")) n.disabled = !!busy || n.dataset["playing"] === "1"; go.disabled = !!busy || !picked; again.disabled = !!busy; box.setAttribute("aria-busy", String(!!busy)); };
	const plan = () => { const l = layoutOf(hub.doc(), { part, mixed }); tell(`This puts the folder ${l.name} with ${say(l.sounds.length, "sound")}, the timings and what plays them into ReplicatedStorage of ${picked.name}. If Armature put this animation's folder there before, its sounds, timings and scripts are replaced; your settings and IDs in it stay, and so does everything else.`); };
	const draw = () => {
		list.replaceChildren(); list.hidden = !places.length; const twins = new Set(places.filter((p, i) => places.some((q, k) => k !== i && q.name === p.name && q.where === p.where)));
		for (const p of places) {
			const row = make("label", "rbx-place"), dot = make("input", "hk-search"), text = make("span", "rbx-why"), where = [p.where, twins.has(p) ? `open ${places.filter((q) => twins.has(q) && q.name === p.name && q.where === p.where).length} times, number ${places.filter((q) => q.name === p.name && q.where === p.where).indexOf(p) + 1} here` : "", p.playing ? "being played: stop that first" : ""].filter(Boolean).join(", "); // hk-search: nothing typed that could be lost
			dot.type = "radio"; dot.name = "studio-place"; dot.value = p.key; if (p.playing) dot.dataset["playing"] = "1"; dot.addEventListener("change", () => { picked = p; plan(); state(); });
			const name = make("span", "rbx-name", p.name); name.title = p.name; text.append(name, make("span", "hint", where)); row.append(dot, text); list.append(row);
		}
	};
	/** One errand of the main program; meanwhile only Cancel works. Null when this window is gone or it went wrong; then the reason is said. */
	const errand = async (what, run) => {
		busy = what; state(); let r; try { r = await run(); } catch (e) { console.error(e); r = { why: e.message }; } busy = null; if (gone) return null; state(); if (r.why) { tell(r.why); return null; } return r;
	};
	const look = async () => {
		places = []; picked = null; draw(); tell("Looking for open places…"); const r = await errand("look", () => window.studioLink.list()); if (gone) return;
		if (r) { places = r.places; draw(); state(); tell(places.every((p) => p.playing) ? "Every open place is being played. Stop that in Studio and look again." : ""); } (list.querySelector("input:enabled") ?? again).focus();
	};
	const send = async () => {
		const place = picked; if (busy || !place) return; tell(`Sending to ${place.name}…`); no.focus(); const r = await errand("send", () => window.studioLink.send(place.key, partOf(hub.doc()), { part, mixed })); if (gone) return;
		if (r) { sent = doneText(place.name, r.done); close(); } else go.focus();
	};
	let close = () => { };
	await new Promise((resolve) => {
		const off = hub.on("tab", () => close());
		close = () => { if (gone) return; gone = true; if (busy) void window.studioLink.stop(); off(); back.remove(); resolve(); };
		// while it is being sent, Cancel ends that and the window stays to say what became of it
		const leave = () => { if (busy === "send") void window.studioLink.stop(); else close(); };
		go.addEventListener("click", () => void send()); again.addEventListener("click", () => void look()); no.addEventListener("click", leave);
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") leave(); else if (e.key === "Enter" && e.target.type === "radio" && !go.disabled) { e.preventDefault(); void send(); } });
		state(); back.append(box); document.body.append(back); void look();
	});
	if (sent !== null) return sent; if (before?.isConnected) { window.Look?.behind(); before.focus(); } return false;
}
