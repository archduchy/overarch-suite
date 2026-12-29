/* Timeline (Story group): a horizontal timeline of story time, replacing the old table (still the "List" choice, and
   still the only Timeline in the static bible.html, which gets no modules). Days are columns as wide as what happens in
   them; skipped days shrink to a marked gap; events sit on one axis with cards above and below (All), or in one lane per
   person or place. Only what is near the visible part is drawn, so a 1,200-chapter book stays smooth. */
(function(){
"use strict";
/* TL-PURE-START: no DOM in this part; tools/tests/test_timeline_view.py runs it in node */
const TL=(function(){
const h=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
/* a story day: a finite number, or a string that is one; anything else (missing, "", "spring", NaN) is no day */
function dayOf(v){if(typeof v==="number")return isFinite(v)?v:null;if(typeof v==="string"&&/^\s*-?\d+(\.\d+)?\s*$/.test(v))return+v;return null}
const fmtN=v=>{const r=Math.round(v*10)/10;return Number.isInteger(r)?r.toLocaleString("en-US"):String(r)};
const CARD_Z=.55,ZMIN=.01,ZMAX=2.5;
const G={RUL:44,ROWH:126,CARDH:114,STEM:22,LANEH:30,DOTS:46,LEAD:18};
function gapLabel(diff){return fmtN(diff)+" days later"}
function gapAbout(diff){const a=Math.abs(diff);if(a>=730)return"about "+fmtN(Math.round(a/365))+" years";if(a>=60)return"about "+fmtN(Math.round(a/30.4))+" months";return""}

/* events up to chapter n that match the search, with their day, a date label that belongs to that day, and `later`:
   told in a flashback chapter, or set before a day an earlier chapter had already reached */
function prep(tl,chapters,n,q,name){name=name||(x=>x);const chs={};for(const c of chapters||[])if(c&&c.n!=null)chs[c.n]=c;
 const now=new Map(),evDay=new Map();
 for(const ev of tl||[]){if(!ev)continue;const c=chs[ev.ch];if(c&&c.flashback)continue;const d=dayOf(ev.day);if(d==null)continue;const v=evDay.get(ev.ch);if(v==null||d>v)evDay.set(ev.ch,d)}
 for(const c of chapters||[]){if(!c||c.flashback)continue;const d=dayOf(c.day);if(d!=null)now.set(c.n,d)}
 for(const[ch,d]of evDay)if(!now.has(ch)&&!(chs[ch]&&chs[ch].flashback))now.set(ch,d);
 const keys=[...now.keys()].sort((a,b)=>a-b),pre=[];let mx=null;for(const k of keys){const d=now.get(k);mx=mx==null||d>mx?d:mx;pre.push(mx)}
 const seen=ch=>{let lo=0,hi=keys.length;while(lo<hi){const m=(lo+hi)>>1;if(keys[m]<ch)lo=m+1;else hi=m}return lo?pre[lo-1]:null};
 const s=String(q||"").trim().toLowerCase(),dated=[],undated=[];let total=0;
 (tl||[]).forEach((ev,i)=>{if(!ev||!(+ev.ch<=n))return;total++;const ch=+ev.ch,c=chs[ch]||{};
  const text=String(ev.event??""),where=ev.where==null||ev.where===""?"":String(ev.where),who=Array.isArray(ev.who)?ev.who.filter(w=>w!=null&&w!=="").map(String):[];
  const day=dayOf(ev.day);let date=String(ev.date??"");
  /* the model copies the chapter's date onto every event; it only describes this event when the days agree */
  if(date&&date===String(c.date??"")&&dayOf(c.day)!=null&&dayOf(c.day)!==day)date="";
  if(s){const hay=[text,where,name(where),date,"ch "+ch,...who,...who.map(name)].join("\n").toLowerCase();if(!hay.includes(s))return}
  const before=seen(ch),later=!!c.flashback||(day!=null&&before!=null&&day<before);
  const e={i,ch,text,where,who,day,date,later,before:later?before:null};(day==null?undated:dated).push(e)});
 dated.sort((a,b)=>a.day-b.day||a.ch-b.ch||a.i-b.i);undated.sort((a,b)=>a.ch-b.ch||a.i-b.i);
 return{dated,undated,total}}

/* spacing for a mode and zoom; cards only in "all" at zoom >= CARD_Z, dots otherwise */
function params(mode,z){z=Math.max(ZMIN,Math.min(ZMAX,+z||1));const cards=mode==="all"&&z>=CARD_Z;
 if(cards)return{z,cards,rows:3,cardW:Math.round(200*Math.min(1.15,Math.max(.95,z))),cardOff:14,cardGap:10,step:Math.max(16,32*z),gapW:104,dayPad:26,minDay:0,labMin:84};
 const f=mode==="all"?z/CARD_Z:z;
 return{z,cards:false,rows:0,cardW:0,cardOff:0,cardGap:0,step:Math.max(.6,(mode==="all"?18:34)*f),gapW:Math.max(12,Math.round(104*Math.min(1,f))),dayPad:Math.max(1.5,22*Math.min(1,f)),minDay:Math.min(40,Math.max(3,40*f)),labMin:84}}

/* x for every dated event (sorted by day), day columns and gap blocks. With cards, each card gets a lane (rows above
   and below the axis, see the waves below). Cards never cross into the next day's column; `crossings` counts stems
   that pass behind a nearer card (none, by construction; the tests recount it). */
function layout(evs,p){let crossings=0,wave=0;const items=[],days=[],gaps=[],L=p.cards?p.rows*2:0,end=new Array(L).fill(-1e12);let x=G.LEAD,usedA=0,usedB=0,lastLab=-1e12,i=0;
 while(i<evs.length){const d=evs[i].day;let j=i;while(j<evs.length&&evs[j].day===d)j++;
  if(days.length){const pd=days[days.length-1].day,diff=d-pd;if(diff>1){const label=gapLabel(diff),lw=Math.ceil(label.length*6.6+24),w=p.cards?Math.max(p.gapW,lw):p.gapW;x=Math.round(x);
   gaps.push({x,w,lw,diff,from:pd,to:d,label,about:gapAbout(diff)});x+=w}}
  const x0=x;let px=x+p.dayPad,maxEnd=x0,k0=items.length;
  /* cards go in waves of up to 2 x rows events: outer rows first, nearer rows after, so a nearer card always starts
     right of the stems that pass it and no stem runs behind another card; a wave starts once its rows are clear */
  for(let k=i;k<j;){const w=p.cards?Math.min(L,j-k):1,wr=Math.ceil(w/2);
   if(p.cards){let need=-1e12;for(let l=0;l<wr*2;l++)need=Math.max(need,end[l]);px=Math.max(px,need+p.cardGap+p.cardOff)}
   for(let t=0;t<w;t++,k++){let lane=-1;
    const X=Math.round(px);
    if(p.cards){const row=wr-1-(t>>1),sd=(t+wave)%2;lane=row*2+sd;
     for(let r=0;r<row;r++)if(end[r*2+sd]>X-1)crossings++;
     end[lane]=X-p.cardOff+p.cardW;maxEnd=Math.max(maxEnd,end[lane]);if(sd)usedB=Math.max(usedB,row+1);else usedA=Math.max(usedA,row+1)}
    items.push({e:evs[k],x:X,lane,k:items.length});maxEnd=Math.max(maxEnd,X);px+=p.step}
   wave++}
  const x1=Math.max(maxEnd+p.dayPad,x0+p.minDay,x0+2*p.dayPad);
  const lab=x0-lastLab>=p.labMin;if(lab)lastLab=x0;days.push({day:d,x:x0,w:x1-x0,n:j-i,first:k0,lab});x=x1;i=j}
 return{items,days,gaps,width:Math.ceil(x+G.LEAD),usedA,usedB,p,crossings}}

/* label under a day mark: one date label, the part all its labels share ("Monday"), or the first one */
function daySub(evs){const ds=[...new Set(evs.map(e=>e.date).filter(Boolean))];if(!ds.length)return"";if(ds.length===1)return ds[0];
 const parts=ds.map(s=>s.split(",")[0].trim());return parts.every(x=>x===parts[0])?parts[0]:ds[0]}

/* lanes for "By person" / "By place": busiest first, then by first appearance, then name; idx = items in x order */
function lanes(items,kind,name){name=name||(x=>x);const by=new Map();
 for(const it of items){const ids=kind==="place"?(it.e.where?[it.e.where]:[]):it.e.who;for(const id of new Set(ids)){let l=by.get(id);if(!l)by.set(id,l={id,name:String(name(id)),idx:[]});l.idx.push(it.k)}}
 return[...by.values()].sort((a,b)=>b.idx.length-a.idx.length||a.idx[0]-b.idx[0]||(a.name<b.name?-1:a.name>b.name?1:0))}

/* the largest zoom whose layout fits the width (layout width never shrinks as zoom grows) */
function fitZoom(evs,mode,width){if(!evs.length)return 1;const w=z=>layout(evs,params(mode,z)).width;if(w(ZMIN)>=width)return ZMIN;
 let lo=ZMIN,hi=mode==="all"?1.6:2.5;if(w(hi)<=width)return hi;for(let t=0;t<26;t++){const m=(lo+hi)/2;if(w(m)<=width)lo=m;else hi=m}return lo}

/* first index in a sorted-by-x list with x >= v */
function lower(arr,v,get){let lo=0,hi=arr.length;while(lo<hi){const m=(lo+hi)>>1;if(get(arr[m])<v)lo=m+1;else hi=m}return lo}

/* geometry of one card in "all" mode: {left, top, stemTop, stemH} relative to the inner box */
function cardBox(it,L){const axis=axisY(L),side=it.lane%2,row=it.lane>>1,p=L.p;
 const top=side?axis+G.STEM+row*G.ROWH:axis-G.STEM-G.CARDH-row*G.ROWH;
 return{left:it.x-p.cardOff,top,w:p.cardW,h:G.CARDH,stemTop:side?axis:top+G.CARDH,stemH:side?top-axis:axis-top-G.CARDH}}
function axisY(L){return L.p.cards?G.RUL+10+L.usedA*G.ROWH+G.STEM:G.RUL+G.DOTS}
function height(L,nLanes){if(nLanes!=null)return G.RUL+10+nLanes*G.LANEH+10;return L.p.cards?axisY(L)+G.STEM+L.usedB*G.ROWH+10:axisY(L)+G.DOTS}

/* one event card; o = {name, av, ini, isEnt, attrs, cls} (page helpers, passed in so this stays testable) */
function cardHtml(e,o){const nm=o.name||(x=>x),ent=o.isEnt||(()=>false);
 const who=e.who.slice(0,4).map(w=>`<span class="av xs oatl-av${ent(w)?" oatl-go":""}" style="${h(o.av?o.av(w):"")}"${ent(w)?` data-go="e:${h(w)}"`:""} title="${h(nm(w))}">${h(o.ini?o.ini(nm(w)):nm(w).slice(0,2))}</span>`).join("")
  +(e.who.length>4?`<span class="oatl-more" title="${h(e.who.slice(4).map(nm).join(", "))}">+${e.who.length-4}</span>`:"");
 const pl=e.where?`<span class="oatl-pl${ent(e.where)?" oatl-go":""}"${ent(e.where)?` data-go="e:${h(e.where)}"`:""} title="${h(nm(e.where))}">${h(nm(e.where))}</span>`:'<span class="oatl-pl"></span>';
 const notch=o.notch?`<i class="oatl-notch ${o.notch}" style="left:${+o.notchX}px"></i>`:"";
 return`<div class="oatl-card clk${e.later?" later":""}${o.cls||""}" data-ch="${+e.ch}"${o.attrs||""}>${notch}<div class="oatl-tx">${e.later?'<span class="oatl-flag">Told later</span> ':""}${h(e.text)}</div>${pl}<div class="oatl-meta"><span class="oatl-who">${who}</span><span class="chn oatl-ch">Ch ${+e.ch}</span></div></div>`}

/* the hover / focus tip: everything about one event, full text */
function tipHtml(e,o){const nm=o&&o.name||(x=>x);const head=[`Chapter ${+e.ch}`,e.day!=null?"Day "+fmtN(e.day):"No day given",e.date].filter(Boolean).map(h).join('<span class="sep">|</span>');
 return`<div class="oatl-th">${head}</div><div class="oatl-tt">${h(e.text)}</div>${e.where?`<div class="oatl-tm">Where: ${h(nm(e.where))}</div>`:""}${e.who.length?`<div class="oatl-tm">Who: ${h(e.who.map(nm).join(", "))}</div>`:""}`
  +(e.later?`<div class="oatl-tm oatl-tl">${h(toldLater(e))}</div>`:"")}
function toldLater(e){if(e.before!=null&&e.day!=null&&e.before>e.day){const d=e.before-e.day;
  return`Told in chapter ${+e.ch}, but happens ${fmtN(d)} ${d===1?"day":"days"} earlier (the story had already reached day ${fmtN(e.before)}).`}
 return`Told in chapter ${+e.ch}, a flashback chapter.`}

return{toldLater,h,dayOf,fmtN,gapLabel,gapAbout,prep,params,layout,daySub,lanes,fitZoom,lower,cardBox,axisY,height,cardHtml,tipHtml,G,CARD_Z,ZMIN,ZMAX}})();
/* TL-PURE-END */

if(typeof views!=="object"||typeof views.Timeline!=="function")return;  /* not the app page */
const OLD=views.Timeline,H=TL.h,G=TL.G;
const ST={};   /* per book: {mode, z, sl, act, allLanes, allND} (kept for the session, like the other views' choices) */
const st=()=>{const k=OA.cur()||"";return ST[k]||(ST[k]={mode:"all",z:1,sl:0,act:-1,allLanes:false,allND:false,fit:false})};
const MODES=[["all","All"],["person","By person"],["place","By place"],["list","List"]];
const LANES_SHOWN=40,ND_SHOWN=60;
/* Windows' setting, or the app's own "Reduce motion" (95-motion.js puts oa-reduced on the page for it) */
const reduce=()=>document.documentElement.classList.contains("oa-reduced")||!!(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);
const isEnt=id=>!!(E&&E[id]);
const COPTS={name:nm,av,ini,isEnt};
let M=null;   /* the mounted timeline: {wrap, vp, inner, key, L, lanes, ...} */
const perf={layoutMs:0,drawMs:[],draws:0};

function toolbar(s){return`<div class="oatl-bar"><span class="seg2 oatl-modes" role="group" aria-label="Arrange">${MODES.map(([k,l])=>`<button class="${s.mode===k?"on":""}" data-tlm="${k}" aria-pressed="${s.mode===k}">${l}</button>`).join("")}</span>
 <span class="oatl-info mute" id="oatl-info"></span><span class="oatl-sp"></span>${s.mode==="list"?"":`<span class="oatl-zoom"><button class="pbtn oatl-zb" data-tlz="out" title="Zoom out (Ctrl + wheel)" aria-label="Zoom out">${lu("minus",15)}</button><span class="oatl-zv mute" id="oatl-zv"></span><button class="pbtn oatl-zb" data-tlz="in" title="Zoom in (Ctrl + wheel)" aria-label="Zoom in">${lu("plus",15)}</button><button class="pbtn" data-tlz="fit" title="Fit the whole timeline in the window">Fit</button></span>`}</div>`}
views.Timeline=function(n){if(!D)return OLD(n);const s=st();
 if(s.mode==="list")return`<div class="oatl-wrap" id="oatl-wrap" data-mode="list">${toolbar(s)}${OLD(n)}</div>`;
 return`<div class="oatl-wrap" id="oatl-wrap" data-mode="${s.mode}">${toolbar(s)}
 <div class="card oatl-cardbox"><div class="oatl-empty" id="oatl-empty" hidden></div><div class="oatl-row" id="oatl-row"><div class="oatl-labels" id="oatl-labels" hidden></div>
 <div class="oatl-vp" id="oatl-vp" tabindex="0" role="region" aria-roledescription="timeline" aria-label="Timeline. Arrow keys step through events, Enter opens the chapter."><div class="oatl-in" id="oatl-in"><div class="oatl-bg"></div><svg class="oatl-lines" aria-hidden="true"></svg><div class="oatl-ax"></div><div class="oatl-lab"></div><div class="oatl-fg"></div></div></div></div>
 <div class="oatl-ov" id="oatl-ov" hidden></div><p class="oatl-hint mute">Drag or scroll to move sideways. Ctrl + wheel zooms. Arrow keys step through events.</p></div>
 <div id="oatl-nd"></div><div class="oatl-live" id="oatl-live" aria-live="polite"></div></div>`};

/* ---------- mount / relayout ---------- */
function mount(){const wrap=$("oatl-wrap");if(!wrap){hideTip();M=null;return}const s=st(),n=+at.value,qq=q.value.trim();
 if(!M||M.wrap!==wrap){M={wrap,key:""};bindBar(wrap);if(s.mode!=="list")bindVp()}
 if(s.mode==="list"){const all=D.timeline.filter(x=>x.ch<=n).length;$("oatl-info").textContent=all?plural(all,"event"):"";return}
 const key=[OA.cur(),n,qq,s.mode].join("\u0001");
 if(M.key!==key||M.D!==D){M.key=key;M.D=D;M.P=TL.prep(D.timeline,D.chapters,n,qq,nm);M.zKey=null;
  /* the highlight is a place in the list: in a changed list it stays with its event, or goes */
  if(s.act>=0){const a=s.ae,l=M.P.dated,same=e=>a&&e.ch===a.ch&&e.day===a.day&&e.text===a.text,i=l.findIndex(e=>same(e)&&e.i===a.i);s.act=i>=0?i:l.findIndex(same)}}
 relayout(s.z,null)}
function relayout(z,anchor){const s=st(),P=M.P,vp=M.vp;s.z=Math.max(TL.ZMIN,Math.min(TL.ZMAX,z));
 const em=$("oatl-empty"),row=$("oatl-row");
 if(!P.dated.length){row.hidden=true;$("oatl-ov").hidden=true;M.wrap.querySelector(".oatl-hint").hidden=true;em.hidden=false;
  em.innerHTML=P.total?`<div class="empty">${q.value.trim()?"No event with a day matches this search.":"No event up to this chapter has a story day."}${P.undated.length?" The ones without a day are listed below.":""}</div>`
   :`<div class="empty">${D.timeline.length?"No event up to this chapter.":"No timeline events yet. They come from the <code>timeline:</code> list in each chapter's fact file."}</div>`;
  M.L=null;info();drawND();return}
 row.hidden=false;em.hidden=true;M.wrap.querySelector(".oatl-hint").hidden=false;
 if(s.fit){s.z=TL.fitZoom(P.dated,s.mode,Math.max(200,vp.clientWidth-4));s.fit=false}
 const zk=s.mode+"|"+s.z;let L=M.L;
 if(M.zKey!==zk){const t0=performance.now();L=TL.layout(P.dated,TL.params(s.mode==="all"?"all":"lanes",s.z));perf.layoutMs=performance.now()-t0;M.zKey=zk;M.L=L;
  M.lanes=s.mode==="all"?null:TL.lanes(L.items,s.mode,nm);M.drawn=null}
 const nl=M.lanes?Math.min(M.lanes.length,s.allLanes?M.lanes.length:LANES_SHOWN):null;M.nl=nl;
 M.inner.style.width=L.width+"px";M.inner.style.height=TL.height(L,nl)+"px";
 const ax=M.inner.querySelector(".oatl-ax");ax.hidden=!!M.lanes;if(!M.lanes)ax.style.top=TL.axisY(L)+"px";
 paintLabels();
 /* keep the anchored event where it was on screen, or the old scroll position */
 M.svg.setAttribute("width",L.width);M.svg.setAttribute("height",TL.height(L,nl));
 if(anchor){const it=L.items[Math.min(anchor.k,L.items.length-1)];vp.scrollLeft=it?it.x-anchor.off:0}else vp.scrollLeft=s.sl||0;
 if(s.act>=L.items.length)s.act=-1;
 info();draw(true);drawOV();drawND()}
function info(){const s=st(),P=M.P,el=$("oatl-info");if(el){const d=P.dated;
  el.textContent=d.length?`${plural(d.length,"event")}, day ${TL.fmtN(d[0].day)} to ${TL.fmtN(d[d.length-1].day)}${P.undated.length?`, ${P.undated.length} with no day`:""}`:P.undated.length?`${plural(P.undated.length,"event")} with no day`:""}
 const zv=$("oatl-zv");if(zv)zv.textContent=Math.round(s.z*100)+"%"}

/* ---------- drawing (only what is near the visible part) ---------- */
function draw(force){if(!M||!M.L)return;const vp=M.vp,cw=vp.clientWidth||800,sl=vp.scrollLeft;
 if(!force&&M.drawn&&sl>=M.drawn[0]+cw*.25&&sl+cw<=M.drawn[1]-cw*.25)return;
 const t0=performance.now(),A=sl-cw,B=sl+2*cw;M.drawn=[A,B];const L=M.L,p=L.p,s=st(),bg=[],lab=[],fg=[],stems=[],pts=[];
 const H0=TL.height(L,M.nl);
 /* day columns, ruler labels and gap blocks */
 const di=Math.max(0,TL.lower(L.days,A,d=>d.x+d.w));
 for(let i=di;i<L.days.length&&L.days[i].x<=B;i++){const d=L.days[i];
  bg.push(`<div class="oatl-day${(i%2)?" odd":""}" style="left:${d.x}px;width:${d.w}px;height:${H0}px"></div>`);
  if(d.lab){const lw=Math.min(Math.max(d.w-10,70),260),sub=TL.daySub(L.items.slice(d.first,d.first+d.n).map(x=>x.e));
   lab.push(`<div class="oatl-dl" style="left:${d.x}px;max-width:${lw}px"><b>Day ${H(TL.fmtN(d.day))}</b>${sub?`<span>${H(sub)}</span>`:""}</div>`)}}
 const gi=Math.max(0,TL.lower(L.gaps,A,g=>g.x+g.w));
 for(let i=gi;i<L.gaps.length&&L.gaps[i].x<=B;i++){const g=L.gaps[i],t=g.label+(g.about?` (${g.about})`:"")+`: no events between day ${TL.fmtN(g.from)} and day ${TL.fmtN(g.to)}`;
  bg.push(`<div class="oatl-gap" style="left:${g.x}px;width:${g.w}px;height:${H0}px" title="${H(t)}"></div>`);if(g.w>=g.lw)lab.push(`<span class="oatl-gl" style="left:${g.x+g.w/2}px;top:${M.lanes?G.RUL+4:TL.axisY(L)-9}px" title="${H(t)}">${H(g.label)}</span>`)}
 const i0=Math.max(0,TL.lower(L.items,A-(p.cardW||0),x=>x.x)),its=[];for(let i=i0;i<L.items.length&&L.items[i].x<=B;i++)its.push(L.items[i]);
 let svg="";
 if(!M.lanes){
  if(p.cards){const axis=TL.axisY(L);
   for(const it of its){const b=TL.cardBox(it,L),on=it.k===s.act;
 stems.push(`<i class="oatl-stem${on?" on":""}" data-k="${it.k}" style="left:${it.x}px;top:${b.stemTop}px;height:${b.stemH}px"></i>`);
 pts.push(`<i class="oatl-pt${it.e.later?" later":""}${on?" on":""}" data-k="${it.k}" style="left:${it.x}px;top:${axis}px"></i>`);
    fg.push(TL.cardHtml(it.e,{...COPTS,notch:it.lane%2?"oatl-nt":"oatl-nb",notchX:p.cardOff-1,cls:(on?" on":"")+(it.lane%2?" below":" above"),attrs:` data-k="${it.k}" style="left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px"`}))}}
  else fg.push(...buckets(its,TL.axisY(L),null))}
 else{const y0=G.RUL+10,lanes=M.lanes.slice(0,M.nl),dots=p.step<11,paths=[];
  for(let li=0;li<lanes.length;li++){const ln=lanes[li],y=y0+li*G.LANEH+G.LANEH/2,col=`hsl(${hue(ln.id)} 70% 62%)`;
   const ix=ln.idx,a=Math.max(0,TL.lower(ix,A,k=>L.items[k].x)-1),vis=[];let solid="",dash="";
   for(let j=a;j<ix.length;j++){const it=L.items[ix[j]];if(it.x>B)break;if(it.x>=A-12)vis.push(it);
    /* a line to this person's or place's next point; dashed when it crosses skipped days */
    if(j+1<ix.length){const nx=L.items[ix[j+1]];if(nx.x>=A){const seg=`M${it.x} ${y}H${nx.x}`;if(nx.e.day-it.e.day>1)dash+=seg;else solid+=seg}}}
   if(solid)paths.push(`<path d="${solid}" style="stroke:${col}"/>`);if(dash)paths.push(`<path class="dash" d="${dash}" style="stroke:${col}"/>`);
   if(dots)fg.push(...buckets(vis,y,col));
   else for(const it of vis)fg.push(`<i class="oatl-pt lane${it.e.later?" later":""}${it.k===s.act?" on":""}" data-k="${it.k}" style="left:${it.x}px;top:${y}px;--c:${col}"></i>`)}
  svg=paths.join("")}
 /* back to front: columns, lines, axis, labels, then stems, points and cards (cards last, so on top) */
 M.bg.innerHTML=bg.join("");M.lab.innerHTML=lab.join("");M.fg.innerHTML=stems.join("")+pts.join("")+fg.join("");M.svg.innerHTML=svg;
 const ms=performance.now()-t0;perf.draws++;if(perf.drawMs.length<400)perf.drawMs.push(ms);drawOVwin()}
/* far out, points closer than 8 px become one dot sized by how many events it holds; a click zooms in on it */
function buckets(its,y,col){const out=[],W=8;let cur=null;const flush=()=>{if(!cur)return;const c=cur.list.length,x=Math.round(cur.sx/c);
  if(c===1){const it=cur.list[0];out.push(`<i class="oatl-pt${col?" lane":""}${it.e.later?" later":""}${it.k===st().act?" on":""}" data-k="${it.k}" style="left:${x}px;top:${y}px${col?";--c:"+col:""}"></i>`)}
  else{const r=2*Math.round(Math.min(18,7+Math.sqrt(c)*2)/2);out.push(`<i class="oatl-bk${col?" lane":""}" data-b="${cur.list.map(x=>x.k).join(",")}" style="left:${x}px;top:${y}px;width:${r}px;height:${r}px${col?";--c:"+col:""}"></i>`)}cur=null};
 for(const it of its){const b=Math.floor(it.x/W);if(cur&&cur.b!==b)flush();if(!cur)cur={b,list:[],sx:0};cur.list.push(it);cur.sx+=it.x}flush();return out}
function paintLabels(){const lb=$("oatl-labels"),s=st();if(!M.lanes){lb.hidden=true;lb.innerHTML="";return}lb.hidden=false;
 const ls=M.lanes.slice(0,M.nl),more=M.lanes.length-ls.length;
 lb.innerHTML=`<div class="oatl-lh" style="height:${G.RUL+10}px">${s.mode==="person"?"People":"Places"} <span class="mute">${M.lanes.length}</span></div>`+ls.map(l=>`<div class="oatl-ln${isEnt(l.id)?" oatl-go":""}"${isEnt(l.id)?` data-go="e:${H(l.id)}"`:""} title="${H(l.name)}: ${plural(l.idx.length,"event")}">${s.mode==="person"?`<span class="av xs" style="${H(av(l.id))}">${H(ini(l.name))}</span>`:`<i class="oatl-sw" style="background:hsl(${hue(l.id)} 70% 62%)"></i>`}<span class="oatl-lname">${H(l.name)}</span><span class="oatl-lc">${l.idx.length}</span></div>`).join("")
  +(more>0||s.allLanes&&M.lanes.length>LANES_SHOWN?`<button class="pbtn oatl-morel" data-tlmore="lanes">${s.allLanes?"Show fewer":"Show all "+M.lanes.length}</button>`:"")
  +(M.lanes.length?"":`<div class="oatl-ln mute">${s.mode==="person"?"No people":"No places"} in these events</div>`)}

/* ---------- overview strip (long books) ---------- */
function drawOV(){const ov=$("oatl-ov"),L=M.L,cw=M.vp.clientWidth;if(!L||L.width<=cw*1.3){ov.hidden=true;ov.innerHTML="";return}ov.hidden=false;
 const B=Math.max(40,Math.min(240,Math.floor((ov.clientWidth||cw)/4))),bins=new Array(B).fill(0);for(const it of L.items)bins[Math.min(B-1,Math.floor(it.x/L.width*B))]++;
 const mx=Math.max(...bins,1);
 ov.innerHTML=`<svg viewBox="0 0 ${B} 20" preserveAspectRatio="none" aria-hidden="true">${bins.map((v,i)=>v?`<rect x="${i+.1}" y="${20-Math.max(2,v/mx*20)}" width=".8" height="${Math.max(2,v/mx*20)}"/>`:"").join("")}</svg><i class="oatl-win"></i>`;
 ov.title="Overview: drag or click to move";drawOVwin()}
function drawOVwin(){const ov=$("oatl-ov");if(!ov||ov.hidden||!M||!M.L)return;const w=ov.querySelector(".oatl-win");if(!w)return;const L=M.L,vp=M.vp;
 w.style.left=(vp.scrollLeft/L.width*100)+"%";w.style.width=Math.max(1,vp.clientWidth/L.width*100)+"%"}

/* ---------- "No day given" ---------- */
function drawND(){const el=$("oatl-nd"),s=st(),u=M.P.undated;if(!u.length){el.innerHTML="";return}const show=s.allND?u:u.slice(0,ND_SHOWN);
 el.innerHTML=`<div class="card oatl-nd"><div class="chead"><h3>No day given</h3><span class="mute">${plural(u.length,"event")}</span></div><p class="mute oatl-ndp">These events have no story day in their fact files, so they are not placed on the timeline.</p>
 <div class="oatl-grid">${show.map((e,i)=>TL.cardHtml(e,{...COPTS,attrs:` data-u="${i}"`})).join("")}</div>${u.length>ND_SHOWN?`<button class="pbtn oatl-morel" data-tlmore="nd">${s.allND?"Show fewer":"Show all "+u.length}</button>`:""}</div>`}

/* ---------- tip (hover and keyboard focus) ---------- */
let TIP=null;
/* r: what the tip is about; o.avoid: rects it must not cover (the card, its stem and point); o.prefer: "above" or
   "below" (away from the axis), then right, then left; the first spot that fits in the window and covers nothing wins */
function showTip(html,r,o){o=o||{};if(!TIP){TIP=document.createElement("div");TIP.className="oatl-tip";TIP.setAttribute("role","tooltip");document.body.appendChild(TIP)}
 TIP.innerHTML=html;TIP.style.display="block";const w=TIP.offsetWidth,hh=TIP.offsetHeight,top=Math.ceil(($("chromebar")||{getBoundingClientRect:()=>({bottom:0})}).getBoundingClientRect().bottom)+6;
 const cx=x=>Math.max(8,Math.min(innerWidth-w-8,x)),avoid=(o.avoid||[r]).filter(Boolean);
 const spots={above:[cx(r.left+r.width/2-w/2),r.top-hh-10],below:[cx(r.left+r.width/2-w/2),r.bottom+10],right:[r.right+12,Math.max(top,Math.min(innerHeight-hh-8,r.top))],left:[r.left-w-12,Math.max(top,Math.min(innerHeight-hh-8,r.top))]};
 const order=o.prefer==="below"?["below","right","left","above"]:["above","right","left","below"];
 const fits=([x,y])=>x>=4&&x+w<=innerWidth-4&&y>=top&&y+hh<=innerHeight-4,clear=([x,y])=>avoid.every(a=>x>=a.right+2||x+w<=a.left-2||y>=a.bottom+2||y+hh<=a.top-2);
 const pick=order.map(k=>spots[k]).find(s=>fits(s)&&clear(s))||order.map(k=>spots[k]).find(fits)||spots[order[0]];
 TIP.style.left=Math.round(pick[0])+"px";TIP.style.top=Math.round(pick[1])+"px"}
function tipNear(k,el){const fg=M&&M.fg;if(!fg||k==null)return showTip(tipFor(el),el.getBoundingClientRect());
 const card=fg.querySelector(`.oatl-card[data-k="${k}"]`),pt=fg.querySelector(`.oatl-pt[data-k="${k}"]`),stem=fg.querySelector(`.oatl-stem[data-k="${k}"]`);
 const anchor=(card||pt||el).getBoundingClientRect();
 showTip(TL.tipHtml(M.L.items[+k].e,COPTS),anchor,{prefer:card&&card.classList.contains("below")?"below":"above",avoid:[card,pt,stem].filter(Boolean).map(x=>x.getBoundingClientRect())})}
function hideTip(){if(TIP)TIP.style.display="none"}
function tipFor(el){if(!M)return null;if(el.dataset.k!=null&&M.L)return TL.tipHtml(M.L.items[+el.dataset.k].e,COPTS);if(el.dataset.u!=null&&M.P.undated[+el.dataset.u])return TL.tipHtml(M.P.undated[+el.dataset.u],COPTS);
 if(el.dataset.b){const its=el.dataset.b.split(",").map(k=>M.L.items[+k]).filter(Boolean),list=its.slice(0,5);
  return`<div class="oatl-th">${plural(its.length,"event")}<span class="sep">|</span>Day ${H(TL.fmtN(its[0].e.day))}${its[its.length-1].e.day!==its[0].e.day?" to "+H(TL.fmtN(its[its.length-1].e.day)):""}</div>${list.map(it=>`<div class="oatl-tm">Ch ${+it.e.ch}: ${H(it.e.text.length>90?it.e.text.slice(0,88)+"...":it.e.text)}</div>`).join("")}${its.length>5?`<div class="oatl-tm mute">and ${its.length-5} more. Click to zoom in.</div>`:'<div class="oatl-tm mute">Click to zoom in.</div>'}`}return null}

/* ---------- events ---------- */
function bindBar(wrap){wrap.onclick=ev=>{const m=ev.target.closest("[data-tlm]");if(m){const s=st();if(s.mode!==m.dataset.tlm){s.mode=m.dataset.tlm;s.sl=0;s.act=-1;hideTip();render()}return}
  const z=ev.target.closest("[data-tlz]");if(z&&M&&M.L){const s=st(),k=z.dataset.tlz;if(k==="fit"){s.fit=true;M.zKey=null;relayout(s.z,null);M.vp.scrollLeft=0;return}zoomAt((k==="in"?1.5:1/1.5)*s.z,M.vp.clientWidth/2);return}
  const mo=ev.target.closest("[data-tlmore]");if(mo){const s=st();if(mo.dataset.tlmore==="lanes"){s.allLanes=!s.allLanes;relayout(s.z,null)}else{s.allND=!s.allND;drawND()}}};
 wrap.addEventListener("mouseover",ev=>{const t=ev.target.closest("[data-k],[data-u],[data-b]");if(!t||!wrap.contains(t)){if(!ev.target.closest(".oatl-vp:focus"))hideTip();return}if(t.dataset.k!=null&&M&&M.L&&M.fg.contains(t))tipNear(t.dataset.k,t);else{const ht=tipFor(t);if(ht)showTip(ht,t.getBoundingClientRect())}hl(t.dataset.k,true)});
 wrap.addEventListener("mouseout",ev=>{const t=ev.target.closest("[data-k],[data-u],[data-b]");if(t&&!(ev.relatedTarget&&t.contains(ev.relatedTarget))){hideTip();hl(t.dataset.k,false)}})}
function hl(k,on){if(k==null||!M)return;M.wrap.querySelectorAll(`[data-k="${+k}"]`).forEach(e=>e.classList.toggle("hov",on))}
function zoomAt(z,localX){const s=st(),vp=M.vp,L=M.L;if(!L)return;z=Math.max(TL.ZMIN,Math.min(TL.ZMAX,z));if(Math.abs(z-s.z)<1e-4)return;
 const xAt=vp.scrollLeft+localX,i=Math.min(L.items.length-1,TL.lower(L.items,xAt,x=>x.x)),it=L.items[i];let anchor=null;
 /* items keep their order at every zoom, so the event nearest the pointer keeps its index and its place on screen */
 if(it){const prev=L.items[i-1],pick=prev&&Math.abs(prev.x-xAt)<Math.abs(it.x-xAt)?prev:it;anchor={k:pick.k,off:pick.x-vp.scrollLeft}}
 relayout(z,anchor);st().sl=vp.scrollLeft}
function bindVp(){const vp=$("oatl-vp"),inner=$("oatl-in");M.vp=vp;M.inner=inner;M.bg=inner.querySelector(".oatl-bg");M.fg=inner.querySelector(".oatl-fg");M.lab=inner.querySelector(".oatl-lab");M.svg=inner.querySelector(".oatl-lines");
 let raf=0;vp.addEventListener("scroll",()=>{st().sl=vp.scrollLeft;hideTip();if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw(false);drawOVwin()})},{passive:true});
 vp.addEventListener("wheel",ev=>{if(!M||!M.L)return;const k=zk(vp);
  if(ev.ctrlKey){ev.preventDefault();const r=vp.getBoundingClientRect();zoomAt(st().z*Math.exp(-Math.max(-60,Math.min(60,ev.deltaY))*.006),(ev.clientX-r.left)/k);return}
  const lanes=st().mode!=="all",dx=Math.abs(ev.deltaX)>Math.abs(ev.deltaY)?ev.deltaX:(lanes&&!ev.shiftKey?0:ev.deltaY);if(!dx)return;
  const max=vp.scrollWidth-vp.clientWidth;if((dx<0&&vp.scrollLeft<=0)||(dx>0&&vp.scrollLeft>=max-1))return;ev.preventDefault();vp.scrollLeft+=dx},{passive:false});
 /* drag to move (both ways in lanes: the page scrolls up and down) */
 let dg=null;vp.addEventListener("pointerdown",ev=>{if(ev.button!==0)return;dg={x:ev.clientX,y:ev.clientY,sl:vp.scrollLeft,st:$("scroller").scrollTop,id:ev.pointerId,moved:false}});
 vp.addEventListener("pointermove",ev=>{if(!dg||ev.pointerId!==dg.id)return;const k=zk(vp),dx=ev.clientX-dg.x,dy=ev.clientY-dg.y;
  if(!dg.moved&&Math.abs(dx)+Math.abs(dy)>5){dg.moved=true;try{vp.setPointerCapture(dg.id)}catch(e){}vp.classList.add("drag");hideTip()}
  if(dg.moved){vp.scrollLeft=dg.sl-dx/k;if(st().mode!=="all")$("scroller").scrollTop=dg.st-dy}});
 const up=ev=>{if(!dg)return;if(dg.moved){M.noClick=true;setTimeout(()=>{if(M)M.noClick=false},0)}vp.classList.remove("drag");dg=null};
 vp.addEventListener("pointerup",up);vp.addEventListener("pointercancel",up);
 vp.addEventListener("click",ev=>{if(M&&M.noClick){ev.stopPropagation();ev.preventDefault();M.noClick=false;return}
  const b=ev.target.closest("[data-b]");if(b){ev.stopPropagation();const ks=b.dataset.b.split(",").map(Number),a=ks[0],c=ks[ks.length-1],L=M.L,x=(L.items[a].x+L.items[c].x)/2;
   zoomAt(Math.min(TL.ZMAX,Math.max(1,st().z*4)),x-vp.scrollLeft);return}
  const k=ev.target.closest("[data-k]");if(k&&!ev.target.closest("[data-go]")){const s=st();s.act=+k.dataset.k;s.ae=M.L.items[s.act].e}},true);
 vp.addEventListener("keydown",key);vp.addEventListener("blur",()=>hideTip());
 if(window.ResizeObserver){let q2=0,w0=vp.clientWidth;const ro=new ResizeObserver(()=>{if(!q2)q2=requestAnimationFrame(()=>{q2=0;if(!M||M.vp!==vp||!vp.isConnected){ro.disconnect();return}if(vp.clientWidth!==w0){w0=vp.clientWidth;draw(true);drawOV()}})});ro.observe(vp)}
 const ov=$("oatl-ov");let od=false;const ovMove=ev=>{const r=ov.getBoundingClientRect(),f=(ev.clientX-r.left)/r.width;vp.scrollLeft=f*M.L.width-vp.clientWidth/2};
 ov.addEventListener("pointerdown",ev=>{if(!M||!M.L)return;od=true;try{ov.setPointerCapture(ev.pointerId)}catch(e){}ovMove(ev)});
 ov.addEventListener("pointermove",ev=>{if(od)ovMove(ev)});ov.addEventListener("pointerup",()=>{od=false});ov.addEventListener("pointercancel",()=>{od=false})}
/* CSS zoom (text size setting) on #main: pointer distances are in screen px, scroll positions in the page's px */
function zk(el){const w=el.offsetWidth;return w?el.getBoundingClientRect().width/w||1:1}
/* a card that has the focus itself (Tab) opens on its own key press; the timeline then only listens for zoom */
function key(ev){if(!M||!M.L||ev.target!==M.vp&&!/^[+=-]$/.test(ev.key))return;const s=st(),L=M.L,n=L.items.length,vp=M.vp;let a=s.act;
 if(ev.key==="ArrowRight"||ev.key==="ArrowLeft"){ev.preventDefault();if(a<0){const i=TL.lower(L.items,vp.scrollLeft+(L.p.cardOff||0),x=>x.x);a=ev.key==="ArrowRight"?Math.min(n-1,i):Math.max(0,i-1)}else a=Math.max(0,Math.min(n-1,a+(ev.key==="ArrowRight"?1:-1)))}
 else if(ev.key==="Home"){ev.preventDefault();a=0}else if(ev.key==="End"){ev.preventDefault();a=n-1}
 else if(ev.key==="Enter"||ev.key===" "){if(a>=0){ev.preventDefault();openCh(L.items[a].e.ch)}return}
 else if(ev.key==="+"||ev.key==="="){ev.preventDefault();zoomAt(s.z*1.5,vp.clientWidth/2);return}
 else if(ev.key==="-"){ev.preventDefault();zoomAt(s.z/1.5,vp.clientWidth/2);return}
 else if(ev.key==="Escape"){hideTip();return}else return;
 s.act=a;s.ae=L.items[a].e;focusItem(a)}
function focusItem(a){const L=M.L,vp=M.vp,it=L.items[a];if(!it)return;const cw=vp.clientWidth,left=it.x-(L.p.cardOff||0),w=L.p.cardW||12;
 if(left<vp.scrollLeft+24||left+w>vp.scrollLeft+cw-24)vp.scrollTo({left:Math.max(0,left-cw/3),behavior:reduce()?"auto":"smooth"});
 /* lanes: bring the first lane holding this event into view on the page */
 draw(true);const show=()=>{if(!M||st().act!==a)return;draw(true);const el=M.fg.querySelector(`.oatl-card[data-k="${a}"]`)||M.fg.querySelector(`[data-k="${a}"]`);
  if(el){if(M.lanes){const r=el.getBoundingClientRect(),sc=$("scroller"),sr=sc.getBoundingClientRect();if(r.top<sr.top+80||r.bottom>sr.bottom-20)el.scrollIntoView({block:"center",inline:"nearest",behavior:"auto"})}
   tipNear(a,el)}
  const lv=$("oatl-live");if(lv)lv.textContent=`Chapter ${it.e.ch}, day ${TL.fmtN(it.e.day)}: ${it.e.text}`};
 if(reduce())show();else setTimeout(show,260)}
function openCh(n){if(APP&&chHas(n))openChapter(n);else{tab="Chapters";q.value="";setTok(null);pending=`tr[data-ch="${n}"]`;render()}}

/* run after every render while the Timeline is open */
const _after=after;
after=function(){_after();if(tab==="Timeline"&&D){try{mount()}catch(e){console.error("timeline",e);OA_ERR.push({module:"55-timeline.js",error:String(e&&e.message||e),runtime:true})}}else if(M){hideTip();M=null}};
window.__timeline={TL,perf,state:st,M:()=>M,draw,zoomAt,relayout};
})();
