// Helpers for the tests of the look effects (1.2.0). Projects are made in the page out of plain data and drawn by the app's own `paint`; nothing of them is saved.
const J = JSON.stringify;
module.exports = (h) => {
	const D = require("./lib-pixel.cjs")(h);
	/** window.LK : line, dot, shape (strokes), layer, doc, draw (a doc at t onto a canvas like an export's), get (its bytes). */
	const start = () => h.js(`(async()=>{
		const u=(p)=>import(new URL(p,location.href)),P=await u("studio/flat-paint.js"),L=await u("../shared/look.mjs"),X=await u("../shared/look-pixels.mjs"),K=await u("studio/look-draw.js"),I=await u("studio/flat-ink.js"),PX=await u("../shared/pixel.mjs");
		const cents=(p)=>{let x=0,y=0,o=[];for(let i=0;i<p.length;i+=2){const a=Math.round(p[i]*100),b=Math.round(p[i+1]*100);o.push(a-x,b-y);x=a;y=b}return o.join(" ")};
		const LK=window.LK={P,L,X,K,I,PX,cents,
			line:(color,size,...p)=>({tool:"brush",color,size,points:cents(p)}),dot:(color,size,x,y)=>LK.line(color,size,x,y),
			shape:(color,...p)=>({tool:"fill",color,shape:cents(p)}),box:(color,x,y,w,h)=>LK.shape(color,x,y,x+w,y,x+w,y+h,x,y+h),
			drawing:(id,art,o={})=>({id,kind:"drawing",name:id,parent:null,visible:true,locked:false,cels:[{t:0,art}],...o}),
			picture:(id,asset,w,h,o={})=>({id,kind:"picture",name:id,parent:null,asset,w,h,visible:true,locked:false,...o}),
			doc:(w,h,layers,o={})=>{const d=__animator.store.doc,{fx={},stage={},...r}=o,statics={...r.statics},effects={},tracks={...r.tracks};
				for(const [row,list] of Object.entries(fx))effects[row]=list.map(([kind,v={},more={}],i)=>{const id="fx"+(i+1),e={id,kind,on:true,name:null,...more};for(const p of L.kindOf(kind)?.params??[]){const x=v[p.name]??p.first;if(!p.keys)e[p.name]=x;else if(Array.isArray(x))tracks[L.rowOf(row,id,p.name)]=x.map(([t,y])=>({t,v:y,inInterp:"linear",outInterp:"linear"}));else statics[L.rowOf(row,id,p.name)]=x}return e});
				return {schema:1,kind:"draw",meta:d.meta,comp:{fps:30,length:2,loop:false,workArea:[0,2]},stage:{width:w,height:h,background:null,pixel:false,...stage},layers,markers:[],...r,tracks,statics,...Object.keys(effects).length?{effects}:{}}},
			draw:(d,o={})=>{const k=o.zoom??1,w=o.w??Math.round(d.stage.width*k),h=o.h??Math.round(d.stage.height*k),c=new OffscreenCanvas(w,h),g=c.getContext("2d");P.paint(g,d,o.t??0,o.base??[k,0,0,k,0,0],o.paint??{});return c},
			get:(c)=>c.getContext("2d").getImageData(0,0,c.width,c.height),
			at:(im,...pts)=>pts.map(([x,y])=>[...im.data.subarray(4*(y*im.width+x),4*(y*im.width+x)+4)]),
			/** Largest difference of two pictures, seen on white and on black (what lies under alpha 0 doesn't count), and how many pixels differ by more than e. */
			diff:(a,b,e=2)=>{let most=0,n=0,at=null;for(let i=0;i<a.data.length;i+=4){const p=a.data[i+3],q=b.data[i+3];let d=Math.abs(p-q);for(let k=0;k<3;k++)d=Math.max(d,Math.abs(a.data[i+k]*p-b.data[i+k]*q)/255);if(d>most){most=d;at=[i/4%a.width,Math.floor(i/4/a.width)]}if(d>e)n++}return {most:+most.toFixed(2),n,at,same:a.width===b.width&&a.height===b.height}},
			url:async(c)=>{const b=await c.convertToBlob({type:"image/png"});return new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b)})}};
		// a figure with thick and thin lines, a filled head and an open ring; about 200 x 260 round 0, 0
		LK.figure=(k=1)=>[LK.dot("#f2c9a0",80*k,0,-80*k),LK.line("#3a6ea5",44*k,0,-20*k,0,40*k),LK.line("#3a6ea5",16*k,-16*k,-28*k,-70*k,20*k),LK.line("#3a6ea5",16*k,16*k,-28*k,72*k,-50*k),LK.line("#5a3a2a",20*k,-10*k,50*k,-34*k,116*k),LK.line("#5a3a2a",20*k,10*k,50*k,36*k,116*k),LK.line("#222222",2*k,-30*k,-116*k,-50*k,-140*k),LK.line("#222222",2*k,0,-120*k,0,-146*k),LK.line("#222222",2*k,30*k,-116*k,48*k,-140*k),LK.dot("#222222",8*k,-14*k,-84*k),LK.dot("#222222",8*k,14*k,-84*k),LK.line("#c0392b",4*k,-14*k,-62*k,0,-56*k,14*k,-62*k)];
		return true})()`);
	/** Runs code in the page with LK at hand. */
	const page = (code) => h.js(`(async()=>{const {P,L,X,K,I,PX}=LK;${code}})()`);
	/** Writes a canvas the code gives as a picture into the run's folder. */
	const picture = async (name, code) => { const u = await page(`return LK.url(await(async()=>{${code}})())`), f = h.path.join(process.env.R6T_OUT, name + ".png"); h.fs.writeFileSync(f, Buffer.from(u.split(",")[1], "base64")); return f; };
	return { ...D, start, page, picture };
};
