// Helpers for the tests of working in the 3D view: steps of 15°, F, hiding, the other side, the path.
module.exports = (h) => {
	const L = require("./lib-pull.cjs")(h), J = JSON.stringify;
	/** Where a point of the world is in the window. */
	const px = (p) => h.js(`(async()=>{const {app,THREE}=await import("./studio/app.js"),v=app.viewport.parts(),r=v.canvas.getBoundingClientRect(),q=new THREE.Vector3(...${J(p)}).project(v.camera);return [r.left+(q.x+1)/2*r.width,r.top+(1-q.y)/2*r.height]})()`);
	const sel = () => h.store("return s.selection.layer"), cam = () => h.js("__animator.camera.values()"), hidden = () => h.js("__animator.studio.hiding.ids()"), path = () => h.js("__animator.studio.path.state()");
	const shift = (down) => h.send("Input.dispatchKeyEvent", { type: down ? "rawKeyDown" : "keyUp", modifiers: down ? 8 : 0, key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
	/** A menu entry: { on (can be chosen), checked, keys }, or null. */
	const entry = async (menu, re) => { await h.press(".menu-title,.menubar button,[data-menu]", menu); const r = await h.js(`(()=>{const e=[...document.querySelectorAll(".menu-item")].find(e=>${re}.test(e.textContent));return e?{text:e.textContent,off:e.disabled||e.classList.contains("off")||e.getAttribute("aria-disabled")==="true",checked:e.getAttribute("aria-checked")}:null})()`); await h.key("Escape"); return r; };
	return { ...L, px, sel, cam, hidden, path, shift, entry, J, /** The path is worked out for what is there now: a picture has been drawn since the last change, and no frame waits. */ wait: () => h.until("(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const p=__animator.studio.path.state();return !!p&&p.wait===0})()", 20000) };
};
