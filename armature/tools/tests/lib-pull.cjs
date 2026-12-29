// Helpers for the tests of the dots at the ends of limbs (studio/pull.js), and numbers for turns.
module.exports = (h) => {
	const S = require("./lib-studio.cjs")(h), J = JSON.stringify, V = {
		add: (a, b, k = 1) => a.map((v, i) => v + b[i] * k), sub: (a, b) => a.map((v, i) => v - b[i]), dot: (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), len: (a) => Math.hypot(...a), unit: (a) => { const n = Math.hypot(...a); return a.map((v) => v / n); },
		cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
		/** The angle in degrees between two directions; between two turns given row by row. */
		between: (a, b) => Math.atan2(V.len(V.cross(a, b)), V.dot(a, b)) * 180 / Math.PI, turned: (a, b) => { const t = (V.dot(a, b) - 1) / 2, s = Math.hypot(...a.map((v, i) => v - b[i])) / Math.sqrt(8); return (t > .5 ? 2 * Math.asin(Math.min(1, s)) : Math.acos(Math.max(-1, t))) * 180 / Math.PI; }
	};
	const dots = () => h.js("__animator.studio.pulls.dots()"), dot = async (id) => (await dots()).find((d) => d.id === id) ?? null, cf = (n) => h.js(`__animator.partCF(${J(n)})`);
	const steps = () => h.store("return s.current().past.length"), eye = (position, poi = [0, 3, 0], zoom) => h.js(`(()=>{const c=__animator.camera;c.set({...c.values(),orientation:[0,0,0],rotation:[0,0,0],poi:${J(poi)},position:${J(position)}${zoom ? `,zoom:${zoom}` : ""}})})()`);
	/** Drag the dot `id` over these points of the screen, given from where it is; `each` runs after every step. */
	const drag = async (id, points, { n = 12, each, hold = false, gap = 0 } = {}) => {
		const d = await dot(id); if (!d) throw new Error(`no dot ${id}: ${J((await dots()).map((x) => x.id))}`); let [x, y] = [d.x, d.y];
		await h.mouse("mouseMoved", x, y); await h.nap(30); await h.mouse("mousePressed", x, y); await h.nap(20);
		for (const p of points) { const to = [d.x + p[0], d.y + p[1]], from = [x, y]; for (let i = 1; i <= n; i++) { x = from[0] + (to[0] - from[0]) * i / n; y = from[1] + (to[1] - from[1]) * i / n; await h.mouse("mouseMoved", x, y, { down: true }); if (gap) await h.nap(gap); if (each) await each([x, y]); } }
		if (!hold) { await h.mouse("mouseReleased", x, y); await h.nap(60); } return { from: [d.x, d.y], at: [x, y] };
	};
	/** The point of the world under a point of the screen, in the plane through p that faces the eye. */
	const under = (x, y, p) => h.js(`(async()=>{const {app,THREE}=await import("./studio/app.js"),e=app.viewport.eye(),r=document.querySelector("#viewport canvas").getBoundingClientRect(),c=new THREE.PerspectiveCamera(e.fov,r.width/r.height,.1,1e3);c.matrixAutoUpdate=false;c.matrix.copy(e.matrix);c.updateMatrixWorld(true);c.updateProjectionMatrix();const v=new THREE.Vector3((${x}-r.left)/r.width*2-1,1-(${y}-r.top)/r.height*2,.5).unproject(c),o=new THREE.Vector3().setFromMatrixPosition(e.matrix),d=v.sub(o).normalize(),n=new THREE.Vector3(0,0,-1).transformDirection(e.matrix),q=new THREE.Vector3(...${J(p)}),k=q.sub(o).dot(n)/d.dot(n);return [o.x+d.x*k,o.y+d.y*k,o.z+d.z*k]})()`);
	const world = (c, p) => [0, 1, 2].map((i) => c.p[i] + c.r[3 * i] * p[0] + c.r[3 * i + 1] * p[1] + c.r[3 * i + 2] * p[2]);
	/** Where a stiff limb from j, whose end was at h0, should point when the pointer is over w and looks along d; `now`: where its end is. */
	const aimed = (j, h0, w, d, now) => {
		const reach = V.len(V.sub(h0, j)), v = V.sub(w, j), a = V.sub(now, j); if (V.len(v) <= reach) return { off: V.between(a, v), miss: 0 };
		const side = V.unit(V.cross(v, d)), beside = (p) => V.len(V.cross(V.sub(p, w), d)); return { off: Math.abs(90 - V.between(a, side)), miss: (beside(now) - Math.max(0, beside(j) - reach)) / reach, out: V.len(v) / reach };
	};
	return { ...S, aimed, V, dots, dot, cf, steps, eye, drag, under, world };
};
