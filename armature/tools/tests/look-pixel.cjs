// The look effects in pixel mode (1.2.0): whole pixels in the project's own colours, never a soft edge.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-look.cjs")(h), { check } = h, { attempt, page } = D, C = ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#808080"]; await D.project("Look", 100, 60); await D.start();
	/** The stage as letters after these effects: a = the first colour, "." = nothing. The layer: a 3 x 2 red block at 5, 4. */
	const show = (fx, o = {}) => page(`const C=${J(C)},d=LK.doc(14,10,[LK.drawing("a",[LK.box("#ff0000",5,4,3,2)])],{stage:{pixel:true,colors:C},fx:{a:${J(fx)}},...${J(o)}}),im=LK.get(LK.draw(d)),out=[];for(let y=0;y<10;y++){let s="";for(let x=0;x<14;x++){const p=[...im.data.subarray(4*(y*14+x),4*(y*14+x)+4)],c="#"+p.slice(0,3).map(v=>v.toString(16).padStart(2,"0")).join("");s+=p[3]===0?".":p[3]<255?"~":C.includes(c)?String.fromCharCode(97+C.indexOf(c)):"?"}out.push(s)}return out`);
	const same = (a, b) => a.join("\n") === b.join("\n"), E = "..............";
	await attempt("shapes", async () => {
		check("without one: the block", same(await show([]), [E, E, E, E, ".....ccc......", ".....ccc......", E, E, E, E]));
		let p = await show([["outline", { width: 1, color: "#000000" }]]); check("an outline of 1 is one pixel, without its corners' corners", same(p, [E, E, E, ".....aaa......", "....accca.....", "....accca.....", ".....aaa......", E, E, E]), J(p));
		p = await show([["outline", { width: 2, color: "#0101ee" }]]); check("wider ones are round, in the nearest of the project's colours", same(p, [E, E, "....eeeee.....", "...eeeeeee....", "...eecccee....", "...eecccee....", "...eeeeeee....", "....eeeee.....", E, E]), J(p));
		check("under half its strength it isn't there", same(await show([["outline", { opacity: 49 }]]), await show([])));
		p = await show([["dropShadow", { direction: 135, distance: 2.8, softness: 10, opacity: 50 }]]); check("a shadow is hard, on whole pixels, behind the layer", same(p, [E, E, E, E, ".....ccc......", ".....ccc......", ".......aaa....", ".......aaa....", E, E]), J(p));
		p = await show([["dropShadow", { direction: 90, distance: 4, only: true, color: "#00ff00" }]]); check("shadow only", same(p, [E, E, E, E, ".........ddd..", ".........ddd..", E, E, E, E]), J(p));
		p = await show([["outline", { width: 1, color: "#ffffff" }], ["dropShadow", { direction: 90, distance: 1, color: "#000000" }]]); check("in a stack each works on what came before", p[4] === "....bcccba...." && p[3] === ".....bbba.....", J(p));
		p = await show([["outline", { width: 1 }], ["dropShadow", { direction: 180, distance: 3 }]], { statics: { "a.position.x": 60 } }); check("beside the stage nothing goes wrong", same(p, Array(10).fill(E)), J(p));
		check("blur and glow do nothing, and say why", same(await show([["blur", {}], ["glow", {}]]), await show([])) && await page("return ['blur','glow'].every(k=>L.KINDS[k].pixel===null&&L.KINDS[k].pixelWhy.length>20)"));
	});
	await attempt("colours", async () => {
		const mid = async (fx) => (await show(fx))[4][6]; const r = [await mid([["hueSaturation", { hue: 120 }]]), await mid([["hueSaturation", { saturation: 0 }]]), await mid([["tint", { shading: false, color: "#0000ff" }]]), await mid([["tint", { shading: false, color: "#1010f0" }]]), await mid([["brightnessContrast", { brightness: 0 }]]), await mid([["hueSaturation", { hue: 3 }]])];
		check("a colour becomes the nearest one of the project", r.join("") === "dfeeac", J(r));
		const p = await show([["outline", { width: 1, color: "#00ff00" }], ["hueSaturation", { hue: 120 }]]); check("an outline before it is changed as well", p[4] === "....edddE.....".toLowerCase(), J(p));
	});
	await attempt("moving, pictures, still ones", async () => {
		const n = await page(`const C=${J(C)},d=LK.doc(40,30,[LK.drawing("a",[LK.box("#ff0000",0,0,8,6)])],{stage:{pixel:true,colors:C},statics:{"a.position.x":18.3,"a.position.y":12.7,"a.rotation":33,"a.scale.x":1.4},fx:{a:[["outline",{width:2}],["dropShadow",{}],["glow",{}],["tint",{amount:.4}]]}}),out=[];for(const k of [1,3]){const im=LK.get(LK.draw(d,{zoom:k})),set=new Set();let soft=0;for(let i=0;i<im.data.length;i+=4){const a=im.data[i+3];if(a&&a<255)soft++;if(a)set.add("#"+[0,1,2].map(j=>im.data[i+j].toString(16).padStart(2,"0")).join(""))}out.push([soft,[...set].every(c=>C.includes(c)),set.size])}return out`); check("turned and enlarged: nothing soft, no other colour", n.every(([soft, ok, many]) => soft === 0 && ok && many >= 2), J(n));
		const c = await page(`const C=${J(C)},mk=(w)=>LK.doc(14,10,[LK.drawing("a",A)],{stage:{pixel:true,colors:C},fx:{a:[["outline",{width:w,color:"#000000"}]]}}),A=[LK.box("#ff0000",5,4,3,2)],n=(d)=>LK.get(LK.draw(d)).data.reduce((s,v,i)=>s+(i%4===3&&v?1:0),0);return [n(mk(1)),n(mk(2)),n(mk(1))]`); check("a value that changes is seen though nothing else did", c[0] === c[2] && c[1] > c[0], J(c));
		await D.bring(D.pic("p.png", D.M.png(40, 20, (x) => x < 20 ? [255, 0, 0, 255] : [0, 0, 0, 0]))); const asset = await h.js("__animator.store.doc.layers.find(l=>l.kind==='picture').asset");
		const q = await page(`const C=${J(C)},d=LK.doc(60,40,[LK.picture("p",${J(asset)},40,20)],{stage:{pixel:true,colors:C},statics:{"p.position.x":30,"p.position.y":20},fx:{p:[["outline",{width:3,color:"#000000"}]]}});return LK.at(LK.get(LK.draw(d)),[20,20],[8,20],[6,20],[31,20],[34,20])`); check("a picture gets one too, outside its own box as well", J(q) === "[[255,0,0,255],[0,0,0,255],[0,0,0,0],[0,0,0,255],[0,0,0,0]]", J(q));
	});
	await attempt("limits", async () => {
		const r = await page(`const C=${J(C)},out=[];for(const [w,n] of [[512,1],[512,40]]){const l=Array.from({length:n},(_,i)=>LK.drawing("l"+i,[LK.box("#ff0000",10+i,10,w-60,w-60)])),d=LK.doc(w,w,l,{stage:{pixel:true,colors:C},fx:Object.fromEntries(l.map(x=>[x.id,Array(16).fill(["outline",{width:200}])]))}),t=performance.now();LK.draw(d);const a=performance.now()-t;PX;out.push(Math.round(a));LK.draw(d);out.push(Math.round(performance.now()-t-a))}return out`); h.note("16 outlines of 200, 1 and 40 layers at 512: " + J(r)); check("the largest stage with the most is slow once, not for ever", r[0] < 4000 && r[2] < 12000 && r[1] < 100 && r[3] < 200, J(r));
	});
};
