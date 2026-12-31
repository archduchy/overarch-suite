// Pictures for Claude from several sides at once and from its own camera (render_frames), and moving GIFs (export_file). The views themselves: shared/eyes.mjs. A strip with one plain view is still drawn by renderStrip in the bundle, unchanged.
import { app } from "./app.js";
import * as shots from "./shots.js";
import { gif } from "./gif.js";
import { gifColours, gifWaits } from "../../shared/gif-colours.mjs";
import { MOST_VIEWS, wrongEye } from "../../shared/eyes.mjs";

const PLAIN = ["front", "left", "top", "three-quarter"], breath = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
/** what: { views: [name or camera], names: what each row is called }. One row for each view. The same limits as for a plain strip, checked here too. */
export async function viewStrip({ doc, anims }, frames, { views, names }, size) {
	const scene = app.isScene(doc), last = Math.round(doc.comp.length * doc.comp.fps);
	if (doc.stage) throw new Error("a 2D project has no views"); if (!Array.isArray(views) || !views.length || views.length > MOST_VIEWS || !Array.isArray(frames) || !frames.length || frames.length * views.length > 24) throw new Error("these are too many pictures"); if (!Number.isInteger(size) || size < 32 || size > 512) throw new Error("not a size"); if (!frames.every((f) => Number.isInteger(f) && f >= 0 && f <= last)) throw new Error("not a frame");
	for (const v of views) { if (PLAIN.includes(v)) continue; if (v === "camera") { if (!scene || !doc.layers.some((l) => l.kind === "camera")) throw new Error("there is no camera"); continue; } const no = wrongEye(v, doc); if (no) throw new Error(no); }
	const wide = views.map((v) => PLAIN.includes(v) ? size : Math.round(size * 16 / 9)), strip = document.createElement("canvas"), g = strip.getContext("2d"), band = Math.max(12, Math.round(size * .11)); strip.width = Math.max(...wide) * frames.length; strip.height = size * views.length; g.fillStyle = "#2b2b2b"; g.fillRect(0, 0, strip.width, strip.height);
	try {
		await shots.ready(doc);
		for (const [row, view] of views.entries()) {
			const w = wide[row], y = row * size, shoot = shots.camera({ doc, scene, anims }, { w, h: size, view, background: "#2b2b2b", grid: true, shadow: true });
			frames.forEach((f, i) => {
				g.drawImage(shoot(f / doc.comp.fps), 0, 0, w, size, i * w, y, w, size); g.fillStyle = "rgba(0, 0, 0, 0.6)"; g.fillRect(i * w, y + size - band, w, band); g.fillStyle = "#ffffff"; g.font = `600 ${Math.round(band * .75)}px "Segoe UI", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
				g.fillText(size >= 96 ? `${names?.[row] ?? ""} frame ${f}`.trim() : String(f), (i + .5) * w, y + size - band / 2, w - 4); g.fillStyle = "#111111"; if (i) g.fillRect(i * w, y, 1, size); if (row) g.fillRect(i * w, y, w, 1);
			});
			await breath();
		}
	} finally { shots.tidy(); }
	return strip.toDataURL("image/png");
}

const ROOM = 160e6;
/** The whole of it as a GIF that goes round for ever. */
export async function movingGif({ w, h, count, fps, shoot, at, send, check, step }) {
	if (w * h * count > ROOM) throw new Error(`These are ${count} pictures of ${w} × ${h}, too many for a GIF. Give a smaller width and height, fewer pictures a second (fps) or a shorter work area.`);
	const flat = new OffscreenCanvas(w, h), g = flat.getContext("2d", { willReadFrequently: true }), pixels = (i) => { g.drawImage(shoot(at(i)), 0, 0); return g.getImageData(0, 0, w, h).data; }, found = gifColours(), some = Math.min(count, 16), pictures = [];
	for (let k = 0; k < some; k++) { found.see(pixels(some === 1 ? 0 : Math.round(k * (count - 1) / (some - 1)))); await breath(); check(); }
	const colours = found.colours(); for (let i = 0; i < count; i++) { pictures.push(found.numbers(pixels(i))); step(i + 1); await breath(); check(); }
	await send(gif({ w, h, colours, pictures, waits: gifWaits(count, fps) }), null);
}
