"""pixelreview.py - the Review screen of the Art Hub (page part; see pixelmore.py): one animation, the whole window.

It plays the export's own frames (the same strip PNG the cards use) at whole-number zoom, with a time line to drag, a
range that loops, notes on a frame, a range or a box, a mark per round, and views for judging: another round beside,
over or subtracted, the frames before and after, outline, mirror, grid, and what the hub measures in every frame.
Everything drawn over the art is drawn on the screen canvas only; nothing here writes to an export. JS runs in the
page's own script, before the page's first request.

It opens at any time: the Review button at the end of the tabs (Alt+5, the last animation looked at), every card, the
command list. Two ways to be in it: looking (RW.queue is null; Next follows the list as the menus show it) and judging
(RW.queue holds what is left; a mark goes on to the next). What has no frames to play opens with a line that says why.
"""
CSS = r'''
.mrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0}
.mbtn{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:99px;padding:6px 14px;min-height:31px;font:500 13px var(--sans);cursor:pointer;color:var(--ink);white-space:nowrap;background-color:var(--ctl,var(--fill));background-image:var(--lgsheen);box-shadow:var(--ctlsh)}
.mbtn:hover{background-color:var(--ctlh)}.mbtn.on{background:var(--bluefill);color:#fff}
.mbtn.yes.on{background:#15803d}.mbtn.no.on{background:#c9353b}
.newdot{width:8px;height:8px;border-radius:50%;background:var(--blue);flex:none;box-shadow:0 0 8px var(--glow)}
#rv{position:fixed;inset:0;z-index:120;background:var(--canvas);display:grid;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr) 330px;gap:0 14px;padding:10px 16px 12px;color:var(--ink)}
body.chrome #rv{top:42px}
#rv[hidden]{display:none}#rv[hidden].closing{display:grid;pointer-events:none}
.rvtop{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-bottom:10px}
.rvtop h2{font:700 20px/1.2 var(--disp);letter-spacing:-.01em;margin:0 6px 0 2px}.rvtop .sp{flex:1}
.rvtop .charbtn svg:first-child{width:13px;height:13px;stroke:currentColor}.mbtn .ic{margin:0 -2px}
.rvname{display:inline-flex;align-items:center;gap:8px;max-width:min(280px,60vw);border:0;border-radius:99px;padding:3px 12px 4px;color:inherit;font:inherit;letter-spacing:inherit;cursor:pointer;background-color:var(--ctl);background-image:var(--lgsheen);box-shadow:var(--ctlsh);transition:background-color .2s var(--ease)}
.rvname:hover{background-color:var(--ctlh)}.rvname .t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.rvname svg{width:14px;height:14px;stroke:var(--mute)}
.rvmsg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;text-align:center;cursor:default}.rvmsg[hidden]{display:none}
.rvmsg b{font:700 18px/1.3 var(--disp);overflow-wrap:anywhere}.rvmsg p{margin:0;max-width:460px;color:var(--mute);overflow-wrap:anywhere}.rvmsg video{min-height:0;max-width:100%;border-radius:12px;image-rendering:pixelated}
.rvbot[inert]{opacity:.4}#rv [hidden]{display:none!important}
.rvstage{position:relative;min-height:0;border-radius:var(--r);overflow:hidden;background:var(--soft);box-shadow:var(--shadow);touch-action:none}
.rvstage canvas.main{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}.rvstage.box canvas.main,.rvstage.look canvas.main{cursor:crosshair}.rvstage.drag canvas.main{cursor:grabbing}
.rvstage .map{position:absolute;right:10px;bottom:10px;border-radius:8px;background:var(--card);box-shadow:var(--shadow);image-rendering:pixelated;cursor:pointer}
.rvstage .hint{position:absolute;left:10px;bottom:10px;padding:4px 10px;border-radius:99px;background:var(--pop);color:var(--ink);font-size:12px;font-variant-numeric:tabular-nums;pointer-events:none;display:flex;align-items:center;gap:6px}.rvstage .hint:empty{display:none}
.rvstage .hint i{width:12px;height:12px;border-radius:3px;box-shadow:0 0 0 1px var(--tagline)}
.rvside{min-height:0;display:flex;flex-direction:column;gap:10px;background:var(--card);border-radius:var(--r);box-shadow:var(--shadow);padding:12px 14px}
.rvside .seg2{align-self:stretch}.rvside .seg2 button{flex:1;padding:4px 6px}
.rvpane{flex:1;min-height:0;margin:-4px;padding:4px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:8px;font-size:13px}
.rvpane textarea{width:100%;box-sizing:border-box;min-height:64px;resize:vertical;border:0;border-radius:14px;background-color:var(--ctl);box-shadow:var(--ctlsh);color:var(--ink);font:13px/1.5 var(--sans);padding:7px 12px}
.rvwhy{display:flex;flex-wrap:wrap;gap:5px}
.rvnote,.rvrow{border:1px solid var(--line);border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:5px}
.rvnote.closed{opacity:.6}.rvnote.at{border-color:var(--blue)}.card.anim.chosen{box-shadow:0 0 0 2px var(--blue)}body.choosing .oaplay:not(#chobar){display:none}.menuspot{position:fixed;width:1px;height:1px;pointer-events:none}.rvnote .go{border:0;background:none;color:var(--ink);font:600 13px var(--sans);padding:0;cursor:pointer;text-align:left}.rvnote .go:hover{color:var(--ink2)}
.rvnote .ans{border-left:2px solid var(--tagline);padding-left:8px;color:var(--ink2)}
.rvrow{flex-direction:row;align-items:center;gap:9px;width:100%;background:none;color:var(--ink);font:13px var(--sans);text-align:left}button.rvrow{cursor:pointer}button.rvrow:hover{background:var(--soft)}
.rvrow .d{width:9px;height:9px;border-radius:50%;flex:none;background:var(--okfg)}.rvrow.bad .d{background:var(--badfg)}.rvrow.warn .d{background:var(--warnfg)}.rvrow.info .d{background:var(--mute)}
.rvrow small{color:var(--mute);display:block}
.rvpal{display:flex;flex-wrap:wrap;gap:4px}.rvpal button{width:22px;height:22px;border:0;border-radius:6px;padding:0;cursor:pointer;box-shadow:inset 0 0 0 1px var(--tagline)}.rvpal button.on{outline:2px solid var(--blue);outline-offset:1px}.rvpal button.none{opacity:.3}
.rvbot{grid-column:1/-1;padding-top:10px;display:flex;flex-direction:column;gap:8px;min-width:0}
.rvstage canvas.main{outline:0}.rvgo{display:flex;align-items:center;gap:8px;margin-left:auto}:root:has(:is(#rv,#st):not([hidden])) #toasts{top:var(--mt);right:var(--mr)}:root:has(:is(#rv,#st):not([hidden])) .toast{pointer-events:none;max-width:min(420px,var(--mw))}.rvbot .ctl{margin:0}.rvbot .mbtn{padding:3px 8px;min-height:24px;font-size:12px}.rvbot .ctl .rd.fr{margin:0 4px;min-width:92px;white-space:nowrap}.rvbot .ctl .sepr{width:1px;height:16px;background:var(--line);margin:0 2px}
.rvwhat{margin:-8px 2px -6px;font-size:12px;line-height:14px}#rvtl{width:100%;height:50px;display:block;border-radius:10px;background:var(--soft);cursor:pointer;touch-action:none}
.rvfs{overflow-x:auto;border-radius:10px;background:var(--soft)}.rvfs canvas{display:block;cursor:pointer}
@media (max-width:1240px){.rvtop [data-rv=cmp] .k{font-size:0}.rvtop [data-rv=cmp] .k::after{content:'vs';font-size:13px}.rvtop{gap:6px}.rvtop h2{font-size:17px}}
@media (min-width:1101px) and (max-width:1240px){.rvgo .qn{display:none}}
@media (max-width:900px){.rvbot .lg{display:none}#rv{grid-template-columns:minmax(0,1fr) 270px}}
'''

JS = r'''
/* ================= pixelreview.py: the Review screen ================= */
const MORE={s:{notes:[],marks:{},seen:{},pins:[],archive:[],chains:[],sent:{},reasons:[],builds:[],log:[]},quiet:false,all:[]};
const akey=a=>a.where+'/'+a.name,marksOf=a=>MORE.s.marks[akey(a)]||{},markOf=a=>(marksOf(a)[a.v]||{}).mark||'',notesOf=(a,all)=>MORE.s.notes.filter(n=>n.anim===akey(a)&&(all||n.status==='open')),
 isNew=a=>MORE.s.seen[akey(a)]!==a.v,playable=a=>!!(a&&a.links&&a.links.some(l=>/\.(gif|webp)$/i.test(l.name)));
async function moreApi(p,b){const r=await api('/api/more/'+p,b||{});if(r.more){MORE.s=r.more;if(last)last.more=r.more;MORE.paint()}return r}
const tryDo=async(f,why)=>{try{return await f()}catch(e){toast(why||'That did not work',e.message,'error');return null}};
/* the hooks the page calls */
MORE.on={before:[],after:[],paint:[],leave:[],close:[]};
MORE.before=s=>{if(s.more)MORE.s=s.more;MORE.all=s.animations.concat(s.tests||[]);MORE.on.before.forEach(f=>f(s))};
MORE.after=s=>{MORE.on.after.forEach(f=>f(s));MORE.paint()};
MORE.paint=()=>{document.querySelectorAll('.card.anim').forEach(paintRow);if(RW.on)rvStore();MORE.on.paint.forEach(f=>f())};
MORE.leave=()=>{if(RW.on)rvClose(true);MORE.on.leave.forEach(f=>f())};MORE.list=(k,x)=>x;MORE.hit=()=>true;MORE.none=()=>'';MORE.req=()=>{};MORE.build=()=>null;MORE.pick=()=>{};MORE.unpick=()=>{};
MORE.card=(el,a)=>{el._a=a;const row=h('div',{class:'mrow'});el.querySelector('.chead').after(row);paintRow(el)};
const DOTS={approved:['ok','Approved'],rejected:['bad','Rejected']},toJudge=a=>!a.test&&playable(a)&&!markOf(a)&&!MORE.s.archive.includes(akey(a));
function paintRow(el){const a=el._a,row=el.querySelector('.mrow');if(!a||!row)return;const m=markOf(a),n=notesOf(a).length,an=notesOf(a).filter(x=>x.answer).length,nw=isNew(a),pin=MORE.s.pins.includes(akey(a)),
  sig=JSON.stringify([m,toJudge(a),n,an,nw,pin,playable(a),MORE.extra?MORE.extra(a).map(x=>x.sig):0]);if(row.dataset.sig===sig)return;row.dataset.sig=sig;const act=row.contains(document.activeElement);
 row.replaceChildren(...[h('button',{class:'mbtn rvopen',type:'button',title:'Open it large: notes, marks, compare, checks (Enter)',onclick:e=>{e.stopPropagation();rvOpen(a)}},nw?h('span',{class:'newdot'}):null,'Review'),
  m?h('span',{class:'tag '+DOTS[m][0]},DOTS[m][1]):toJudge(a)?h('span',{class:'tag warn',title:'Approve or reject it in Review, or with a right click'},'Not judged'):null,n?h('span',{class:'tag',title:'Open notes on this animation'},`${n} note${n===1?'':'s'}`+(an?` \u00b7 ${an} answered`:'')):null,nw?h('span',{class:'mute small',title:'You have not opened this render yet'},'new'):null,...(MORE.extra?MORE.extra(a).map(x=>x.el):[])].filter(Boolean));
 if(act){const b=row.querySelector('button');if(b)b.focus({preventScroll:true})}}

/* ---- frames: every frame of an export, from its strip. A frame here is a real one (n of them, each with its time), also where the file stored one for several */
const RVC=new Map();
function loadMedia(m){const k=m.id+':'+m.v;if(RVC.has(k)){const p=RVC.get(k);RVC.delete(k);RVC.set(k,p);return p}
 const p=(async()=>{let d=m.lazy?null:m.pdurs,pu=m.lazy?0:m.punit;   /* an old round's sheet counts every frame, its file keeps one for equal neighbours: the file's own times count */
  if(!d){try{d=(await api('/durs/'+m.id)).durs}catch(e){oaNote('the times of '+m.name,e);d=[]}if(d.length>1&&m.frames&&m.ms&&d.length<m.frames)pu=m.ms/m.frames}
  if(!d||!d.length)d=[m.ms||1000];const r=await fetch(`/strip/${m.id}?w=${m.w}&h=${m.h}&v=${m.v}`);if(!r.ok)throw Error('The frames of this export could not be read.');
  const bm=await createImageBitmap(await r.blob()),cols=Math.min(d.length,8);if(bm.width!==cols*m.w||bm.height!==Math.ceil(d.length/8)*m.h)throw Error('The frames of this export do not match its size.');
  const map=[],dur=[];d.forEach((x,i)=>{const c=pu?Math.max(1,Math.round(x/pu)):1;for(let j=0;j<c;j++){map.push(i);dur.push(x/c)}});
  const at=[0];dur.forEach((x,i)=>at.push(at[i]+x));return{m,bm,cols,n:map.length,map,dur,at,total:at[map.length],w:m.w,h:m.h}})();
 RVC.set(k,p);p.catch(()=>RVC.delete(k));while(RVC.size>5){const o=RVC.keys().next().value,q=RVC.get(o);RVC.delete(o);q.then(async M=>{const used=()=>M===RW.A||M===RW.B||MORE.keep&&MORE.keep.has(M);if(used())return;await Promise.allSettled([M.an,M.cmp]);if(!used())M.bm.close()},()=>{}).catch(e=>oaNote('a kept strip',e))}return p}
const frameAt=(M,ms)=>{let i=0;while(i+1<M.n&&M.at[i+1]<=ms+.5)i++;return i},midOf=(M,f)=>M.at[f]+M.dur[f]/2;
function cv(w,h_,read){const c=document.createElement('canvas');c.width=Math.max(1,w);c.height=Math.max(1,h_);const x=c.getContext('2d',read?{willReadFrequently:true}:undefined);x.imageSmoothingEnabled=false;c.x=x;return c}
function blit(x,M,f,dx,dy,k){const i=M.map[f];k=k||1;x.drawImage(M.bm,(i%M.cols)*M.w,Math.floor(i/M.cols)*M.h,M.w,M.h,dx||0,dy||0,Math.max(1,Math.floor(M.w/k)),Math.max(1,Math.floor(M.h/k)))}
/* the pixels of a frame as one 32-bit number each (0xAABBGGRR), fully clear ones as 0 */
const PIX=cv(1,1,true);
function pixels(M,f,w,h_){w=w||M.w;h_=h_||M.h;if(PIX.width!==w||PIX.height!==h_){PIX.width=w;PIX.height=h_}PIX.x.clearRect(0,0,w,h_);blit(PIX.x,M,f,Math.round((w-M.w)/2),h_-M.h);   /* another canvas size: feet on the same line, centred */
 const d=new Uint32Array(PIX.x.getImageData(0,0,w,h_).data.buffer);for(let i=0;i<d.length;i++)if(!(d[i]>>>24))d[i]=0;return d}
function differ(a,b,w){let n=0,x0=1e9,y0=1e9,x1=-1,y1=-1;for(let i=0;i<a.length;i++)if(a[i]!==b[i]){n++;const x=i%w,y=(i-x)/w;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}return{n,box:n?[x0,y0,x1-x0+1,y1-y0+1]:null}}
const breath=()=>new Promise(r=>setTimeout(r,0)),hex=c=>'#'+[c&255,c>>8&255,c>>16&255].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase(),toC=p=>(255<<24|p[2]<<16|p[1]<<8|p[0])>>>0;
/* what the hub measures in every frame, a few frames at a time so nothing stops: change to the frame before, half-clear pixels, art on the canvas edge, colours */
function analyse(M){if(M.an)return M.an;return M.an=(async()=>{const W=M.w,H=M.h,o={move:[0],semi:[],edge:[],cols:new Map(),loop:null};let prev=null,first=null;
 for(let f=0;f<M.n;f++){if(f&&M.map[f]===M.map[f-1]){o.move.push(0);continue}const d=pixels(M,f);let semi=0,sx=0,edge=0,ex=0,last=0;const seen=new Set();
  for(let i=0;i<d.length;i++){const c=d[i];if(!c)continue;const al=c>>>24;if(al<255){if(!semi)sx=i;semi++}const x=i%W;if(x===0||x===W-1||i<W||i>=d.length-W){if(!edge)ex=i;edge++}if(c!==last&&al===255){last=c;seen.add(c)}}
  if(semi)o.semi.push([f,semi,sx]);if(edge)o.edge.push([f,edge,ex]);for(const c of seen){const k=c>>>0,e=o.cols.get(k);if(e)e.n++;else o.cols.set(k,{n:1,f})}
  if(prev)o.move.push(differ(prev,d,W).n);prev=d;if(!first)first=d;if(f%4===3)await breath()}
 if(M.n>1)o.loop=differ(prev,first,W);
 o.holds=[];for(let f=1,s=0;f<=M.n;f++)if(f===M.n||o.move[f]){if(f-s>1)o.holds.push([s,f-1]);s=f}
 const mv=o.move.filter(x=>x).sort((a,b)=>a-b);o.mid=mv.length?mv[mv.length>>1]:0;o.max=mv.length?mv[mv.length-1]:0;return o})()}
/* how many pixels differ from the other round in every frame, at the same moment */
function compareAll(A,B){return A.cmp=B.cmp=Promise.allSettled([A.cmp,B.cmp]).then(()=>compareNow(A,B))}   /* what is being measured is not thrown away meanwhile (loadMedia) */
async function compareNow(A,B){const W=Math.max(A.w,B.w),H=Math.max(A.h,B.h),out=[];for(let f=0;f<A.n;f++){out.push(differ(pixels(A,f,W,H),pixels(B,frameAt(B,midOf(A,f)),W,H),W).n);if(f%4===3)await breath()}return out}

/* ---- the screen */
const RW={on:false,a:null,ver:'',part:'',A:null,B:null,cmp:'',mode:'one',f:0,acc:0,last:0,play:true,sp:1,once:false,dir:'fwd',turn:1,note:null,ruler:null,pull:null,in:null,out:null,z:0,cx:0,cy:0,mirror:false,sil:false,onion:false,grid:false,strip:false,bg:'theme',tool:'',box:null,why:new Set(),draft:'',tab:'notes',split:.5,peek:false,spot:null,only:null,queue:null,inside:false,msg:null,arm:null,fresh:false,qch:'',stepT:-1e9,raf:0,tok:0};
const rvRound=()=>RW.ver&&(RW.a.versions||[]).find(v=>v.key===RW.ver)||(RW.a.variants||[]).find(v=>'s:'+v.suffix===RW.ver)||RW.a,rvMedia=()=>{const v=rvRound();return RW.part&&(v.parts||[]).find(p=>p.name===RW.part)||v},
 rvName=k=>k===''?'Current':k,dpr=()=>window.devicePixelRatio||1,rvLo=()=>RW.in==null?0:RW.in,rvHi=()=>RW.out==null?RW.A.n-1:Math.min(RW.out,RW.A.n-1);
let RVE=null;
/* where messages stand while Review or the Stage is open: over the picture's upper right, so no button and no tab lies under them */
function toastAt(root,st){const s=document.documentElement.style;s.setProperty('--mt',px(root.offsetTop+st.offsetTop+10));s.setProperty('--mr',px(innerWidth-root.offsetLeft-st.offsetLeft-st.offsetWidth+10));s.setProperty('--mw',px(st.offsetWidth-20))}
const inFolder={label:'Show in folder',go:()=>tryDo(()=>api('/api/more/show',{}),'Not opened')};   /* exports/, where all that is exported goes */
function rvBuild(){if(RVE)return;const b=(act,label,title,cls)=>h('button',{type:'button','data-rv':act,title,class:cls||null},label),svg=(s,act,title)=>{const e=b(act,'',title);e.innerHTML=s;e.setAttribute('aria-label',title);return e};
 const rv=h('div',{id:'rv',hidden:'',role:'dialog','aria-label':'Review'},
  h('div',{class:'rvtop'},h('button',{class:'pbtn','data-rv':'close',title:'Back to where you were (Esc)'},icon('back'),'Back'),rvCharBtn(),h('h2',{},h('button',{class:'rvname',type:'button','data-rv':'pick','aria-haspopup':'dialog','aria-expanded':'false',title:'Pick another animation (/)'},h('span',{class:'t'}))),h('span',{class:'tag rvst',hidden:''}),h('button',{class:'vbtn','data-rv':'round','aria-haspopup':'menu'},h('span',{class:'k'},'Round'),h('span',{class:'v'}),icon('updown')),h('button',{class:'vbtn','data-rv':'spd','aria-haspopup':'menu',title:'The same animation, exported at another speed'},h('span',{class:'k'},'Speed'),h('span',{class:'v'}),icon('updown')),
   h('button',{class:'vbtn','data-rv':'part','aria-haspopup':'menu'},h('span',{class:'k'},'Part'),h('span',{class:'v'}),icon('updown')),h('button',{class:'vbtn','data-rv':'cmp','aria-haspopup':'menu',title:'Another round to compare with. Hold B to see it in the same place.'},h('span',{class:'k'},'Compare with'),h('span',{class:'v'}),icon('updown')),
   h('div',{class:'seg2',id:'rvmode'},h('i',{class:'lens'}),...[['one','One'],['side','Side by side'],['slide','Slider'],['diff','Difference']].map(([k,l])=>h('button',{'data-mode':k},l))),
   h('div',{class:'rvgo'},h('span',{class:'mute small qn'}),h('button',{class:'mbtn','data-rv':'judge'}),h('button',{class:'mbtn yes','data-rv':'yes',title:'This round is good (A)'},'Approve'),h('button',{class:'mbtn no','data-rv':'no',title:'This round is not good (R)'},'Reject'),h('button',{class:'mbtn','data-rv':'next',title:'Next animation (] or Page Down; [ or Page Up goes back)'},'Next'))),
  h('div',{class:'rvstage'},h('canvas',{class:'main',tabindex:'-1'}),h('canvas',{class:'map',hidden:''}),h('div',{class:'hint'}),h('div',{class:'rvmsg',hidden:''})),
  h('aside',{class:'rvside'},h('div',{class:'seg2',id:'rvtabs'},h('i',{class:'lens'}),...[['notes','Notes'],['checks','Checks'],['cols','Colours'],['round','Round']].map(([k,l])=>h('button',{'data-tab':k},l))),h('div',{class:'rvpane'})),
  h('div',{class:'rvbot'},h('div',{class:'mute small rvwhat'}),h('canvas',{id:'rvtl',title:'Drag to move through the frames. Shift and drag to pick a range that loops. An orange mark is an open note, a green one has an answer.'}),h('div',{class:'rvfs',hidden:''},h('canvas')),
   h('div',{class:'ctl'},svg(PAUSESVG,'play','Play or pause (Space)'),h('span',{class:'sp'},...[.25,.5,1,2].map(v=>h('button',{type:'button','data-rvsp':v,title:`Speed ${v}x`},v+'\u00d7'))),b('back',icon('back'),'One frame back (Left arrow)'),b('fwd',icon('next'),'One frame forward (Right arrow)'),b('once','Play once','Play through once and stop on the last frame (P)'),b('dir',icon('right'),'Plays forwards (D)'),h('span',{class:'rd fr'}),
    h('i',{class:'sepr'}),b('in','Loop from','The range that loops starts at this frame (I)'),b('out','to here','The range that loops ends at this frame (O)'),b('all','Whole','Loop the whole animation again (L)'),
    h('i',{class:'sepr'}),b('zout',icon('minus'),'Smaller (-)'),h('span',{class:'rd zr',style:'margin:0;min-width:26px;text-align:center'}),b('zin',icon('plus'),'Larger (+)'),b('fit','Fit','As large as fits (0)'),
    h('i',{class:'sepr'}),b('onion','Onion skin','The frames before (red) and after (blue) shown faintly while paused (K)'),b('mirror','Mirror','Left and right swapped, view only (M)'),b('sil','Silhouette','The figure in one flat colour (S)'),b('grid','Grid','Pixel grid from 4x up, and the pixel under the pointer (G)'),b('strip','Frames','A row of all frames (F)'),b('bg','Background','What is behind the figure, view only'),
    h('i',{class:'sepr'}),b('draw',icon('edit'),'Edit a copy in Draw, beginning at this frame. The original stays as it is'),b('copyf','Copy frame','This frame as a picture on the clipboard, native size'),b('savef','Export frame','This frame as PNG at the zoom shown, into exports/'),b('sheet',h('span',{},'All frames',h('span',{class:'lg'},' as one picture')),'All frames as one picture: every frame of the loop with its number, as a PNG in exports/'))));
 document.body.append(rv);const q=s=>rv.querySelector(s);q('.rvname').insertAdjacentHTML('beforeend',CHEV);RVE={rv,q,msg:q('.rvmsg'),main:q('canvas.main'),map:q('canvas.map'),hint:q('.hint'),stage:q('.rvstage'),pane:q('.rvpane'),tl:q('#rvtl'),fs:q('.rvfs'),fsc:q('.rvfs canvas')};
 rv.addEventListener('click',rvClick);
 /* a button clicked with the mouse gives the keys back to the picture: Space plays, and does not press Approve once more */
 rv.addEventListener('click',e=>{if(e.detail&&e.target.closest('button')&&RW.on&&!MODALS.length&&!$('#pickmenu,#charmenu,#rvpick')&&!/^(TEXTAREA|INPUT)$/.test((document.activeElement||{}).tagName))RVE.main.focus({preventScroll:true})});
 rvPointer();new ResizeObserver(()=>{if(RW.on){toastAt(rv,RVE.stage);if(RW.fitted&&RW.A){rvFit();rvHead()}else rvSize();rvDirty()}}).observe(RVE.stage)}
/* what stands in for an animation when there is none to show: empty (no animation here), broken (an export that cannot be read), building or failed (no finished round yet), gone (it was here) */
const ghost=(none,name,x)=>Object.assign({id:'',name:name||'',where:'',v:'',links:[],versions:[],variants:[],parts:[],char:'',none},x);
const rvKind=()=>RW.a&&RW.a.test?'tests':'anims',rvList=k=>k==='tests'?testsOf(last,'').flatMap(g=>g.items):animsOf(last,''),   /* what Next and Previous step through: the list as the menus show it */
 rvFirst=k=>rvList(k||'anims')[0]||rvList(k==='tests'?'anims':'tests')[0]||null;
/* the permanent way in: the animation looked at last, or the first one of the chosen character */
function rvEnter(){if(RW.on)return;if(!last)return toast('Still reading the folders. Try again in a moment.');MORE.leave();const k=store.get('rvlast',''),a=MORE.all.find(x=>akey(x)===k);rvOpen(a&&(!ch||a.char===ch)?a:rvFirst(),{enter:true})}
function rvCharBtn(){const b=cb.cloneNode(true);b.removeAttribute('id');b.className='vbtn charbtn';b.type='button';b.dataset.rv='char';const s=b.querySelector('span');s.removeAttribute('id');s.className='v';return b}
function rvOpen(a,o){if(drOn())return drLeave(()=>rvOpen(a,o));o=o||{};a=a||ghost('empty');rvBuild();closePick();if(!o.pick){MORE.unpick();closeCharMenu()}const was=RW.on;if(was)rvKeep();if(!a.none)store.set('rvlast',akey(a));
 Object.assign(RW,{on:true,a,ver:o.ver||'',part:'',f:0,acc:0,last:0,play:true,turn:1,note:null,ruler:null,pull:null,in:null,out:null,box:null,spot:null,only:null,why:new Set(),draft:'',cmp:null,diffs:null,queue:o.queue||(was&&o.keep?RW.queue:null),inside:!!(o.queue&&o.inside),arm:null,fresh:!!o.fresh,qch:o.queue?ch:RW.qch});if(o.fresh)RW.stepT=performance.now();
 const dr=DRAFTS.get(akey(a));if(dr){DRAFTS.delete(akey(a));Object.assign(RW,dr);RW.why=new Set(dr.why)}const c=CHOICE.get(a.id)||{};if(!o.ver&&!o.queue&&!o.cur&&c.ver&&(a.versions||[]).some(v=>v.key===c.ver))RW.ver=c.ver;if(!was)RW.from=document.activeElement;
 if(RVE.rv._fold)RVE.rv._fold();RVE.rv.hidden=false;MORE.quiet=true;for(const v of document.querySelectorAll('.card video'))v.pause();RW.z=0;const vs=a.versions||[];RW.cmp=RW.ver?'':vs.length?vs[0].key:null;if(RW.cmp===null)RW.mode='one';
 RVE.q('.rvname .t').textContent=a.name||'No animation';rvLoad(o);if(!was)rvIn(o.enter?$('#oarv'):RW.from);if(!(o.pick&&$('#rvpick')))RVE.main.focus({preventScroll:true})}
/* a render counts as seen once it could be looked at */
function rvSeen(){const a=RW.a;if(!RW.ver&&isNew(a))tryDo(()=>moreApi('seen',{anim:akey(a)}))}
/* it grows out of the button that opened it (Alt+5: the Review button) and squeezes back into it, as Keystone's reader */
function rvIn(b){openOut(RVE.rv,b&&b.tagName==='BUTTON'?rectOf(b):null)}
/* a note being typed survives a build that moves the files, and going to another animation */
const DRAFTS=new Map();function rvKeep(){if(RW.a&&(RW.draft||RW.why.size||RW.box))DRAFTS.set(akey(RW.a),{draft:RW.draft,why:[...RW.why],box:RW.box})}
function rvClose(leave){if(!RW.on)return;rvKeep();MORE.unpick();closeCharMenu();rvMsg(null);RW.on=false;MORE.on.close.forEach(f=>f());RW.queue=null;RVE.rv.hidden=true;RVE.main.blur();closePick();MORE.quiet=false;for(const v of document.querySelectorAll('.card video'))applyVis(v);kick();const a=RW.a,f=RW.from,c=[...document.querySelectorAll('.view.on .card.anim')].find(e=>e._a&&e._a.id===a.id),t=f&&f.id==='oarv'?f:c&&c.querySelector('.rvopen')||f;if(t&&t.isConnected)t.focus({preventScroll:true});foldScreen(RVE.rv,rectOf(t),leave===true)}
/* the line in the middle of the stage when there are no frames: a title, why, and the video if that is all there is */
function rvMsg(title,text,src){if(!title&&!RW.msg)return;const m=RVE.msg;RW.msg=title?{title,text,video:!!src}:null;m.hidden=!title;if(!title){m.replaceChildren();return}RW.A=RW.B=null;RW.label='';
 let v=null;if(src){v=h('video',{src,loop:'',autoplay:'',playsinline:'',style:RW.a.w?`width:${RW.a.w*zoom}px`:null});v.muted=true;oaPlay(v)}m.replaceChildren(...[v,h('b',{},title),h('p',{},text)].filter(Boolean));rvHead();rvPane();rvDirty()}
const allAway=()=>last.animations.some(a=>!ch||a.char===ch);   /* asked when the list is empty: are there any, put away? */
function rvGhost(){const a=RW.a,n=a.name,t=a.text?' '+a.text:'';if(a.none==='empty')allAway()?rvMsg(`Every animation${ch?' of '+ch:''} is put away`,'Pick one with the name button at the top: View \u203a Show put away brings them back.'):ch&&MORE.all.length?rvMsg(`No finished animation of ${ch} yet`,'Pick All animations at the top to see the others.'):rvMsg('No finished animation yet','As soon as Claude has finished one, it opens here by itself.');
 else if(a.none==='broken')rvMsg(`${n} cannot be read`,'The export is broken or still being written. It opens here by itself once it can be read.');
 else if(a.none==='building')rvMsg(`${n} is being built`,`There is no finished round to show yet. It opens here by itself when it is done.${t}`);
 else if(a.none==='failed')rvMsg(`The build of ${n} failed`,`There is no finished round to show.${t}`);
 else rvMsg(`${n} is gone`,'Its file is not there any more. Pick another animation with the name button at the top. If it comes back, it opens here by itself.')}
/* fetch the round shown and the one to compare with; the frame stays at its moment */
async function rvLoad(o){o=o||{};const tok=++RW.tok,keep=RW.A&&o.keepTime?midOf(RW.A,Math.min(RW.f,RW.A.n-1)):null;RW.A=o.keepTime?RW.A:null;RW.diffs=null;rvMsg(null);if(RW.a.none){rvGhost();return}const m=rvMedia(),vd=vidSrc(m);rvHead();
 if(vd&&!playable(m)){rvMsg('Only a video',`This ${m===RW.a?'export':'part'} has no .webp or .gif, so there are no single frames to step through, compare or write notes on.${vd?' The video plays here, and it can be judged.':''}`,vd);rvSeen();return}
 if(!RW.A)rvPane();
 try{const A=await loadMedia(m);if(tok!==RW.tok)return;RW.A=A;RW.f=keep!=null?frameAt(A,keep):clampv(o.frame||0,0,A.n-1);RW.in=RW.out=null;if(o.frame!=null)RW.play=false;RW.acc=0;RW.last=0;if(!RW.z)rvFit();rvStrip();rvPane();rvDirty();rvSeen();
  analyse(A).then(()=>{if(RW.A===A){rvPane();rvDirty()}});
  if(o.done)o.done()}
 catch(e){if(tok===RW.tok)rvMsg('The frames could not be opened',`${e.message} The file may be broken or still being written; a new render opens here by itself.`+((RW.a.versions||[]).length?' Another round may still open: see Round.':''));return}
 rvOther()}
async function rvOther(){const tok=RW.tok,k=RW.cmp;RW.B=null;RW.diffs=null;rvHead();if(k==null||k===RW.ver){rvDirty();return}const v=k===''?RW.a:(RW.a.versions||[]).find(x=>x.key===k);if(!v){rvDirty();return}const m=RW.part&&(v.parts||[]).find(p=>p.name===RW.part)||v;
 try{const B=await loadMedia(m);if(tok!==RW.tok||k!==RW.cmp)return;RW.B=B;rvDirty();if(RW.mode==='diff')rvDiffs()}catch(e){if(tok===RW.tok&&k===RW.cmp){RW.cmp=null;RW.mode='one';rvHead();rvDirty();toast('The other round was not opened',e.message,'error')}}}
function rvDiffs(){const A=RW.A,B=RW.B;if(!A||!B||RW.diffs)return;RW.diffs=[];compareAll(A,B).then(d=>{if(RW.A===A&&RW.B===B){RW.diffs=d;rvPane();rvDirty()}})}
function rvHead(){const q=RVE.q,rv=RVE.rv,nf=!!RW.msg,set=(k,v,show)=>{const b=q(`[data-rv="${k}"]`);b.hidden=!show;b.querySelector('.v').textContent=v};
 const sv=RW.ver.startsWith('s:');set('round',sv?'Current':rvName(RW.ver),(RW.a.versions||[]).length);set('spd',sv?RW.ver.slice(2):`${RW.a.fps||'?'} fps`,(RW.a.variants||[]).length);set('part',RW.part||'Whole',(rvRound().parts||[]).length);set('cmp',RW.cmp==null?'nothing':rvName(RW.cmp),(RW.a.versions||[]).length&&!nf);
 const md=q('#rvmode');md.hidden=!(RW.a.versions||[]).length||nf;if(md.dataset.m!==RW.mode){md.dataset.m=RW.mode;md.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.mode===RW.mode))}lens(md,md.querySelector('.on'));
 const tb=q('#rvtabs');tb.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.tab===RW.tab));lens(tb,tb.querySelector('.on'));
 const m=(marksOf(RW.a)[rvRound().v]||{}).mark;for(const[k,v]of[['yes','approved'],['no','rejected']]){const b=q(`[data-rv="${k}"]`);b.classList.toggle('on',m===v);b.setAttribute('aria-pressed',m===v);b.disabled=nf&&!RW.msg.video;b.textContent=k==='yes'?(m===v?'Approved':'Approve'):m===v?'Rejected':'Reject'}
 const run_=!!RW.queue,l=rvList(rvKind()),i=l.findIndex(a=>a.id===RW.a.id),n=run_?RW.queue.length:queueOf().length,jb=q('[data-rv="judge"]'),cb_=q('.charbtn'),st=q('.rvst'),bd=RW.a.none?null:MORE.build(RW.a);
 q('.qn').textContent=run_?`${n} left to judge`:RW.a.none?'':i<0?'not in this list':`${i+1} of ${l.length}`;q('.qn').title=run_?'Approve or Reject goes on to the next one':'Its place in the list, in the order of the menus';
 jb.hidden=!run_&&!n;jb.classList.toggle('on',run_);jb.textContent=run_?'Stop judging':`Judge ${n}`;jb.title=run_?'Back to just looking; what is not judged stays so':`Go through the ${n===1?'one animation':n+' animations'}${ch?' of '+ch:''} without a mark, one after the other`;
 q('[data-rv="next"]').disabled=!run_&&(!l.length||l.length===1&&!i);cb_.hidden=cb.hidden;cb_.querySelector('.v').textContent=ch||'All animations';q('.rvbot').inert=nf;
 st.hidden=!bd;if(bd){st.className='tag rvst '+(bd.state==='failed'?'bad':'warn');st.textContent=bd.state==='failed'?'build failed':'building\u2026';st.title=[bd.text,ampm(bd.since)].filter(Boolean).join(' \u00b7 ')}
 for(const[k,on]of[['once',RW.once],['onion',RW.onion],['mirror',RW.mirror],['sil',RW.sil],['grid',RW.grid],['strip',RW.strip]])q(`[data-rv="${k}"]`).classList.toggle('on',on);
 {const b=q('[data-rv="dir"]');if(b.dataset.d!==RW.dir){b.dataset.d=RW.dir;b.replaceChildren(icon(DIRN[RW.dir][0]));b.title=DIRN[RW.dir][1]+' (D)';b.setAttribute('aria-label',DIRN[RW.dir][1]);b.classList.toggle('on',RW.dir!=='fwd')}}
 {const b=q('[data-rv="draw"]'),no=drNot(rvRound());b.disabled=!!no;b.title=no||'Edit a copy in Draw, beginning at this frame. The original stays as it is'} q('[data-rv="all"]').disabled=RW.in==null&&RW.out==null;rv.querySelectorAll('[data-rvsp]').forEach(b=>b.classList.toggle('on',+b.dataset.rvsp===RW.sp));const p=q('[data-rv="play"]');if(p.dataset.s!==''+RW.play){p.dataset.s=''+RW.play;p.innerHTML=RW.play?PAUSESVG:PLAYSVG}
 q('.zr').textContent=RW.z?(RW.z/dpr()%1?(RW.z/dpr()).toFixed(1):RW.z/dpr())+'\u00d7':'';RVE.stage.classList.toggle('box',RW.tool==='box');RVE.stage.classList.toggle('look',RW.grid&&RW.tool!=='box')}
/* a new state from the server (a mark, a note, a scan): keep what is open, follow a new render. It never goes to another animation by itself: whoever is typing or about to press A would judge that one unseen */
const noShow=(name,key)=>ghost((last.broken||[]).includes(key)?'broken':'gone',name,{key});
function rvStore(){if(RW.a.none){const g=RW.a,n=g.none==='empty'?rvFirst():MORE.all.find(x=>akey(x)===(g.key||g.name))||(g.key?null:MORE.all.find(x=>x.name===g.name));if(n){rvOpen(n,{pick:true,queue:RW.queue,inside:RW.inside,fresh:!!RW.queue});return}
  if(g.none==='building'||g.none==='failed'){const b=(MORE.s.builds||[]).find(b=>b.anim===g.name&&!b.old&&b.state!=='done');if(b&&(b.state!==g.none||b.text!==g.text)){RW.a=ghost(b.state,b.anim,{text:b.text});rvGhost()}}else if(g.none==='empty')rvGhost();else if(g.key){const x=noShow(g.name,g.key);if(x.none!==g.none){RW.a=x;rvGhost()}}rvHead();return}
 const a=MORE.all.find(x=>x.id===RW.a.id)||MORE.all.find(x=>akey(x)===akey(RW.a));if(!a){rvOpen(noShow(RW.a.name,akey(RW.a)),{pick:true,queue:RW.queue,inside:RW.inside});return}const old=RW.a;RW.a=a;if(a.v!==old.v||a.sig!==old.sig){if(!RW.ver&&a.v!==old.v){RW.arm=null;RW.fresh=true;RW.stepT=performance.now()}if(RW.ver&&!(a.versions||[]).some(v=>v.key===RW.ver)&&!RW.ver.startsWith('s:'))RW.ver='';rvLoad({keepTime:true})}rvHead();rvPane();rvDirty()}

/* ---- drawing. RW.z = screen pixels per art pixel, a whole number; RW.cx, RW.cy = the art pixel in the middle of the stage */
const OFF=[cv(1,1),cv(1,1),cv(1,1),cv(1,1)];
function art(M,f,i,flat){const c=OFF[i];if(c.width!==M.w||c.height!==M.h){c.width=M.w;c.height=M.h}const x=c.x;x.globalCompositeOperation='copy';blit(x,M,f);x.globalCompositeOperation='source-over';if(flat){x.globalCompositeOperation='source-in';x.fillStyle=flat;x.fillRect(0,0,M.w,M.h);x.globalCompositeOperation='source-over'}return c}
function rvSize(){const c=RVE.main,r=RVE.stage.getBoundingClientRect(),d=dpr(),w=Math.max(1,Math.round(r.width*d)),h_=Math.max(1,Math.round(r.height*d));if(c.width!==w||c.height!==h_){c.width=w;c.height=h_}const t=RVE.tl,q=t.getBoundingClientRect();if(q.width&&t.width!==Math.round(q.width*d)){t.width=Math.round(q.width*d);t.height=Math.round(q.height*d)}}
const panes=()=>RW.mode==='side'&&RW.B?2:1;
function rvFit(){RW.fitted=true;rvSize();const c=RVE.main,W=RW.A.w,H=RW.A.h;RW.z=Math.max(1,Math.floor(Math.min(c.width/panes()/W,c.height/H)));RW.cx=W/2;RW.cy=H/2}
function rvZoom(z,px,py){const c=RVE.main,d=dpr(),steps=[...new Set([1,2,3,4,6,8,12,16].map(v=>Math.max(1,Math.round(v*d))))];let n;if(z==='in')n=steps.find(v=>v>RW.z)||RW.z;else if(z==='out')n=[...steps].reverse().find(v=>v<RW.z)||RW.z;else n=z;if(n===RW.z)return;
 const w=c.width/panes(),mx=px==null?w/2:px%w,my=py==null?c.height/2:py,ax=RW.cx+(mx-w/2)/RW.z,ay=RW.cy+(my-c.height/2)/RW.z;RW.z=n;RW.cx=ax-(mx-w/2)/n;RW.cy=ay-(my-c.height/2)/n;rvClamp();rvHead();rvDirty()}
function rvClamp(){const c=RVE.main,W=RW.A.w,H=RW.A.h,hw=c.width/panes()/2/RW.z,hh=c.height/2/RW.z,f=(v,L,half)=>L<=half*2?L/2:clampv(v,half-8,L-half+8);RW.cx=f(RW.cx,W,hw);RW.cy=f(RW.cy,H,hh)}
const org=(pane)=>{const w=RVE.main.width/panes();return[Math.round(pane*w+w/2-RW.cx*RW.z),Math.round(RVE.main.height/2-RW.cy*RW.z)]};
/* a point of the stage (client px) as art pixel of the round shown (mirror taken out); which pane it is in */
function toArt(e){const r=RVE.main.getBoundingClientRect(),d=RVE.main.width/r.width,x=(e.clientX-r.left)*d,y=(e.clientY-r.top)*d,p=panes()===2&&x>RVE.main.width/2?1:0,[ox,oy]=org(p);let ax=Math.floor((x-ox)/RW.z);const ay=Math.floor((y-oy)/RW.z);if(RW.mirror)ax=RW.A.w-1-ax;return{x:ax,y:ay,sx:x,sy:y,pane:p}}
function bgPaint(x,w,h_){const b=RW.bg;if(b==='theme')return;if(b==='check'){const s=8*Math.max(1,Math.round(dpr()));x.fillStyle='#8a8a8a';x.fillRect(0,0,w,h_);x.fillStyle='#b4b4b4';for(let j=0;j*s<h_;j++)for(let i=j%2;i*s<w;i+=2)x.fillRect(i*s,j*s,s,s);return}
 x.fillStyle=b;x.fillRect(0,0,w,h_)}
let DIRTY=false;
function rvDirty(){DIRTY=true;if(RW.on&&!RW.raf)RW.raf=requestAnimationFrame(rvTick)}
function rvTick(ts){RW.raf=0;if(!RW.on)return;const A=RW.A;if(A&&RW.play&&!document.hidden){if(!RW.last)RW.last=ts;RW.acc+=Math.min(250,Math.max(0,ts-RW.last))*RW.sp;RW.last=ts;const lo=rvLo(),hi=rvHi();let f=clampv(RW.f,lo,hi),g=0;
   while(RW.acc>=A.dur[f]&&g++<=A.n){const n=rvNext(f);if(n.end&&RW.once){RW.play=false;RW.acc=0;rvHead();break}RW.acc-=A.dur[f];f=n.f}
   if(f!==RW.f){RW.f=f;DIRTY=true}}else RW.last=0;
 if(DIRTY){DIRTY=false;rvPaint()}
 if(A&&RW.play&&!RW.raf)RW.raf=requestAnimationFrame(rvTick)}
function rvPaint(){const c=RVE.main,x=c.getContext('2d'),A=RW.A,z=RW.z;rvTime();x.setTransform(1,0,0,1,0,0);x.imageSmoothingEnabled=false;x.clearRect(0,0,c.width,c.height);if(!A)return;bgPaint(x,c.width,c.height);
 const B=RW.B,f=RW.f,fb=B?frameAt(B,midOf(A,f)):0,flat=RW.sil?getComputedStyle(document.documentElement).getPropertyValue('--ink').trim()||'#fff':'';
 const put=(img,M,pane)=>{let[ox,oy]=org(pane);ox+=Math.round((A.w-M.w)/2)*z;oy+=(A.h-M.h)*z;x.save();if(RW.mirror){x.translate(ox+M.w*z,oy);x.scale(-1,1)}else x.translate(ox,oy);x.drawImage(img,0,0,M.w*z,M.h*z);x.restore()};
 const clip=(l,w,fn)=>{x.save();x.beginPath();x.rect(l,0,w,c.height);x.clip();fn();x.restore()};
 const onion=p=>{if(!RW.onion||RW.play)return;x.globalAlpha=.3;if(f>0)put(art(A,f-1,2,'#ff4d5a'),A,p);if(f<A.n-1)put(art(A,f+1,3,'#3f8cff'),A,p);x.globalAlpha=1};
 let lab='';
 if(RW.peek&&B){put(art(B,fb,1,flat),B,0);lab=rvName(RW.cmp)}
 else if(RW.mode==='side'&&B){const w=Math.floor(c.width/2);clip(0,w,()=>put(art(B,fb,1,flat),B,0));clip(w,c.width-w,()=>{onion(1);put(art(A,f,0,flat),A,1)});x.fillStyle='rgba(128,128,150,.6)';x.fillRect(w-1,0,2,c.height);lab=`${rvName(RW.cmp)} left \u00b7 ${rvName(RW.ver)} right`}
 else if(RW.mode==='slide'&&B){const w=Math.round(c.width*RW.split);clip(0,w,()=>put(art(B,fb,1,flat),B,0));clip(w,c.width-w,()=>put(art(A,f,0,flat),A,0));x.fillStyle='#4b76ff';x.fillRect(w-1,0,3,c.height);x.beginPath();x.arc(w,c.height/2,9*dpr(),0,7);x.fill();lab=`${rvName(RW.cmp)} left \u00b7 ${rvName(RW.ver)} right`}
 else if(RW.mode==='diff'&&B){const o=rvDiff(f,fb);x.globalAlpha=.22;put(art(A,f,0),A,0);x.globalAlpha=1;put(o.c,{w:o.w,h:o.h},0);lab=o.n?`${o.n} pixels differ: changed orange, added green, gone red`:'No pixel differs in this frame'}
 else{onion(0);put(art(A,f,0,flat),A,0);if(RW.mode!=='one'&&!B&&RW.cmp!=null)lab='Opening the other round\u2026'}
 RW.label=lab;
 const shows=RW.peek?[0]:RW.mode==='side'&&B?[0,1]:[0];
 if(RW.only!=null&&!RW.peek)put(rvOnly(f),A,shows[shows.length-1]);
 const lines=RW.pull?RW.pull.list.filter((l,i)=>!(RW.pull.out&&i===RW.pull.i)):rvLines(),lw=Math.max(1,Math.round(dpr()));
 for(const p of shows){const[ox,oy]=org(p),w=c.width/shows.length;
  if(lines.length)clip(p*w,w,()=>{x.fillStyle='#19c3d6';for(const l of lines){const n=rvLineAt(l,p);if(l[0]==='v')x.fillRect(n,0,lw,c.height);else x.fillRect(p*w,n,w,lw)}});
  if(RW.grid&&z>=4*Math.round(dpr()))clip(p*w,w,()=>{x.strokeStyle='rgba(140,140,170,.35)';x.lineWidth=1;x.beginPath();for(let i=Math.max(0,Math.floor((p*w-ox)/z));i<=A.w&&ox+i*z<=(p+1)*w;i++){x.moveTo(ox+i*z+.5,Math.max(0,oy));x.lineTo(ox+i*z+.5,Math.min(c.height,oy+A.h*z))}for(let j=Math.max(0,Math.floor(-oy/z));j<=A.h&&oy+j*z<=c.height;j++){x.moveTo(Math.max(p*w,ox),oy+j*z+.5);x.lineTo(Math.min((p+1)*w,ox+A.w*z),oy+j*z+.5)}x.stroke()});
  const rect=(b,col,name)=>{const bx=RW.mirror?A.w-b[0]-b[2]:b[0],l=ox+bx*z,t=oy+b[1]*z;x.lineWidth=2*Math.max(1,Math.round(dpr()));x.strokeStyle='rgba(0,0,0,.7)';x.strokeRect(l-3,t-3,b[2]*z+6,b[3]*z+6);x.strokeStyle=col;x.strokeRect(l-2,t-2,b[2]*z+4,b[3]*z+4);if(name){x.font=`600 ${Math.round(12*dpr())}px "Segoe UI",sans-serif`;const tw=x.measureText(name).width+10,hh=17*dpr();x.fillStyle=col;x.fillRect(l-3,t-3-hh,tw,hh);x.fillStyle='#111';x.fillText(name,l+2,t-3-hh*.28)}};
  clip(p*w,w,()=>{for(const n of rvNotes())if(n.box&&n.status==='open'&&f>=n.f0&&f<=n.f1)rect(n.box,'#f59e2c',n.id);if(RW.box)rect(RW.box,'#4b9bff');if(RW.ruler&&p===shows[shows.length-1]){const r=RW.ruler,b=[Math.min(r[0],r[2]),Math.min(r[1],r[3]),Math.abs(r[2]-r[0])+1,Math.abs(r[3]-r[1])+1],m=v=>ox+((RW.mirror?A.w-1-v:v)+.5)*z;rect(b,'#19c3d6');x.beginPath();x.moveTo(m(r[0]),oy+(r[1]+.5)*z);x.lineTo(m(r[2]),oy+(r[3]+.5)*z);x.stroke()}if(RW.spot&&RW.spot.f===f&&RW.spot.box)rect(RW.spot.box,'#ff5b62')})}
 rvHint();rvMap()}
function rvDiff(f,fb){const A=RW.A,B=RW.B,k=A.m.id+A.m.v+f+'|'+B.m.id+B.m.v+fb;if(RW.dc&&RW.dc.k===k)return RW.dc;const w=Math.max(A.w,B.w),h_=Math.max(A.h,B.h),a=pixels(A,f,w,h_),b=pixels(B,fb,w,h_),c=cv(w,h_),im=c.x.createImageData(w,h_),o=new Uint32Array(im.data.buffer);let n=0;
 for(let i=0;i<a.length;i++)if(a[i]!==b[i]){n++;o[i]=!b[i]?0xff5ede3c:!a[i]?0xff5a4dff:0xff2c9ef5}c.x.putImageData(im,0,0);return RW.dc={k,c,w,h:h_,n}}
/* every pixel of one colour of this frame, marked */
function rvOnly(f){const A=RW.A,d=pixels(A,f),c=cv(A.w,A.h),im=c.x.createImageData(A.w,A.h),o=new Uint32Array(im.data.buffer);for(let i=0;i<d.length;i++)if(d[i])o[i]=((d[i]|0xff000000)>>>0)===RW.only?0xffff40ff:0xb0101014;c.x.putImageData(im,0,0);return c}
/* lines that stay: pulled out of the left or the top edge, kept for the animation in every frame and round, only for looking. A place counts from the middle and from the bottom of the canvas, as rounds of another size are laid on each other */
const LN=(()=>{try{const o=JSON.parse(store.get('rvlines','{}'));return o&&typeof o==='object'&&!Array.isArray(o)?o:{}}catch(e){oaNote('the lines that stay',e);return{}}})(),
 rvLines=()=>{const l=LN[akey(RW.a)];return Array.isArray(l)?l.filter(x=>Array.isArray(x)&&(x[0]==='v'||x[0]==='h')&&Number.isInteger(x[1])):[]},
 rvLineAt=(l,p)=>{const[ox,oy]=org(p),A=RW.A,n=l[1]+(l[0]==='v'?Math.floor(A.w/2):A.h);return l[0]==='v'?ox+(RW.mirror?A.w-n:n)*RW.z:oy+n*RW.z};
function rvLinesSet(l){const k=akey(RW.a);delete LN[k];if(l.length)LN[k]=l.slice(-20);const ks=Object.keys(LN);while(ks.length>200)delete LN[ks.shift()];store.set('rvlines',JSON.stringify(LN));rvDirty()}
function rvPull(p){const d=dpr(),list=rvLines(),i=list.findIndex(l=>Math.abs(rvLineAt(l,p.pane)-(l[0]==='v'?p.sx:p.sy))<=5*d);if(i>=0)return{list,i,kind:list[i][0],old:true};const kind=p.sx<10*d?'v':p.sy<10*d?'h':'';return kind?{list,i:list.length,kind}:null}
function rvPullTo(k,q){const A=RW.A,[ox,oy]=org(q.pane),v=k.kind==='v',n=v?A.w:A.h;let a=clampv(Math.round(v?(q.sx-ox)/RW.z:(q.sy-oy)/RW.z),0,n);if(v&&RW.mirror)a=n-a;k.list[k.i]=[k.kind,a-(v?Math.floor(n/2):n)];k.out=(v?q.sx:q.sy)<10*dpr();RW.pull=k}
const rulerSay=r=>{const w=Math.abs(r[2]-r[0])+1,t=Math.abs(r[3]-r[1])+1;return`${w} wide, ${t} high, ${Math.hypot(w,t).toFixed(1)} long`};
function rvHint(){const hb=RVE.hint,p=RW.point,A=RW.A,out=[];if(RW.ruler&&A)out.push(rulerSay(RW.ruler));else if(RW.grid&&p&&A&&p.x>=0&&p.y>=0&&p.x<A.w&&p.y<A.h){art(A,RW.f,0);const d=OFF[0].x.getImageData(p.x,p.y,1,1).data;if(d[3]){const col=toC(d),pal=RW.info&&(RW.info.base.length?RW.info.base:RW.info.palette)||[],i=pal.findIndex(q=>q[0]===d[0]&&q[1]===d[1]&&q[2]===d[2]);out.push(h('i',{style:'background:'+hex(col)}),`x ${p.x}  y ${p.y}  ${hex(col)}`+(pal.length?i>=0?`  colour ${i}`:'  not in the palette':'')+(d[3]<255?`  alpha ${d[3]}`:''))}else out.push(`x ${p.x}  y ${p.y}  clear`)}
 else if(RW.tool==='box')out.push('Drag a box over the spot');else if(RW.label)out.push(RW.label);const s=out.map(x=>x.nodeType?'':x).join('');if(hb.dataset.s!==s){hb.dataset.s=s;hb.replaceChildren(...out)}}
/* the map: where the stage is, when the art is larger than it */
function rvMap(){const m=RVE.map,A=RW.A,c=RVE.main,w=c.width/panes(),show=A.w*RW.z>w+1||A.h*RW.z>c.height+1;m.hidden=!show;if(!show)return;const k=Math.max(1,Math.ceil(A.h/150)),mw=Math.floor(A.w/k),mh=Math.floor(A.h/k);if(m.width!==mw||m.height!==mh){m.width=mw;m.height=mh}
 const x=m.getContext('2d');x.imageSmoothingEnabled=false;x.clearRect(0,0,mw,mh);x.save();if(RW.mirror){x.translate(mw,0);x.scale(-1,1)}blit(x,A,RW.f,0,0,k);x.restore();x.strokeStyle='#4b9bff';x.lineWidth=2;const X0=Math.max(1,(RW.cx-w/2/RW.z)/k),Y0=Math.max(1,(RW.cy-c.height/2/RW.z)/k),X1=Math.min(mw-1,(RW.cx+w/2/RW.z)/k),Y1=Math.min(mh-1,(RW.cy+c.height/2/RW.z)/k);if(X1>X0&&Y1>Y0)x.strokeRect(X0,Y0,X1-X0,Y1-Y0)}

/* ---- the time line: bars = how much changes from frame to frame (or against the other round), under them the frames with notes, beats, holds and the loop */
const TLP=8;
const tlX=(f)=>{const t=RVE.tl,d=dpr(),w=t.width-2*TLP*d;return TLP*d+w*f/RW.A.n};
function rvNotes(){const A=RW.A,v=rvRound().v;return MORE.s.notes.filter(n=>n.anim===akey(RW.a)).map(n=>{const same=n.v===v;return Object.assign({},n,{f0:clampv(same?n.a:frameAt(A,n.ms0),0,A.n-1),f1:clampv(same?n.b:frameAt(A,Math.max(n.ms0,n.ms1-1)),0,A.n-1),here:same})})}
function rvTime(){const t=RVE.tl,A=RW.A,x=t.getContext('2d'),d=dpr(),W=t.width,H=t.height;x.clearRect(0,0,W,H);const fr=RVE.q('.fr');if(!A){fr.textContent='';return}
 const s=`${RW.f+1} / ${A.n}  \u00b7  ${(A.at[RW.f]/1000).toFixed(2)} s`;if(fr.textContent!==s)fr.textContent=s;
 const wh=RVE.q('.rvwhat'),wt=RW.mode==='diff'&&RW.diffs&&RW.diffs.length?'How much differs in each frame':'How much moves in each frame';if(wh.textContent!==wt)wh.textContent=wt;
 const cs=getComputedStyle(document.documentElement),C=n=>cs.getPropertyValue(n).trim(),fw=(W-2*TLP*d)/A.n,base=((RW.beats||[]).length?28:36)*d,use=RW.mode==='diff'&&RW.diffs&&RW.diffs.length?RW.diffs:null,o=A.stat;if(!o&&A.an)A.an.then(v=>{A.stat=v;if(RW.A===A)rvDirty()});
 const vals=use||o&&(o.loop?[o.loop.n,...o.move.slice(1)]:o.move),mx=vals?Math.max(1,...vals):1;
 if(RW.in!=null||RW.out!=null){x.fillStyle='rgba(75,118,255,.22)';x.fillRect(tlX(rvLo()),0,tlX(rvHi()+1)-tlX(rvLo()),H)}
 for(let f=0;f<A.n;f++){const l=tlX(f),v=vals?vals[f]:0,hh=vals?v?Math.max(2*d,(base-6*d)*v/mx):0:0;x.fillStyle=f===RW.f?C('--ink'):use?'#f59e2c':C('--tagline');if(hh)x.fillRect(l+fw*.12,base-hh,Math.max(1,fw*.76),hh);x.fillStyle=C('--line');x.fillRect(l+fw*.12,base+1,Math.max(1,fw*.76),2*d)}
 if(o)for(const[a,b]of o.holds){x.fillStyle=C('--mute');x.fillRect(tlX(a)+fw*.12,base+1,tlX(b+1)-tlX(a)-fw*.24,2*d)}
 for(const n of rvNotes()){if(n.status!=='open')continue;x.fillStyle=n.answer?'#6fdc93':'#f59e2c';x.beginPath();x.roundRect(tlX(n.f0)+1,base+6*d,Math.max(5*d,tlX(n.f1+1)-tlX(n.f0)-2),6*d,3*d);x.fill()}
 for(const b of RW.beats||[]){const l=tlX(frameAt(A,b.ms));x.fillStyle='#b48cff';x.fillRect(l,0,1.5*d,H);x.font=`${Math.round(10*d)}px "Segoe UI",sans-serif`;x.fillText(b.name,l+4*d,H-3*d)}
 const px=tlX(RW.f)+fw/2;x.fillStyle='#4b76ff';x.fillRect(px-1*d,0,2*d,H);x.beginPath();x.arc(px,4*d,4*d,0,7);x.fill();if(RW.strip)rvStripMark()}
const FSK=()=>Math.max(1,Math.ceil(RW.A.h/84));
function rvStrip(){RVE.fs.hidden=!RW.strip;if(!RW.strip||!RW.A)return;const A=RW.A,k=FSK(),w=Math.floor(A.w/k)+4,h_=Math.floor(A.h/k),c=RVE.fsc;c.width=w*A.n;c.height=h_+14;c.style.width=c.width+'px';c.style.height=c.height+'px';const x=c.getContext('2d');x.imageSmoothingEnabled=false;x.font='10px "Segoe UI",sans-serif';x.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--mute').trim();
 for(let f=0;f<A.n;f++){blit(x,A,f,f*w+2,0,k);x.fillText(f+1,f*w+4,h_+11)}RVE.fsm=null}
function rvStripMark(){const A=RW.A,k=FSK(),w=Math.floor(A.w/k)+4;if(RVE.fsm===RW.f)return;RVE.fsm=RW.f;RVE.fsc.style.background=`linear-gradient(var(--tagbg),var(--tagbg)) ${RW.f*w}px 0/${w}px 100% no-repeat`;const l=RW.f*w-RVE.fs.scrollLeft;if(l<0||l+w>RVE.fs.clientWidth)RVE.fs.scrollLeft=RW.f*w-RVE.fs.clientWidth/2}
function rvGo(f,keep){if(!RW.A)return;if(!keep){RW.play=false}RW.f=clampv(Math.round(f),0,RW.A.n-1);RW.acc=0;RW.last=0;rvHead();rvForm();rvDirty()}
function rvRange(a,b){if(a==null){RW.in=RW.out=null}else{RW.in=Math.min(a,b);RW.out=Math.max(a,b)}rvHead();rvForm();rvDirty()}

/* ---- pointer: drag pans, wheel scrolls through frames, Ctrl+wheel zooms at the pointer; the box tool draws; the slider line moves */
function rvPointer(){const st=RVE.stage,c=RVE.main,tl=RVE.tl;
 c.addEventListener('pointerdown',e=>{if(e.button||!RW.A)return;c.setPointerCapture(e.pointerId);const had=RW.ruler,p=toArt(e),x0=e.clientX,y0=e.clientY,cx=RW.cx,cy=RW.cy,d=c.width/c.getBoundingClientRect().width;let moved=false;
  const line=RW.mode==='slide'&&RW.B&&Math.abs(p.sx-RW.split*c.width)<14*dpr(),meas=!line&&e.shiftKey&&RW.tool!=='box',pull=line||meas||RW.tool==='box'?null:rvPull(p);
  const mv=ev=>{const q=toArt(ev);if(!moved&&Math.hypot(ev.clientX-x0,ev.clientY-y0)<3)return;moved=true;
   if(meas){const A=RW.A,f=(v,n)=>clampv(v,0,n-1);if(RW.play){RW.play=false;rvHead();rvForm()}RW.ruler=[f(p.x,A.w),f(p.y,A.h),f(q.x,A.w),f(q.y,A.h)]}else if(pull)rvPullTo(pull,q);
   else if(line)RW.split=clampv(q.sx/c.width,.02,.98);else if(RW.tool==='box'){const A=RW.A,ax=clampv(p.x,0,A.w-1),ay=clampv(p.y,0,A.h-1),bx=clampv(q.x,0,A.w-1),by=clampv(q.y,0,A.h-1);RW.box=[Math.min(ax,bx),Math.min(ay,by),Math.abs(ax-bx)+1,Math.abs(ay-by)+1]}
   else{st.classList.add('drag');RW.cx=cx-(ev.clientX-x0)*d/RW.z;RW.cy=cy-(ev.clientY-y0)*d/RW.z;rvClamp()}rvDirty()};
  const up=()=>{c.removeEventListener('pointermove',mv);c.removeEventListener('pointerup',up);c.removeEventListener('pointercancel',up);st.classList.remove('drag');if(moved&&RW.tool==='box'){RW.tool='';RW.tab='notes';rvHead();rvPane(true)}else if(pull&&moved){const l=pull.list;if(pull.out)l.splice(pull.i,1);RW.pull=null;rvLinesSet(l)}else if(pull&&pull.old);else if(!moved&&had){RW.ruler=null;rvDirty()}else if(!moved&&!line&&RW.tool!=='box'){RW.play=!RW.play;RW.acc=0;rvHead();rvForm();rvDirty()}};
  c.addEventListener('pointermove',mv);c.addEventListener('pointerup',up);c.addEventListener('pointercancel',up);
  if(RW.tool==='box')RW.play=false});
 c.addEventListener('dblclick',e=>{if(!RW.A)return;const k=rvPull(toArt(e));if(k&&k.old){k.list.splice(k.i,1);rvLinesSet(k.list)}});
 c.addEventListener('pointermove',e=>{if(e.buttons||!RW.A||RW.tool==='box'){if(!e.buttons)c.style.cursor='';return}const k=e.shiftKey?null:rvPull(toArt(e));c.style.cursor=e.shiftKey?'crosshair':k?k.kind==='v'?'ew-resize':'ns-resize':''});
 c.addEventListener('pointermove',e=>{if(!RW.grid||!RW.A)return;const p=toArt(e);if(!RW.point||p.x!==RW.point.x||p.y!==RW.point.y){RW.point=p;rvHint()}});c.addEventListener('pointerleave',()=>{RW.point=null;if(RW.on&&RW.A)rvHint()});
 st.addEventListener('wheel',e=>{if(!RW.A)return;e.preventDefault();if(e.ctrlKey||e.metaKey){const p=toArt(e);rvZoom(e.deltaY<0?'in':'out',p.sx,p.sy)}else rvGo((RW.f+(e.deltaY>0?1:-1)+RW.A.n)%RW.A.n)},{passive:false});
 RVE.map.addEventListener('pointerdown',e=>{const go=ev=>{const r=RVE.map.getBoundingClientRect(),k=Math.max(1,Math.ceil(RW.A.h/150));RW.cx=(ev.clientX-r.left)*k;RW.cy=(ev.clientY-r.top)*k;rvClamp();rvDirty()};RVE.map.setPointerCapture(e.pointerId);go(e);RVE.map.onpointermove=go;RVE.map.onpointerup=()=>{RVE.map.onpointermove=null}});
 const at=e=>{const r=tl.getBoundingClientRect(),d=tl.width/r.width;return clampv(Math.floor(((e.clientX-r.left)*d-TLP*dpr())/((tl.width-2*TLP*dpr())/RW.A.n)),0,RW.A.n-1)};
 tl.addEventListener('pointerdown',e=>{if(e.button||!RW.A)return;tl.setPointerCapture(e.pointerId);const f0=at(e),sel=e.shiftKey;rvGo(f0);if(sel)rvRange(f0,f0);tl.onpointermove=ev=>{const f=at(ev);if(f!==RW.f)rvGo(f);if(sel)rvRange(f0,f)};tl.onpointerup=tl.onpointercancel=()=>{tl.onpointermove=null;if(sel){RW.play=true;rvHead();rvDirty()}}});
 RVE.fsc.addEventListener('click',e=>{const w=Math.floor(RW.A.w/FSK())+4;rvGo(Math.floor(e.offsetX/w))})}

/* ---- a small menu under a button, like the cards' Version menu */
function popMenu(btn,its,on){const was=$('#pickmenu'),same=!!was&&was._btn===btn;closePick(!same);if(same)return;const m=h('div',{class:'oamenu pickmenu',id:'pickmenu',role:'menu'},...its.map((i,n)=>i==='-'?h('hr'):h('button',{class:i.on?'on':'',role:'menuitem','data-i':n,title:i.title||null,disabled:i.off?'':null},h('span',{},i.label),i.n?h('span',{class:'n'},i.n):null)));
 m.addEventListener('click',e=>{const b=e.target.closest('button');if(b){closePick();btn.focus({preventScroll:true});on(its[+b.dataset.i].k)}});showMenu(m,btn,closePick)}
const BGS=[['theme','As the app'],['check','Checker'],['#111115','Dark'],['#f5f5f7','Light'],['#4f8a3c','Grass'],['#7fb6e6','Sky'],['#7a6a58','Stone']];
/* a right click: the same menu at the pointer. It has only what the card and this screen have anyway. After it the focus is where it was */
const SPOT=h('i',{class:'menuspot','aria-hidden':'true'});SPOT._spot=true;document.body.append(SPOT);
function menuAt(x,y,its,on){closePick(true);const was=document.activeElement;SPOT.style.left=x+'px';SPOT.style.top=y+'px';SPOT.focus=o=>{if(was&&was.isConnected&&was!==document.body)was.focus(o);else if(document.activeElement)document.activeElement.blur()};popMenu(SPOT,its,on);const m=$('#pickmenu');m.setAttribute('aria-label','Menu');{const b=m.querySelector('button:not(:disabled)');if(b)b.focus({preventScroll:true})}}
const markIts=m=>[{k:'approved',label:m==='approved'?'Approved: take back':'Approve',on:m==='approved'},{k:'rejected',label:m==='rejected'?'Rejected: take back':'Reject',on:m==='rejected'}];
function picMenu(x,y){if(!RW.A)return;menuAt(x,y,[{k:'n',label:'Note here',n:'N'},{k:'c',label:'Copy this frame',n:'Ctrl+C'},...(RW.z>1?[{k:'cz',label:`Copy it ${RW.z}\u00d7 as large`,n:'Ctrl+Shift+C'}]:[]),'-',...markIts((marksOf(RW.a)[rvRound().v]||{}).mark),'-',drLine(rvRound()),{k:'copy',label:'Copy the file'},{k:'show',label:'Show in folder'}],
 k=>{if(!RW.on||!RW.A)return;if(k==='n')rvNoteHere();else if(k==='c'||k==='cz')copyFrame(k==='cz');else if(k==='draw')RVACT.draw();else if(k==='copy'||k==='show')cardDo(k,RW.a,rvRound());else rvMark(k)})}
function cardMenuAt(card,x,y){if(CHO.has(akey(card._a))&&CHO.size>1){menuAt(x,y,[{k:'approved',label:`Approve ${CHO.size}`},{k:'rejected',label:`Reject ${CHO.size}`},{k:'',label:`Take ${CHO.size} marks back`},'-',{k:'none',label:'Choose none'}],k=>k==='none'?choNone():choMark(k));return}
 menuAt(x,y,cardIts(card._a),k=>cardAct(k,card))}
const shownMark=a=>(marksOf(a)[shownOf(a).v.v]||{}).mark;
function cardIts(a){const k=akey(a),has=(l,x)=>MORE.s[l].includes(x),pin=has('pins',k),away=has('archive',k),old=(a.versions||[])[0],pk=XS.picks.includes(k);
 return[{k:'open',label:'Open in Review',n:'Enter'},'-',...(a.v?markIts(shownMark(a)):[]),{k:'n',label:'Note here'},'-',drLine(shownOf(a).v),'-',{k:'share',label:'Export a copy to share\u2026'},{k:'sheet',label:'Export a sprite sheet'},...(old?[{k:'clip',label:`Export before / after (${old.key})`}]:[]),{k:'copy',label:'Copy the file'},{k:'show',label:'Show in folder'},'-',
  {k:'pin',label:pin?'Unpin':'Pin to the top',on:pin},{k:'pick',label:pk?'Leave out of play together':'Add to play together',on:pk},{k:'away',label:away?'Bring back':'Put away',on:away}]}
async function cardAct(k,card){const a=card._a,v=shownOf(a).v;if(k==='open'||k==='n'){const p=card._pl,f=p&&p.live?p.kind==='canvas'?p.fr:frameOf(p):0;rvOpen(a,k==='n'?{frame:f||0,done:rvNoteHere}:{})}else if(k!=='approved'&&k!=='rejected')cardDo(k,a,v);
 else{const m=shownMark(a),next=m===k?'':k;if(await tryDo(()=>moreApi('mark',{anim:akey(a),v:v.v,mark:next}),'Not saved'))toast(next?`${a.name} ${next}`:`${a.name}: mark taken back`,['Ctrl+Z takes it back.'],'ok')}}
/* Shift+F10 or the menu key (no right button in the event) with nothing in focus: Chrome names what lies in the top left corner, and nothing counts as under the pointer then: so where it was is kept */
let ptAt=null;addEventListener('pointermove',e=>{ptAt=[e.clientX,e.clientY]},{capture:true,passive:true});
/* several cards at once: Ctrl+click one, Shift+click up to there; then one mark for all of them, taken back in one step */
const CHO=new Set();let choLast='',choIn='';const choBar=h('div',{class:'oaplay',id:'chobar',hidden:''});document.body.append(choBar);
const choCards=()=>[...document.querySelectorAll('.view.on .card.anim')].filter(e=>e._a&&e._a.v&&(e.offsetParent||e.classList.contains('late')));
function choNone(){CHO.clear();choLast='';choPaint()}
function choPaint(){if(CHO.size){const on=new Set(choCards().map(e=>akey(e._a)));for(const k of CHO)if(!on.has(k))CHO.delete(k)}for(const e of document.querySelectorAll('.card.anim'))e.classList.toggle('chosen',!!e._a&&CHO.has(akey(e._a)));
 const n=CHO.size;document.body.classList.toggle('choosing',!!n);choBar.hidden=!n;if(n)choBar.replaceChildren(h('span',{},`${n} chosen`),h('button',{class:'mbtn yes',onclick:()=>choMark('approved')},'Approve'),h('button',{class:'mbtn no',onclick:()=>choMark('rejected')},'Reject'),h('button',{class:'mbtn',onclick:()=>openStage([...CHO])},'Play together'),h('button',{class:'mbtn',onclick:()=>openStage([...CHO],'chain')},'One after another'),h('button',{class:'mbtn',title:'Choose none (Esc)',onclick:choNone},'Clear'))}
async function choMark(m){const items=choCards().filter(e=>CHO.has(akey(e._a))).map(e=>({anim:akey(e._a),v:shownOf(e._a).v.v}));if(!items.length)return choNone();if(await tryDo(()=>moreApi('marks',{items,mark:m}),'Not saved')){toast(m?`${plural(items.length,'animation')} ${m}`:`${plural(items.length,'mark')} taken back`,['Ctrl+Z takes it back in one step.'],'ok');choNone()}}
MORE.chosen=v=>{if(v!==choIn){choIn=v;if(CHO.size)choNone()}};MORE.on.paint.push(()=>{if(CHO.size)choPaint()});
const choOf=e=>(e.ctrlKey||e.metaKey||e.shiftKey)&&!e.altKey&&!e.button&&!RW.on&&!MODALS.length&&MORE.s&&['anims','tests'].includes(view)&&e.target.closest&&!e.target.closest('button,a,input,textarea,select,summary')?e.target.closest('.view.on .card.anim'):null;
for(const t of['pointerdown','mousedown'])document.addEventListener(t,e=>{if(choOf(e)){e.preventDefault();e.stopPropagation()}},true);
document.addEventListener('click',e=>{const c=choOf(e);if(!c||!c._a||!c._a.v)return;e.preventDefault();e.stopPropagation();choIn=view;const k=akey(c._a),L=choCards().map(x=>akey(x._a)),i=L.indexOf(k),j=L.indexOf(choLast);if(e.shiftKey){for(const x of j<0?[k]:L.slice(Math.min(i,j),Math.max(i,j)+1))CHO.add(x);if(j<0)choLast=k}else{CHO.has(k)?CHO.delete(k):CHO.add(k);choLast=k}choPaint()},true);
addEventListener('keydown',e=>{if(e.key==='Escape'&&CHO.size&&!RW.on&&!MODALS.length&&!e.defaultPrevented&&!$('#pickmenu,#charmenu')){e.preventDefault();choNone()}});
addEventListener('contextmenu',e=>{const t=e.button!==2&&document.activeElement===document.body?document.body:e.target;if(MODALS.length||!MORE.s||e.defaultPrevented||!t.closest||t.closest('#pickmenu,#charmenu,#rvpick')){if(t.closest&&t.closest('#pickmenu'))e.preventDefault();return}if(t.matches('textarea,input'))return;
 if(RW.on){if(t.closest('.rvstage')||t===document.body){e.preventDefault();const r=RVE.stage.getBoundingClientRect(),in_=e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;picMenu(in_?e.clientX:r.left+r.width/2,in_?e.clientY:r.top+r.height/2)}return}
 if(!['anims','tests'].includes(view))return;const own=t.closest('.card.anim'),card=own||(t===document.body&&ptAt?(document.elementFromPoint(...ptAt)||t).closest('.view.on .card.anim'):null);if(!card||!card._a)return;e.preventDefault();const r=card.getBoundingClientRect();cardMenuAt(card,own?e.clientX:r.left+r.width/2,own?e.clientY:r.top+r.height/2)});
/* a right click or Shift+F10 in a text field, or on text that is marked: the window's own Cut, Copy, Paste (only there: a browser has its own menu).
   The marked part comes back first, for the menu had the focus. Registered after the one above: a card or a picture keeps its menu */
addEventListener('contextmenu',e=>{const A=window.pywebview&&pywebview.api,t=e.target;if(!A||!A.win_edit||e.defaultPrevented||!t.closest||t.closest('#pickmenu,#charmenu'))return;
 const f=t.closest('textarea,input'),run=back=>k=>{back();A.win_edit(k).catch(()=>toast('That did not work.',['The keys still do it.'],'error'))},C={k:'copy',label:'Copy',n:'Ctrl+C'};
 if(f){if(f.disabled||!['textarea','text','search'].includes(f.type))return;e.preventDefault();const a=f.selectionStart,b=f.selectionEnd,off=a===b,ro=f.readOnly;f.focus({preventScroll:true});
  menuAt(e.clientX,e.clientY,[...(ro?[]:[{k:'cut',label:'Cut',n:'Ctrl+X',off}]),{...C,off},...(ro?[]:[{k:'paste',label:'Paste',n:'Ctrl+V'}]),'-',{k:'selectAll',label:'Select all',n:'Ctrl+A',off:!f.value}],run(()=>{f.focus({preventScroll:true});f.setSelectionRange(a,b)}));return}
 const s=getSelection();if(s.isCollapsed||!String(s).trim())return;const g=s.getRangeAt(0).cloneRange();if(![...g.getClientRects()].some(r=>e.clientX>=r.left-1&&e.clientX<=r.right+1&&e.clientY>=r.top-1&&e.clientY<=r.bottom+1))return;
 e.preventDefault();menuAt(e.clientX,e.clientY,[C],run(()=>{s.removeAllRanges();s.addRange(g)}))});
function rvNoteHere(){RW.play=false;RW.tab='notes';rvHead();rvPane(true);rvDirty()}
/* the frame you see, on the clipboard as a picture */
async function copyFrame(big){const A=RW.A,f=RW.f;if(!A)return;const r=await tryDo(()=>api('/api/more/copy-frame',{id:A.m.id,v:A.m.v,f,zoom:big?RW.z:1}),'Not copied');if(r)toast('Frame on the clipboard',[`Frame ${f+1}, ${r.w} \u00d7 ${r.h} pixels.`],'ok')}
/* the last mark, note or picture put on a request, back as it was */
let undoing=false;
async function undoLast(){if(undoing||!MORE.s)return;undoing=true;try{RW.arm=null;const r=await tryDo(()=>moreApi('undo',{}),'Not taken back');if(!r)return;if(r.none)return toast('Nothing to take back.');toast('Taken back',[r.undone+'.'],'ok');if(r.files)await refresh(true)}finally{undoing=false}}
/* the notes one after the other, in the order they are listed */
function rvNoteStep(d){const ids=[...RVE.pane.querySelectorAll('.rvnote')].filter(e=>!e.closest('details:not([open])')).map(e=>e.dataset.n);if(!ids.length)return;const i=ids.indexOf(RW.note);RW.note=ids[i<0?(d>0?0:ids.length-1):clampv(i+d,0,ids.length-1)];rvGo(rvNotes().find(n=>n.id===RW.note).f0);rvPane();RVE.pane.querySelector('.rvnote.at').scrollIntoView({block:'nearest'})}
/* which way it plays. The frame after f in the range that loops, and whether a pass ends there */
const DIRS=['fwd','rev','both'],DIRN={fwd:['right','Plays forwards'],rev:['left','Plays backwards'],both:['both','Plays there and back']},rvFrom=()=>RW.dir==='rev'?rvHi():rvLo();
function rvNext(f){const lo=rvLo(),hi=rvHi();if(lo===hi)return{f:lo,end:true};if(RW.dir==='rev')return f<=lo?{f:hi,end:true}:{f:f-1};if(RW.dir!=='both')return f>=hi?{f:lo,end:true}:{f:f+1};
 if(RW.turn>0){if(f<hi)return{f:f+1};RW.turn=-1;return{f:f-1}}if(f>lo)return{f:f-1};RW.turn=1;return{f:f+1,end:true}}
/* while judging, a mark on the current round goes on to the next animation; for a moment after that a mark is not taken, so a double click cannot judge the next one unseen */
let marking=false;
async function rvMark(m){if(marking||!(RW.A||RW.msg&&RW.msg.video)||performance.now()-RW.stepT<400||RW.A&&RW.A.m.v!==rvMedia().v)return;   /* the last: a new round is there, its frames are not shown yet */
 const a=RW.a,cur=!RW.ver,v=rvRound().v,was=(marksOf(a)[v]||{}).mark||'',next=was===m?'':m,note=!!next&&!!RW.A&&!!(RW.draft.trim()||RW.why.size);RW.arm=null;marking=true;
 try{if(note)rvSave(true);if(next&&!await noteWay(a))return;if(!await tryDo(()=>moreApi('mark',{anim:akey(a),v,mark:next}),'Not saved')){if(note)toast('The note is saved, the verdict is not.','','error');return}
  if(note)toast(`${a.name}: note saved, ${next}`,['Ctrl+Z takes back the verdict only.'],'ok');if(!RW.on||RW.a.id!==a.id)return;if(!RW.queue)note||toast(next?`${a.name} ${next}`:`${a.name}: mark taken back`,next?['The same button again takes it back.']:'','ok');else if(next&&!cur)toast(`${rvName(RW.ver)} ${next}`,['That was an older round. The current one is still to be judged.'],'ok');else if(next&&cur){RW.stepT=performance.now();rvStep(1)}}finally{marking=false}}
/* the keys A and R: at once while judging; when only looking, the same key twice */
function rvMarkKey(m){if(RW.queue&&!RW.fresh)return rvMark(m);if(!(RW.A||RW.msg&&RW.msg.video))return;const id=RW.a.id+'|'+rvRound().v,t=performance.now(),K=m==='approved'?'A':'R',on=(marksOf(RW.a)[rvRound().v]||{}).mark===m;if(RW.arm&&RW.arm.m===m&&RW.arm.id===id&&t-RW.arm.t<4000){RW.fresh=false;return rvMark(m)}
 RW.arm={m,id,t};toast(`Press ${K} again to ${on?'take the mark back':m==='approved'?'approve':'reject'}`,[RW.queue?`${RW.a.name} changed a moment ago, so one press does not judge it.`:`You are only looking at ${RW.a.name}, so one press does not judge it.`])}
/* the next or previous animation of the list. While judging: of what is not judged yet; one that is passed over comes again at the end */
function rvStep(d){if(RW.queue){const k=akey(RW.a),by=x=>MORE.all.find(a=>akey(a)===x),left=x=>{const a=by(x);return a&&playable(a)&&!markOf(a)},q=RW.queue.filter(x=>x!==k&&left(x)),me=left(k)?[k]:[];
  if(!q.length){if(me.length){RW.queue=me;rvHead();toast('This is the last one left',['Approve or Reject it, or stop judging.']);return}const n=queueOf().length,all=n?`${n} older ${n===1?'one has':'ones have'} no mark yet.`:'Every render'+(ch?' of '+ch:'')+' has a mark now.';if(!RW.inside)rvClose();else if(RW.a.none){RW.queue=null;rvOpen(rvFirst())}else{RW.queue=null;rvHead()}toast('All judged. '+all,'','ok');return}
  const o=d>0?q.concat(me):[q.pop(),...me,...q];rvOpen(by(o[0]),{queue:o,inside:RW.inside});return}
 const l=rvList(rvKind()),i=l.findIndex(a=>a.id===RW.a.id);if(l.length>(i<0?0:1))rvOpen(l[i<0?(d>0?0:l.length-1):(i+d+l.length)%l.length])}
/* what is left to judge, of the chosen character, in the order of the list */
function queueOf(){return last?animsOf(last,'').filter(toJudge).map(akey):[]}
function rvRun(q,inside){const i=RW.on&&!RW.ver?q.indexOf(akey(RW.a)):-1;if(i<0){rvOpen(MORE.all.find(a=>akey(a)===q[0]),{queue:q,inside,pick:true});return}RW.queue=q.slice(i).concat(q.slice(0,i));RW.inside=inside;RW.qch=ch;RW.arm=null;rvHead()}
const noQueue=()=>toast(`Nothing to judge. Every current render${ch?' of '+ch:''} has a mark.`,'','ok');
function reviewQueue(){const q=queueOf();if(q.length)rvRun(q,RW.on);else noQueue()}
/* another character, order or "show put away" was picked while this screen is open */
MORE.relist=()=>{if(!RW.on)return;if(RW.queue){let q=queueOf();if(RW.qch===ch)q=q.filter(k=>RW.queue.includes(k));const i=q.indexOf(akey(RW.a));if(i>=0){RW.queue=q.slice(i).concat(q.slice(0,i));RW.qch=ch;rvHead();return}if(q.length){rvRun(q,RW.inside);return}RW.queue=null;noQueue()}if(!RW.a.none&&(!ch||RW.a.char===ch))rvHead();else rvOpen(rvFirst(rvKind()),{pick:true})};
/* one picked from the list: it stays a judging run when it is one of those left */
MORE.choose=a=>{const q=RW.queue,i=q&&!a.none?q.indexOf(akey(a)):-1;if(!a.none&&a.id===RW.a.id&&!RW.msg)return;if(q&&i<0)toast('Judging stopped',[`${a.name} is not one of those left to judge. The Judge button goes on with them.`]);rvOpen(a,i<0?{}:{queue:q.slice(i).concat(q.slice(0,i)),inside:RW.inside})};
function framePng(f,k){const A=RW.A,c=cv(A.w*k,A.h*k);c.x.drawImage(art(A,f,0),0,0,A.w*k,A.h*k);return c.toDataURL('image/png')}
async function rvPng(png,name,copy){const r=await tryDo(()=>api('/api/more/png',{png,name,copy}),copy?'Not copied':'Not exported');if(r)toast(copy?'Picture on the clipboard':'Picture exported',`${r.folder}/${r.file}`,'ok',inFolder)}
function sheetPng(){const A=RW.A,lo=rvLo(),n=rvHi()-lo+1,k=1,cols=Math.min(n,Math.max(1,Math.round(Math.sqrt(n*A.h/A.w*1.6)))),cw=A.w*k+8,chh=A.h*k+22,c=cv(cols*cw,Math.ceil(n/cols)*chh),x=c.x;x.fillStyle='#24242c';x.fillRect(0,0,c.width,c.height);x.fillStyle='#fff';x.font='14px "Segoe UI",sans-serif';for(let i=0;i<n;i++){const l=(i%cols)*cw,t=Math.floor(i/cols)*chh;x.drawImage(art(A,lo+i,0),l+4,t+2);x.fillText(lo+i+1,l+6,t+chh-6)}return c.toDataURL('image/png')}
/* another round or speed */
function rvTurn(k){RW.ver=k;if(RW.cmp===k)RW.cmp=k===''?((RW.a.versions||[])[0]||{}).key:'';if(RW.part&&!(rvRound().parts||[]).some(p=>p.name===RW.part))RW.part='';rvLoad({keepTime:true})}
const RVACT={close:()=>rvClose(),play:()=>{if(!RW.play&&RW.dir!=='both'&&rvNext(RW.f).end)RW.f=rvFrom();RW.play=!RW.play;RW.acc=0;rvForm()},back:()=>rvGo((RW.f-1+RW.A.n)%RW.A.n),fwd:()=>rvGo((RW.f+1)%RW.A.n),once:()=>{RW.once=!RW.once;if(RW.once){RW.f=rvFrom();RW.turn=1;RW.acc=0;RW.play=true}},dir:()=>{RW.dir=DIRS[(DIRS.indexOf(RW.dir)+1)%3];RW.turn=1;RW.acc=0},
 in:()=>{rvRange(RW.f,Math.max(RW.f,RW.out==null?RW.A.n-1:RW.out))},out:()=>{rvRange(Math.min(RW.f,RW.in==null?0:RW.in),RW.f);RW.play=true},all:()=>rvRange(null),zin:()=>{RW.fitted=false;rvZoom('in')},zout:()=>{RW.fitted=false;rvZoom('out')},fit:()=>{rvFit()},
 onion:()=>{RW.onion=!RW.onion;if(RW.onion)RW.play=false},mirror:()=>{RW.mirror=!RW.mirror;RW.cx=RW.A.w-RW.cx},sil:()=>{RW.sil=!RW.sil},grid:()=>{RW.grid=!RW.grid;RW.point=null},strip:()=>{RW.strip=!RW.strip;rvStrip();rvSize()},
 bg:b=>popMenu(b,BGS.map(([k,l])=>({k,label:l,on:RW.bg===k})).concat(['-',{k:'pick',label:'Another colour\u2026'}]),k=>{if(k!=='pick'){RW.bg=k;store.set('rvbg',k);rvDirty();return}const i=h('input',{type:'color',value:/^#/.test(RW.bg)?RW.bg:'#808080',style:'position:fixed;opacity:0;pointer-events:none'});document.body.append(i);i.oninput=()=>{RW.bg=i.value;store.set('rvbg',RW.bg);rvDirty()};i.onchange=()=>i.remove();i.click()}),
 yes:()=>rvMark('approved'),no:()=>rvMark('rejected'),char:b=>{closePick();MORE.unpick();openCharMenu(b)},pick:b=>MORE.pick(b),judge:()=>{if(RW.queue){RW.queue=null;RW.arm=null}else reviewQueue()},next:()=>rvStep(1),copyf:()=>rvPng(framePng(RW.f,1),`${RW.a.name}-f${RW.f+1}`,true),savef:()=>rvPng(framePng(RW.f,RW.z),`${RW.a.name}-f${RW.f+1}-${RW.z}x`,false),sheet:()=>rvPng(sheetPng(),`${RW.a.name}-frames-${rvLo()+1}-${rvHi()+1}`,false),
 round:b=>popMenu(b,[{k:'',label:'Current',n:ampm(RW.a.date),on:!RW.ver||RW.ver.startsWith('s:')},'-',...(RW.a.versions||[]).map(v=>({k:v.key,label:v.key,n:((marksOf(RW.a)[v.v]||{}).mark||'')+' '+ampm(v.date),on:RW.ver===v.key}))],rvTurn),
 spd:b=>popMenu(b,[{k:'',label:`${RW.a.fps||'?'} fps`,on:!RW.ver.startsWith('s:')},...(RW.a.variants||[]).map(v=>({k:'s:'+v.suffix,label:`${v.suffix} \u00b7 ${v.fps||'?'} fps`,on:RW.ver==='s:'+v.suffix}))],k=>{if(k||RW.ver.startsWith('s:'))rvTurn(k)}),
 part:b=>popMenu(b,[{k:'',label:'Whole',on:!RW.part},...(rvRound().parts||[]).map(p=>({k:p.name,label:p.name,on:RW.part===p.name}))],k=>{RW.part=k;rvLoad({keepTime:true})}),
 cmp:b=>popMenu(b,[{k:null,label:'Nothing',on:RW.cmp==null},...(RW.ver?[{k:'',label:'Current',n:ampm(RW.a.date),on:RW.cmp===''}]:[]),'-',...(RW.a.versions||[]).filter(v=>v.key!==RW.ver).map(v=>({k:v.key,label:v.key,n:ampm(v.date),on:RW.cmp===v.key}))],k=>{RW.cmp=k;if(k==null)RW.mode='one';rvOther()})};
function rvClick(e){const b=e.target.closest('button');if(!b)return;if(b.dataset.rvsp){RW.sp=+b.dataset.rvsp;rvHead();return}if(b.dataset.mode){rvMode(b.dataset.mode);return}if(b.dataset.tab){RW.tab=b.dataset.tab;rvHead();rvPane();return}
 const f=RVACT[b.dataset.rv];if(!f)return;if(!RW.A&&!['close','next','char','pick','judge','round','spd','part',...(RW.msg&&RW.msg.video?['yes','no']:[])].includes(b.dataset.rv))return;f(b);if(RW.on){rvHead();rvDirty()}}
function rvMode(m){const p=panes();if(m!=='one'&&RW.cmp==null)RW.cmp=((RW.a.versions||[]).find(v=>v.key!==RW.ver)||{}).key||null;RW.mode=m;if(!RW.B)rvOther();else if(m==='diff')rvDiffs();rvHead();if(RW.A){if(p!==panes())rvFit();rvHead();rvPane();rvDirty()}}

/* ---- the side: notes, checks, colours, what the build says */
function rvForm(){const t=RVE.pane.querySelector('.where');if(!t||!RW.A)return;const r=RW.in!=null||RW.out!=null,a=rvLo(),b=rvHi(),A=RW.A;t.textContent=(r&&a!==b?`Frames ${a+1}\u2013${b+1}`:`Frame ${(r?a:RW.f)+1}`)+(RW.box?` \u00b7 box ${RW.box[2]}\u00d7${RW.box[3]}`:'')+(RW.part?` \u00b7 ${RW.part}`:'')}
/* One note at a time: the same one again joins the one on its way, another one waits for it, and a verdict waits for those of its animation. quiet: with a verdict, which says it itself */
const NOTING=new Map(),noteIs=(k,v,n)=>JSON.stringify([k,v,n.draft.trim(),[...n.why],n.box]),noteWay=a=>Promise.all([...NOTING.values()].filter(n=>n.k===akey(a)).map(n=>n.job)).then(w=>w.every(Boolean));let noteLast=Promise.resolve();
async function rvSave(quiet){const A=RW.A,t=RW.draft.trim();if(!A)return;if(!t&&!RW.why.size&&!RW.box){toast('Nothing to save yet. Pick a reason, draw a box or write a line.','','error');return}const r=RW.in!=null||RW.out!=null,a=r?rvLo():RW.f,b=r?rvHi():RW.f,v=rvRound();
 const k=akey(RW.a),is=noteIs(k,v.v,RW),note={anim:k,v:v.v,date:v.date,a,b,ms0:Math.round(A.at[a]),ms1:Math.round(A.at[b+1]),part:RW.part,box:RW.box,reasons:[...RW.why],text:t};
 if(!NOTING.has(is)){noteLast=noteLast.then(()=>tryDo(()=>moreApi('note.add',note),'The note was not saved'));
  NOTING.set(is,{k,job:noteLast.then(ok=>{NOTING.delete(is);if(!ok)return;const d=DRAFTS.get(k);if(d&&noteIs(k,v.v,d)===is)DRAFTS.delete(k);if(RW.on&&noteIs(akey(RW.a),rvRound().v,RW)===is){RW.draft='';RW.why.clear();RW.box=null;rvPane(false,true);rvDirty()}return ok})})}
 const ok=await NOTING.get(is).job;if(!ok)return;if(quiet!==true)toast('Note saved',[`${ok.id}. Claude's sessions can read it now.`],'ok')}
function noteCard(n){const A=RW.A,when=n.f0===n.f1?`Frame ${n.f0+1}`:`Frames ${n.f0+1}\u2013${n.f1+1}`,an=n.answer,rd=[RW.a,...(RW.a.versions||[])].find(x=>x.v===n.v);
 return h('div',{class:'rvnote '+n.status+(n.id===RW.note?' at':''),'data-n':n.id},h('button',{class:'go',title:'Show this spot',onclick:()=>{RW.note=n.id;if(n.f0!==n.f1){rvRange(n.f0,n.f1);RW.f=n.f0;RW.play=true;rvHead();rvDirty()}else{rvRange(null);rvGo(n.f0)}}},`${n.id} \u00b7 ${when}`+(n.part?` \u00b7 ${n.part}`:'')+(n.box?' \u00b7 box':'')),
  (n.reasons||[]).length?h('div',{class:'rvwhy'},n.reasons.map(x=>h('span',{class:'tag'},x))):null,n.text?h('div',{},n.text):null,
  n.here?null:h('div',{class:'mute small'},`Written for ${rd?rd===RW.a?'the current round':rd.key||'another round':'an earlier round'} (${ampm(n.date)}): here the same moment`),
  an?h('div',{class:'ans'},h('span',{class:'tag '+(an.state==='fixed'?'ok':an.state==='question'?'warn':'bad')},an.state),' '+an.text):null,
  h('div',{class:'rvwhy'},h('button',{class:'mbtn',onclick:()=>tryDo(()=>moreApi('note.set',{id:n.id,status:n.status==='open'?'closed':'open'}))},n.status==='open'?'Close':'Open again'),h('button',{class:'mbtn',onclick:async()=>{if(await confirm_(`Delete note ${n.id}? Ctrl+Z brings it back while Easel is open.`,{ok:'Delete',danger:true}))tryDo(()=>moreApi('note.del',{id:n.id}))}},'Delete')))}
const rvRow=(cls,name,text,on)=>h(on?'button':'div',{class:'rvrow '+cls,onclick:on||null},h('span',{class:'d'}),h('span',{},name,text?h('small',{},text):null));
/* a build that runs or failed, in words; the rounds there are */
function rvBuildRow(){const b=MORE.build(RW.a);if(!b)return[];const t=[b.text,b.since&&'since '+ampm(b.since)].filter(Boolean).join(' \u00b7 ');return[b.state==='failed'?rvRow('bad','The last build failed',(t?t+'. ':'')+'What you see is the last finished round.'):rvRow('warn','A new round is being built',(t?t+'. ':'')+'What you see is the last finished round; the new one opens here by itself.')]}
function rvRounds(){const m=marksOf(RW.a),vs=RW.a.versions||[];return[h('b',{},'Rounds'),...[RW.a,...vs].map(x=>{const k=x===RW.a?'':x.key,mk=(m[x.v]||{}).mark;return rvRow(mk==='approved'?'ok':mk==='rejected'?'bad':'info',rvName(k)+(k===RW.ver?' (shown)':''),ampm(x.date)+(mk?' \u00b7 '+mk:''),()=>{RW.ver=k;if(RW.cmp===k)RW.cmp=k===''?(vs[0]||{}).key:'';rvLoad({keepTime:true})})}),vs.length?null:h('p',{class:'mute',style:'margin:0'},'This is its first round: there is no older one to compare with.')]}
function rvPane(focus,fresh){const P=RVE.pane,A=RW.A;if(!A){const m=RW.msg,a=RW.a;if(m&&!a.none)RW.info0='';P.replaceChildren(...(!m?[h('p',{class:'mute'},'Opening\u2026')]:a.none?[h('p',{class:'mute'},'Nothing to show here yet.')]:[...rvBuildRow(),...(RW.tab==='round'?[h('div',{class:'mute'},`${ampm(rvRound().date)} \u00b7 output/${rvRound().where}/`),...rvRounds()]:[h('p',{class:'mute'},{notes:'Notes point at a frame, and there are no frames here.',checks:'There are no frames to check.',cols:'There are no frames to count colours in.'}[RW.tab])])]).filter(Boolean));return}const keep=P.scrollTop,ta0=P.querySelector('textarea'),had=ta0&&document.activeElement===ta0,sel=had?[ta0.selectionStart,ta0.selectionEnd]:null;
 if(RW.info0!==A.m.id+A.m.v){RW.info0=A.m.id+A.m.v;RW.info=null;RW.beats=null;const id=RW.info0;api('/api/more/info',{id:A.m.id}).then(i=>{if(RW.info0===id){RW.info=i;if(MORE.beats)MORE.beats(i);rvPane();rvDirty()}}).catch(e=>toast('Checks and palette not read',e.message,'error'))}
 const out=[],o=A.stat,row=rvRow,spot=(f,box)=>()=>{RW.spot={f,box};rvGo(f)};
 if(RW.tab==='notes'){const ta=h('textarea',{placeholder:'What is wrong here? (Ctrl+Enter saves)','aria-label':'Note'});ta.value=RW.draft;ta.oninput=()=>{RW.draft=ta.value;if(RW.play)rvGo(RW.f)};   /* typing holds the frame the note is about */
  out.push(h('b',{class:'where'}),h('div',{class:'rvwhy'},MORE.s.reasons.map(w=>h('button',{class:'mbtn'+(RW.why.has(w)?' on':''),'aria-pressed':RW.why.has(w),'data-why':w,onclick:e=>{RW.why.has(w)?RW.why.delete(w):RW.why.add(w);e.target.classList.toggle('on',RW.why.has(w));e.target.setAttribute('aria-pressed',RW.why.has(w));RW.play=false;rvHead();rvForm()}},w))),ta,
   h('div',{class:'rvwhy'},h('button',{class:'pbtn pri',onclick:rvSave},'Save note'),h('button',{class:'mbtn',title:'Drag a box over the spot (X)',onclick:()=>{if(RW.box){RW.box=null;rvPane();rvDirty()}else{RW.tool='box';RW.play=false;rvHead();rvDirty()}}},RW.box?'Remove box':'Draw a box'),h('button',{class:'mbtn',title:'All open notes of this animation as text, to paste into a chat',onclick:async()=>{const r=await tryDo(()=>api('/api/more/copy-feedback',{anim:akey(RW.a)}),'Not copied');if(r)toast('Feedback on the clipboard',`${r.chars} characters`,'ok')}},'Copy all for Claude')));
  const ns=rvNotes().reverse(),op=ns.filter(n=>n.status==='open'),cl=ns.filter(n=>n.status!=='open');out.push(...op.map(noteCard));if(!op.length)out.push(h('p',{class:'mute'},'No open notes on this animation.'));if(cl.length)out.push(h('details',{class:'fold',open:P.querySelector('details[open]')?'':null},h('summary',{},`Closed (${cl.length})`),...cl.map(noteCard)))}
 else if(RW.tab==='checks'){const i=RW.info;if(i&&i.hasChecks){out.push(h('b',{},'By the build'));for(const c of i.checks)out.push(row(c.ok?'ok':'bad',c.name,c.text,c.frame?spot(clampv(c.frame-1,0,A.n-1),c.box):null))}else if(i)out.push(h('p',{class:'mute',style:'margin:0'},'The build left no checks of its own (checks.json).'));
  out.push(h('b',{},'By Easel'));if(!o)out.push(h('p',{class:'mute'},'Measuring every frame\u2026'));else{const pal=i&&(i.base.length?i.base:i.palette)||[],ok=new Set(pal.map(toC)),bad=pal.length?[...o.cols].filter(([c])=>!ok.has(c)):[],at=(p)=>[Math.max(0,p%A.w-3),Math.max(0,Math.floor(p/A.w)-3),7,7],un=A.dur.reduce((x,y)=>x+y,0)/A.n,t12=Math.abs(un-1000/12)<1.2;
   out.push(row(o.semi.length?'bad':'ok',o.semi.length?'Half-clear pixels':'Every pixel is solid or clear',o.semi.length?`${o.semi.length} frames, first in frame ${o.semi[0][0]+1}`:'',o.semi.length?spot(o.semi[0][0],at(o.semi[0][2])):null),
    row(o.edge.length?'bad':'ok',o.edge.length?'Art touches the edge of the canvas':'Nothing touches the canvas edge',o.edge.length?`${o.edge.length} frames, first in frame ${o.edge[0][0]+1}`:'',o.edge.length?spot(o.edge[0][0],at(o.edge[0][2])):null),
    pal.length?row(bad.length?'warn':'ok',bad.length?`${bad.length} colours outside the base palette`:'Only palette colours',bad.length?'See Colours':`${o.cols.size} used`,bad.length?()=>{RW.tab='cols';rvHead();rvPane()}:null):null,
    A.n>1?row(t12?'ok':'warn',t12?'12 frames a second':`${(1000/un).toFixed(1)} frames a second, not 12`,`${A.n} frames, ${(A.total/1000).toFixed(2)} s`):null);
   if(o.loop)out.push(row(!o.loop.n||o.loop.n<=o.max*1.05?'ok':'warn',!o.loop.n?'Loops without a seam':o.loop.n<=o.max*1.05?'The loop step is like the other steps':'The loop jumps',o.loop.n?`last to first frame: ${o.loop.n} pixels change, usually ${o.mid}, at most ${o.max}`:'the last frame equals the first',o.loop.n?spot(A.n-1,o.loop.box):null));
   const top=o.move.map((n,f)=>[n,f]).sort((a,b)=>b[0]-a[0]).slice(0,3).filter(x=>x[0]);if(top.length)out.push(h('b',{},'Largest steps'),...top.map(([n,f])=>row(n>o.mid*3?'warn':'info',`Frame ${f} to ${f+1}`,`${n} pixels change, usually ${o.mid}`,spot(f,null))));
   if(o.holds.length)out.push(h('b',{},'Frames that stand still'),...o.holds.map(([a,b])=>row('info',`Frames ${a+1}\u2013${b+1}`,`${b-a+1} frames, ${((A.at[b+1]-A.at[a])/1000).toFixed(2)} s`,()=>rvGo(a))));
   if(RW.B&&RW.diffs&&RW.diffs.length){const d=RW.diffs,m=Math.max(...d),f=d.indexOf(m);out.push(h('b',{},`Against ${rvName(RW.cmp)}`),row(m?'info':'ok',m?`${d.filter(x=>x).length} of ${A.n} frames differ`:'Every frame is the same',m?`most in frame ${f+1}: ${m} pixels`:'',m?()=>{rvMode('diff');rvGo(f)}:null))}else if(RW.cmp!=null)out.push(h('button',{class:'mbtn',style:'align-self:flex-start',onclick:()=>rvMode('diff')},`Count the differences to ${rvName(RW.cmp)}`))}}
 else if(RW.tab==='cols'){const i=RW.info;if(!o||!i)out.push(h('p',{class:'mute'},'Counting colours\u2026'));else{const pal=(i.base.length?i.base:i.palette).map(toC),set=new Set(pal),ex=[...o.cols.keys()].filter(c=>!set.has(c)),sw=(c,k)=>{const u=o.cols.get(c);return h('button',{class:(RW.only===c?'on ':'')+(u?'':'none'),style:'background:'+hex(c),title:`${k==null?'extra':'colour '+k} ${hex(c)}: `+(u?`in ${u.n} drawings, first in frame ${u.f+1}`:'not used'),'aria-label':hex(c),onclick:()=>{RW.only=RW.only===c?null:c;if(RW.only!=null&&u&&!RW.play)RW.f=RW.f;rvPane();rvDirty()}})};
   out.push(h('p',{class:'mute',style:'margin:0'},'Click a colour to see where it is. Click it again to stop.'),h('b',{},`${i.base.length?'Base palette':'Palette of the export'} (${pal.length})`),h('div',{class:'rvpal'},pal.map((c,k)=>sw(c,k))));
   out.push(h('b',{},`Extra colours (${ex.length})`),ex.length?h('div',{class:'rvpal'},ex.slice(0,400).map(c=>sw(c))):h('p',{class:'mute',style:'margin:0'},'None.'));if(RW.only!=null&&o.cols.get(RW.only)){const u=o.cols.get(RW.only);out.push(h('button',{class:'mbtn',style:'align-self:flex-start',onclick:()=>rvGo(u.f)},`${hex(RW.only)}: go to frame ${u.f+1}, its first`))}}}
 else{const i=RW.info,v=rvRound();out.push(...rvBuildRow());if(i&&i.stale.length)out.push(row('warn','This render is older than its drawings',i.stale.join(', ')));if(i&&i.changed.length)out.push(h('b',{},'What changed in this round'),h('ul',{style:'margin:0;padding-left:18px'},i.changed.map(x=>h('li',{},x))));if(i&&i.answers.length)out.push(h('div',{class:'mute'},'Answers notes '+i.answers.join(', ')));
  if(i&&!i.changed.length)out.push(h('p',{class:'mute',style:'margin:0'},'The build left no note about this round (round.json).'));out.push(h('div',{class:'mute'},`${A.w}\u00d7${A.h} px \u00b7 ${ampm(v.date)} \u00b7 output/${v.where}/`));if(MORE.roundExtra)out.push(...MORE.roundExtra());if(i&&!(RW.beats||[]).length)out.push(h('p',{class:'mute',style:'margin:0'},'The build marked no phases, so the time line has none.'));
  out.push(...rvRounds())}
 P.replaceChildren(...out.filter(Boolean));P.scrollTop=keep;rvForm();const ta=P.querySelector('textarea');if(ta&&(focus||had&&!fresh)){ta.focus({preventScroll:true});if(sel)ta.setSelectionRange(...sel)}}

/* ---- keys. In the Review screen, and on the card under the pointer or with the focus */
const RVKEYS=[['Space','Play or pause'],['Left / Right','One frame (with Shift: five)'],[', / .','One frame'],['Home / End','First or last frame'],['1 2 3 4','Speed 0.25x, 0.5x, 1x, 2x'],['P','Play once and stop'],['D','Forwards, backwards, there and back'],['I / O / L','Loop from here, to here, the whole animation'],['+ / - / 0','Larger, smaller, as large as fits (also Ctrl+wheel)'],['B (hold)','The other round, in the same place'],['C','One, side by side, slider, difference'],['K','Onion skin'],['M / S / G / F','Mirror, silhouette, grid, frames'],['X','Draw a box'],['Shift and drag','Measure in art pixels'],['Drag from the left or top edge','A line that stays; a double click takes it away'],['N','Write a note'],['Up / Down','The note before or after'],['A / R','Approve, reject (twice when you are only looking)'],['Ctrl+Z','Take back the last mark or note'],['Ctrl+C','Copy the frame (with Shift: as large as shown)'],['Right click / Shift+F10','Menu'],['[ / ] or Page Up / Page Down','Previous or next animation'],['/','Pick an animation'],['Esc','Back']];
const RVK={' ':'play',arrowleft:'back',arrowright:'fwd',',':'back','.':'fwd',d:'dir',p:'once',i:'in',o:'out',l:'all','+':'zin','=':'zin','-':'zout','0':'fit',k:'onion',m:'mirror',s:'sil',g:'grid',f:'strip'};
{const b=h('button',{id:'oarv',type:'button',title:'Look at any animation, large: frames, rounds, checks, notes, marks. It opens where you were last (Alt+5)','aria-haspopup':'dialog'},'Review');b.onclick=()=>rvEnter();$('#tabs').append(h('i',{class:'sep'}),b)}
addEventListener('keydown',e=>{if(e.altKey&&!e.ctrlKey&&!e.metaKey&&e.key==='5'&&!MODALS.length){e.preventDefault();if(!e.repeat)rvEnter()}});
addEventListener('keydown',e=>{if(MODALS.length||e.defaultPrevented||drOn()||$('#pickmenu,#charmenu'))return;if(RW.on&&$('#rvpick')){if(e.key==='Escape'){e.preventDefault();MORE.unpick(true)}return}const t=e.target,typing=t&&t.matches&&t.matches('textarea,input:not([type=checkbox]),select'),k=e.key.toLowerCase();
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&k==='z'&&!typing&&view!=='set'){e.preventDefault();if(!e.repeat)undoLast();return}
 if(RW.on){if(typing){if(k==='escape'){e.preventDefault();t.blur();RVE.main.focus({preventScroll:true})}else if(k==='enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();rvSave()}return}
  if(!e.altKey&&(k==='/'||(e.ctrlKey||e.metaKey)&&!e.shiftKey&&k==='f')){e.preventDefault();MORE.pick(RVE.q('.rvname'));return}if((e.ctrlKey||e.metaKey)&&!e.altKey&&k==='c'){if(String(getSelection()))return;e.preventDefault();if(!e.repeat)copyFrame(e.shiftKey);return}if(e.ctrlKey||e.metaKey||e.altKey)return;if(k==='escape'){e.preventDefault();if(RW.tool){RW.tool='';rvHead();rvDirty()}else if(RW.ruler){RW.ruler=null;rvDirty()}else rvClose();return}const st={']':1,pagedown:1,'[':-1,pageup:-1}[k];if(st){e.preventDefault();if(!e.repeat){rvStep(st);if(RW.on){rvHead();rvDirty()}}return}if(k==='a'||k==='r'){e.preventDefault();if(!e.repeat)rvMarkKey(k==='a'?'approved':'rejected');return}if(!RW.A)return;
  if((k===' '||k==='enter')&&t&&t.closest&&t.closest('button'))return;if(k==='arrowup'||k==='arrowdown'){if(RW.tab==='notes'){e.preventDefault();if(!e.repeat)rvNoteStep(k==='arrowup'?-1:1)}return}const f=RVK[k];if(k.startsWith('arrow')&&e.shiftKey&&f){e.preventDefault();rvGo((RW.f+(f==='fwd'?5:-5)+RW.A.n)%RW.A.n);return}
  if(f){if(e.repeat&&!['back','fwd','zin','zout'].includes(f))return;e.preventDefault();RVACT[f](RVE.q(`[data-rv="${f}"]`));if(RW.on){rvHead();rvDirty()}}
  else if(k==='home'||k==='end'){e.preventDefault();rvGo(k==='home'?rvLo():rvHi())}else if('1234'.includes(k)&&k){RW.sp=[.25,.5,1,2][+k-1];rvHead()}
  else if(k==='b'){if(!e.repeat&&RW.B){RW.peek=true;rvDirty()}}else if(k==='c'){const L=['one','side','slide','diff'];if((RW.a.versions||[]).length)rvMode(L[(L.indexOf(RW.mode)+1)%4])}
  else if(k==='x'){RW.tool=RW.tool?'':'box';RW.play=false;rvHead();rvDirty()}else if(k==='n'){e.preventDefault();rvNoteHere()}return}
 if(typing||e.ctrlKey||e.metaKey||e.altKey||!['anims','tests'].includes(view))return;const fc=document.activeElement&&document.activeElement.closest('.card.anim'),card=fc||document.querySelector('.view.on .card.anim:hover');if(!card)return;const btn=t&&t.closest&&t.closest('button,a,summary');
 if((k===' '||k==='enter')&&btn)return;const p=card._pl;if(k==='enter'){e.preventDefault();rvOpen(card._a);return}if(!p||!p.live)return;
 if(k===' '){e.preventDefault();if(!e.repeat)hold(p,!pst(p.id).held)}else if(['arrowleft','arrowright',',','.'].includes(k)){e.preventDefault();stepBy(p,k==='arrowleft'||k===','?-1:1)}else if('1234'.includes(k))setSpeed(p,[.25,.5,1,2][+k-1])});
addEventListener('keyup',e=>{if(e.key.toLowerCase()==='b'&&RW.peek){RW.peek=false;rvDirty()}});addEventListener('blur',()=>{if(RW.peek){RW.peek=false;rvDirty()}});
RW.bg=store.get('rvbg','theme');
/* asked when the window is closed: is anything typed or marked that was not saved? */
window.easelTyped=()=>!!(MODALS.some(m=>m.lost())||RW.on&&(RW.draft.trim()||RW.why.size||RW.box)||DRAFTS.size);
'''
