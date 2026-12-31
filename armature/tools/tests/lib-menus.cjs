// For menu-outlines and menu-panels: what of menus is painted, frame by frame (`panels`, `watch`, `seen`), and opening and closing them.
const J = JSON.stringify, NAMES = ["File", "Edit", "Composition", "Layer", "Effect", "Animation", "View", "Window", "Help"];
module.exports = async (h) => {
	const L = require("./lib.cjs")(h), { attempt } = L;
	// What of menus is painted in a frame: the rects of all that has a ground, a shadow, an edge or a blur, cut to its clip-path; those that lie on one another are one panel.
	await h.js(`(()=>{
		const paints=(c)=>c.boxShadow!=="none"||c.backdropFilter!=="none"||c.outlineStyle!=="none"&&parseFloat(c.outlineWidth)>0||parseFloat(c.borderTopWidth)>0&&c.borderTopStyle!=="none"||c.backgroundImage!=="none"||!/(, 0\\)|transparent)$/.test(c.backgroundColor);
		const cut=(r,p)=>{const m=/^inset\\(([^)]*?)(?: round .*)?\\)$/.exec(p);if(!m)return r;const v=m[1].split(" ").map(parseFloat),[t,ri=t,b=t,l=ri]=v;return{left:r.left+l,top:r.top+t,right:r.right-ri,bottom:r.bottom-b}};
		window.__panels=()=>{
			const known=".chrome,.scroller,.toasts,.modal,.modal-ghost,script,#menus",roots=[...document.querySelector("#menus").children,...[...document.body.children].filter(n=>!n.matches(known))],out=[];
			for(const n of roots){
				const c=getComputedStyle(n);if(c.display==="none"||c.visibility!=="visible"||Number(c.opacity)<.01||c.position!=="fixed")continue;
				if(!paints(c)&&!["::before","::after"].some(p=>{const q=getComputedStyle(n,p);return q.content!=="none"&&q.content!=="normal"&&paints(q)}))continue;
				const r=cut(n.getBoundingClientRect(),c.clipPath);if(r.right-r.left<3||r.bottom-r.top<3)continue;
				const it={what:n.dataset.menuList??n.dataset.sub??n.className,r:[r.left,r.top,r.right,r.bottom].map(Math.round)},same=out.find(o=>o.r.every((v,i)=>Math.abs(v-it.r[i])<=3));
				if(same)same.what+=" + "+it.what;else out.push(it);
			}
			return out};
		window.__watch=()=>{const rec=window.__rec=[],t0=performance.now(),me=window.__me={};const f=()=>{if(window.__me!==me)return;const p=__panels();rec.push([Math.round(performance.now()-t0),p]);requestAnimationFrame(f)};requestAnimationFrame(f)};
		window.__seen=()=>{window.__me=null;const many=__rec.filter(([,p])=>p.length>1);return{frames:__rec.length,many:many.length,from:many[0]?.[0],to:many.at(-1)?.[0],first:many[0]?.[1]}};
	})()`);
	const title = (n) => h.js(`(()=>{const r=document.querySelector('[data-menu="${n}"]').getBoundingClientRect();return[(r.left+r.right)/2,(r.top+r.bottom)/2]})()`);
	const open = () => h.js(`document.querySelector(".menu-title.open")?.dataset.menu??null`), panels = () => h.js("__panels()");
	const at = Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await title(n)])));
	const press = async (n) => { await h.mouse("mouseMoved", ...at[n]); await h.mouse("mousePressed", ...at[n], { count: 1 }); await h.mouse("mouseReleased", ...at[n], { count: 1 }); };
	const shut = async () => { for (let i = 0; i < 4 && await open(); i++) await h.key("Escape"); await h.settled(); await h.nap(60); };
	const watch = () => h.js("(__watch(),0)"), seen = async (ms) => { await h.nap(ms); return h.js("__seen()"); };
	const SLOW = 620, FAST = 90, AFTER = 700;
	return { J, NAMES, L, attempt, open, panels, at, press, shut, watch, seen, SLOW, FAST, AFTER };
};
