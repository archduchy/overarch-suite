// What the tests of the free layout share.
module.exports = (h) => {
	const J = JSON.stringify, D = "__animator.studio.dock", dock = (code) => h.js(`(()=>{const d=${D};return ${code}})()`);
	const shape = () => h.js(`(()=>{const c=n=>n.tabs?n.tabs.join("+"):(n.row?"row":"col")+"("+(n.row??n.col).map(c).join(",")+")";return c(${D}.now().tree)})()`);
	/** The places of what is seen, as the page really has them, and whether they fill the window without a gap or an overlap. */
	const seen = () => h.js(`(()=>{const o={},R=(n)=>{const r=n.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(v=>Math.round(v*10)/10)};for(const [id] of ${D}.known()){const n={view:document.querySelector("#stage"),timeline:document.querySelector("#bottom"),side:document.querySelector("#side")}[id]??document.querySelector('.dock-host[data-dock-panel="'+id+'"],.dock-panel[data-dock-panel="'+id+'"]');if(n&&n.offsetParent!==null&&n.offsetWidth)o[id]=R(n)}return o})()`);
	const centre = (sel) => h.js(`(()=>{const n=[...document.querySelectorAll(${J(sel)})].find(n=>n.offsetParent!==null&&n.offsetHeight);if(!n)return null;n.scrollIntoView({block:"nearest",inline:"nearest"});const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`), tab = (id) => centre(`[data-tab="${id}"]`);
	/** Where a whole group is taken: the free end of its strip of tabs, or the small grip over a panel without one. */
	const grip = async (id) => { const s = await h.js(`(()=>{const s=[...document.querySelectorAll('.dock-strip')].find(n=>n.offsetParent!==null&&n.querySelector('[data-tab="${id}"]'));if(!s)return null;const r=s.getBoundingClientRect(),x=[...s.children].map(t=>t.getBoundingClientRect()).flatMap(t=>[t.left,t.right]),e=[r.left,...x,r.right];let k=null;for(let i=0;i<e.length;i+=2)if(e[i+1]-e[i]>20&&(!k||e[i+1]-e[i]>k[1]-k[0]))k=[e[i],e[i+1]];return k&&[(k[0]+k[1])/2,r.top+r.height/2]})()`); if (s) return s; const i = await h.js(`${D}.solved().groups.findIndex(g=>g.on===${J(id)})`); return h.js(`(()=>{const n=[...document.querySelectorAll(".dock-grip")][${i}],r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`); };
	/** A spot in a panel: parts of its width and height, or pixels from an edge when over 1. */
	const spot = async (id, fx, fy) => { const [x, y, w, t] = (await seen())[id]; return [x + (Math.abs(fx) <= 1 ? w * fx : fx < 0 ? w + fx : fx), y + (Math.abs(fy) <= 1 ? t * fy : fy < 0 ? t + fy : fy)]; };
	const drag = async (from, to, o = {}) => { await h.drag(from, to, { steps: 6, ...o }); await h.nap(120); };
	/** Nothing counts as changed: the workspace is as it was saved. */
	const start = () => h.js(`(()=>{const e=${D}.entry();return e.active==="Standard"&&e.changed.Standard===undefined})()`);
	const reset = async () => { await h.js(`(()=>{const d=${D};d.use("Standard");d.reset()})()`); await h.nap(120); };
	return { D, dock, shape, seen, centre, tab, grip, spot, drag, reset, start };
};
