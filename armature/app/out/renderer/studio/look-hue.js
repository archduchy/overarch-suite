// Hue & Saturation on the graphics card, for look-draw.js: a canvas filter can't do it (its 20 numbers don't bend), and reading the pixels back for the processor takes 14 ms a layer. The same sums as `hued` and `eachPixel` in shared/look.mjs.
const LESS = `#version 300 es
in vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }`;
const SUMS = `#version 300 es
precision highp float; precision highp int; uniform highp sampler2D from; uniform int high; uniform float turn, times; out vec4 to;
vec3 whole(vec3 v) { return floor(v * 255. + .5) / 255.; }
void main() {
	vec4 p = texelFetch(from, ivec2(int(gl_FragCoord.x), high - 1 - int(gl_FragCoord.y)), 0); if (p.a <= 0.) { to = vec4(0.); return; }
	vec3 v = whole(min(p.rgb / p.a, 1.)); float hi = max(v.r, max(v.g, v.b)), lo = min(v.r, min(v.g, v.b)), l = (hi + lo) / 2., d = hi - lo;
	if (d > 0.) {
		float c = min(1. - abs(2. * l - 1.), d * times), h = mod((hi == v.r ? (v.g - v.b) / d : hi == v.g ? (v.b - v.r) / d + 2. : (v.r - v.g) / d + 4.) + turn + 12., 6.), x = c * (1. - abs(mod(h, 2.) - 1.)), m = l - c / 2.; int s = int(h);
		v = whole((s == 0 ? vec3(c, x, 0.) : s == 1 ? vec3(x, c, 0.) : s == 2 ? vec3(0., c, x) : s == 3 ? vec3(0., x, c) : s == 4 ? vec3(x, 0., c) : vec3(c, 0., x)) + m);
	}
	to = vec4(whole(v * p.a), p.a); // rounded here: a card may be off by more than half a step when it stores
}`;
let card = null; // { gl, high, turn, times }; false: this PC's graphics card can't, or only slower than the processor
function start() {
	const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true }); if (!gl) return false;
	const p = gl.createProgram(); for (const [kind, text] of [[gl.VERTEX_SHADER, LESS], [gl.FRAGMENT_SHADER, SUMS]]) { const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); } gl.bindAttribLocation(p, 0, "at"); gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (gl.isContextLost()) return null; console.error(`Hue & Saturation doesn't run on the graphics card, the processor does it: ${gl.getProgramInfoLog(p)}`); return false; }
	gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
	gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
	const at = (name) => gl.getUniformLocation(p, name); return { gl, high: at("high"), turn: at("turn"), times: at("times") };
}
/** Draws the upper left w × h of one board onto another with its colours turned. false: not done, the processor has to. */
export function hueOnCard(from, to, w, h, { turn, times }) {
	if (card?.gl?.isContextLost()) card = null; card ??= start(); if (!card) return false; const { gl } = card, c = gl.canvas;
	if (c.width < w || c.height < h) { c.width = Math.max(w, c.width); c.height = Math.max(h, c.height); }
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, from.canvas); gl.viewport(0, 0, c.width, c.height); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, c.height - h, w, h);
	gl.uniform1i(card.high, c.height); gl.uniform1f(card.turn, turn); gl.uniform1f(card.times, times); gl.drawArrays(gl.TRIANGLES, 0, 3); if (gl.isContextLost()) { card = null; return false; }
	to.globalCompositeOperation = "copy"; to.drawImage(c, 0, 0, w, h, 0, 0, w, h); to.globalCompositeOperation = "source-over"; return true;
}
/** Gives the room on the graphics card back. */
export function forgetHue() { if (card) { const { gl } = card; gl.getExtension("WEBGL_lose_context")?.loseContext(); gl.canvas.width = gl.canvas.height = 1; } card = null; }
/** For the tests. */
export const hueNow = () => card === null ? "not asked yet" : card ? "card" : "processor";
