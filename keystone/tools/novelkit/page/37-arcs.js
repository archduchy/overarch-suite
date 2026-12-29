/* Plan > Arcs (features/arcs.py): the arcs of the outline as bars on one chapter line. Bars are dragged, moved with the
   arrow keys or set with numbers; nothing is written before "Save arcs", which shows the change first. */
(function(){
"use strict";
const esc=OA.esc,cur=()=>OA.cur()||"",clone=o=>JSON.parse(JSON.stringify(o)),VIEW="Arcs";
const plural=(n,w,many)=>n.toLocaleString("en-US")+" "+(n===1?w:many||w+"s");
const span=(a,b)=>a===b?"chapter "+a:"chapters "+a+" to "+b;
const opt=(v,l,on)=>`<option value="${esc(v)}"${String(v)===String(on)?" selected":""}>${esc(l)}</option>`;
const seg=(attr,opts,on)=>`<span class="seg2" role="group">${opts.map(([v,l])=>`<button class="${v===on?"on":""}" aria-pressed="${v===on}" ${attr}="${esc(v)}">${esc(l)}</button>`).join("")}</span>`;
const card=(title,body,extra)=>`<section class="card span12 m12"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`;
const fail=(r,what)=>{if(r&&r.error){OA.toast((what?what+": ":"")+r.error,"error");return true}return false};
const FIELDS=["key","title","start","end","volume","goal","promise","power_change","beats","cast"],CH_MAX=100000;
const COL=["var(--blue)","var(--teal)","var(--purple)","var(--orange)","var(--green)","var(--pink)"];

/* ---------- the outline on screen, per book ---------- */
const ST={};      /* {side, sel, close, follow, rows, vols, orig, stamp, warn, ok:[names], uid, stale} */
const state=()=>ST[cur()]||(ST[cur()]={side:"arcs",sel:"",close:false,follow:true,rows:[],vols:[],orig:"",stamp:null,warn:null,ok:[],uid:0,stale:false});
const plainRow=r=>Object.fromEntries(FIELDS.map(k=>[k,r[k]])),plainVol=v=>({key:v.key,n:v.n,title:v.title,chapters:v.chapters});
const asked=S=>({arcs:S.rows.map(plainRow),volumes:S.vols.map(plainVol)});
const dirty=S=>S.stamp!==null&&JSON.stringify(asked(S))!==S.orig;
const tag=(S,r)=>{r.uid=r.key==null?"n"+(++S.uid):"k"+r.key;return r};
const order=S=>S.rows.sort((a,b)=>a.start-b.start||a.end-b.end);
function take(S,d,arcs,vols){S.rows=clone(arcs||d.arcs).map(r=>tag(S,r));S.vols=clone(vols||d.volumes);S.stamp=d.stamp;S.stale=false;S.ok=[];order(S);
 if(!arcs)S.orig=JSON.stringify(asked(S));if(!S.rows.some(r=>r.uid===S.sel))S.sel=S.rows.length?S.rows[0].uid:""}
function sync(d){const S=state();if(d._in)return S;d._in=1;
 if(!dirty(S)){take(S,d);S.warn=d.warnings}else if(S.stamp!==d.stamp)S.stale=true;return S}
const coreUnsaved=OA.unsaved;
OA.unsaved=()=>coreUnsaved()||Object.values(ST).some(dirty);

const picked=S=>S.rows.find(r=>r.uid===S.sel)||null;
const written=(d,upto)=>d.written.filter(r=>r[0]<=upto).map(r=>[r[0],Math.min(r[1],upto)]);
const anyWritten=(d,a,b)=>d.written.some(r=>r[0]<=b&&r[1]>=a);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

/* one step of a drag: `how` is l (first chapter), r (last chapter) or m (the whole arc). Neighbours that touch the arc
   keep touching it while each has a chapter left. Gives {uid:[start,end]} for every arc that changes. */
function moved(rows,uid,how,by,follow){const a=rows.find(r=>r.uid===uid);if(!a)return{};
 const prev=follow&&rows.find(r=>r!==a&&r.end===a.start-1),next=follow&&rows.find(r=>r!==a&&r.start===a.end+1),len=a.end-a.start;let s=a.start,e=a.end;
 const lo=prev?Math.min(prev.start+1,a.start):1,hi=next?Math.max(next.end-1,a.end):CH_MAX;
 if(how==="l")s=clamp(a.start+by,lo,a.end);else if(how==="r")e=clamp(a.end+by,a.start,hi);else{s=clamp(a.start+by,lo,Math.max(lo,hi-len));e=s+len}
 const out={};if(s===a.start&&e===a.end)return out;out[uid]=[s,e];
 if(prev&&s!==a.start&&s-1>=prev.start)out[prev.uid]=[prev.start,s-1];
 if(next&&e!==a.end&&e+1<=next.end)out[next.uid]=[e+1,next.end];return out}
function commit(S,change){const k=Object.keys(change);if(!k.length)return false;for(const r of S.rows)if(change[r.uid])[r.start,r.end]=change[r.uid];order(S);return true}

/* ---------- warnings while editing ---------- */
let CHECK=0;
function check(){clearTimeout(CHECK);const S=state(),path=cur();
 CHECK=setTimeout(async()=>{const a=asked(S),mine=JSON.stringify(a);if(S.stale)return;
  const r=await OA.call("arcs.check",{path,arcs:a.arcs,volumes:a.volumes,ok_names:S.ok});
  if(cur()!==path||JSON.stringify(asked(S))!==mine)return;S.warn=r.error?[{level:"warn",text:r.error}]:r.warnings;
  const el=document.getElementById("main").querySelector("#oaar-warns");if(el)el.innerHTML=warnsHtml(S.warn)},400)}
const warnsHtml=w=>w&&w.length?w.map(x=>`<div class="oaar-w ${x.level==="warn"?"warn":""}"><b>${x.level==="warn"?"Check":"Note"}</b><span>${esc(x.text)}</span></div>`).join(""):'<p class="mute oaar-p">No gaps, overlaps or moved chapters.</p>';

/* ---------- the chapter line ---------- */
const lanes=items=>{const ends=[];for(const x of items){let i=ends.findIndex(e=>e<x.start);if(i<0)i=ends.length;ends[i]=x.end;x.lane=i}return Math.max(1,ends.length)};
function volRange(S,v){const m=S.rows.filter(r=>r.volume===v.n);return v.chapters||(m.length?[Math.min(...m.map(r=>r.start)),Math.max(...m.map(r=>r.end))]:null)}
const volColor=(S,n)=>{const i=S.vols.findIndex(v=>v.n===n);return i<0?"var(--gray)":COL[i%COL.length]};
function axisEnd(S,d){const m=Math.max(1,d.last,d.planned,...S.rows.map(r=>r.end));return m+Math.max(4,Math.ceil(m*.06))}
const says=r=>`${r.title}: ${span(r.start,r.end)}`;
function lineHtml(S,d,n){const N=axisEnd(S,d),pct=x=>+(x/N*100).toFixed(4),step=[1,2,5,10,20,25,50,100,200,250,500,1000,2000,5000,10000].find(s=>N/s<=(S.close?N/8:12))||20000;
 const ticks=[];for(let c=1;c<=N;c=c===1&&step>1?step:c+step)ticks.push(`<i style="left:${pct(c-1)}%">${c}</i>`);
 const vols=S.vols.map(v=>({v,r:volRange(S,v)})).filter(x=>x.r).map(x=>({v:x.v,start:x.r[0],end:x.r[1]})).sort((a,b)=>a.start-b.start),vl=lanes(vols);
 const bars=S.rows.map(r=>({r,start:r.start,end:Math.max(r.start,r.end)})),bl=lanes(bars),done=written(d,n);
 const vh=vols.map(x=>`<div class="oaar-vol" style="left:${pct(x.start-1)}%;width:${pct(x.end-x.start+1)}%;top:${x.lane*24}px;--c:${volColor(S,x.v.n)}" title="Volume ${esc(x.v.n)}${x.v.title?": "+esc(x.v.title):""}, ${span(x.start,x.end)}"><span>${esc(x.v.n)}${x.v.title?". "+esc(x.v.title):""}</span></div>`).join("");
 const bh=bars.map(({r,lane})=>{const w=Math.max(1,r.end-r.start+1),on=r.uid===S.sel;
  const fill=done.map(([a,b])=>[Math.max(a,r.start),Math.min(b,r.end)]).filter(([a,b])=>a<=b).map(([a,b])=>`<u style="left:${+((a-r.start)/w*100).toFixed(3)}%;width:${+((b-a+1)/w*100).toFixed(3)}%"></u>`).join("");
  const h=(k,l,v)=>`<span class="oaar-h ${k}" id="oaar-${k}-${r.uid}" data-ar-h="${k}" role="slider" tabindex="${on?0:-1}" aria-label="${l} chapter of ${esc(r.title)}" aria-valuemin="1" aria-valuemax="${CH_MAX}" aria-valuenow="${v}"></span>`;
  return`<div class="oaar-bar${on?" on":""}" id="oaar-b-${r.uid}" data-ar-bar="${r.uid}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${esc(says(r))}" title="${esc(says(r))}" style="left:${pct(r.start-1)}%;width:${pct(w)}%;top:${lane*46}px;--c:${volColor(S,r.volume)}">${fill}<b>${esc(r.title)}</b>${h("l","First",r.start)}${h("r","Last",r.end)}</div>`}).join("");
 return`<div class="oaar-pan" id="oaar-pan"><div class="oaar-in" id="oaar-in" data-n="${N}" style="${S.close?`width:max(${N*16}px,250%)`:""}">
  <div class="oaar-ax" aria-hidden="true">${ticks.join("")}</div>${vh?`<div class="oaar-vols" style="height:${vl*24}px">${vh}</div>`:""}
  <div class="oaar-bars" style="height:${bl*46}px">${bh}${n>0?`<div class="oaar-now" style="left:${pct(Math.min(n,N))}%" title="The slider is at chapter ${n}"></div>`:""}</div></div></div>`}

/* ---------- the arc in the form ---------- */
const nameOf=(d,id)=>{const p=d.people.find(e=>e.id===id);return p?p.name:d.names[id]||id};
function formHtml(S,d,r){const id=k=>`oaar-${k}-${r.uid}`,held=r.held||[],i=S.rows.indexOf(r),next=S.rows[i+1];
 const area=(k,l,rows,hint)=>`<label class="oaar-lab"><span>${l}${held.includes(k)?' <span class="mute">read only: it is written in a way this form cannot hold</span>':hint?` <span class="mute">${hint}</span>`:""}</span><textarea id="${id(k)}" data-ar-f="${k}" rows="${rows}"${held.includes(k)?" readonly":""}>${esc(k==="beats"?r.beats.join("\n"):r[k])}</textarea></label>`;
 const cast=r.cast.map(c=>`<span class="chip">${esc(nameOf(d,c))}${d.names[c]||d.people.some(e=>e.id===c)?"":' <span class="mute">no card</span>'}${held.includes("cast")?"":`<button class="oaar-x" data-ar-rm="${esc(c)}" aria-label="Remove ${esc(nameOf(d,c))}">${lu("x")}</button>`}</span>`).join("")||'<span class="mute">Nobody yet</span>';
 const mid=r.start+Math.ceil((r.end-r.start)/2),wr=anyWritten(d,r.start,r.end);
 return`<div class="oaar-two"><label class="oaar-lab"><span>Name</span><input type="text" id="${id("title")}" data-ar-f="title" maxlength="200" value="${esc(r.title)}"></label>
  <label class="oaar-lab"><span>Volume</span><select id="${id("volume")}" data-ar-f="volume">${opt("","No volume",r.volume)}${S.vols.map(v=>opt(v.n,"Volume "+v.n+(v.title?": "+v.title:""),r.volume)).join("")}${r.volume&&!S.vols.some(v=>v.n===r.volume)?opt(r.volume,"Volume "+r.volume+" (not in the list)",r.volume):""}</select></label>
  <label class="oaar-lab"><span>First chapter</span><input type="number" min="1" step="1" id="${id("start")}" data-ar-n="start" value="${r.start}"></label>
  <label class="oaar-lab"><span>Last chapter</span><input type="number" min="1" step="1" id="${id("end")}" data-ar-n="end" value="${r.end}"></label></div>
 <div class="oaar-two">${area("goal","Goal",2,"what has to be won or done")}${area("promise","Promise",2,"what the reader is waiting for")}</div>
 ${area("power_change","Power change",2,"who is stronger or weaker at the end")}${area("beats","Beats",5,"one per line")}
 <div class="oaar-lab"><span>Cast${held.includes("cast")?' <span class="mute">read only: it is written in a way this form cannot hold</span>':""}</span><div class="oaar-row">${cast}</div>${held.includes("cast")?"":`<div class="oaar-row"><select id="oaar-pick" aria-label="Add someone to the cast"><option value="">Add a name…</option>${d.people.filter(e=>e.who&&!r.cast.includes(e.id)).map(e=>opt(e.id,e.name,"")).join("")}</select><input type="text" id="oaar-who" placeholder="or type a name" maxlength="120"><button class="pbtn" id="oaar-whoadd">Add</button></div>`}</div>
 <div class="oaar-row oaar-acts"><label class="oaar-in1"><span>Second part starts at chapter</span><input type="number" step="1" id="${id("cut")}" value="${mid}"${r.end>r.start?"":" disabled"}></label><button class="pbtn" id="oaar-split"${r.end>r.start?"":" disabled"}>Split</button>
  <button class="pbtn" id="oaar-join"${next?"":" disabled"}${next?` title="Join with ${esc(next.title)}"`:""}>Join with the next</button><span class="oaar-sp"></span><button class="pbtn" id="oaar-del"${wr?' disabled title="It holds written chapters. Join it with the next arc instead."':""}>Remove</button></div>`}

function propHtml(S,d){const p=d.proposal;if(!p)return"";
 return card("Kept proposal",`<p class="mute oaar-p">Kept ${esc(p.at?OA.when(p.at):"earlier")}. ${p.fits?"A script in this book makes its outline, so make these changes there too.":"The outline changed since, so this one can only be read."}</p>${changesHtml(p.changed)}<div class="oaar-row oaar-acts">${p.fits?'<button class="pbtn" id="oaar-pload">Show it on the line</button>':""}<button class="pbtn" id="oaar-pdrop">Remove it</button></div>`)}
const changesHtml=l=>`<div class="oaar-chg">${l.map(c=>`<div><b>${esc(c.name)}</b> ${String(c.new||c.old).startsWith(c.what.replace(/s$/,""))?"":`<span class="mute">${esc(c.what)}</span>`} ${c.old?`<del>${esc(c.old)}</del>`:""}${c.old&&c.new?" ":""}${c.new?`<ins>${esc(c.new)}</ins>`:""}</div>`).join("")}</div>`;
function barHtml(S,d){const on=dirty(S);return`<div class="oaar-row oaar-save"><span class="mute" id="oaar-state">${stateText(S)}</span><span class="oaar-sp"></span><button class="pbtn" id="oaar-drop"${on?"":" disabled"}>Discard changes</button><button class="pbtn pri" id="oaar-save"${on&&!S.stale?"":" disabled"}>${d.script?"Save as a proposal":"Save arcs"}</button></div>`}
const stateText=S=>dirty(S)?"Changes not saved yet":S.rows.length||S.vols.length?"Saved":"";

function renderArcs(n,d,S){const r=picked(S);
 const tools=`<div class="oaar-row">${seg("data-ar-zoom",[["all","Whole book"],["close","Close up"]],S.close?"close":"all")}<label class="oaar-in1"><input type="checkbox" id="oaar-follow"${S.follow?" checked":""}><span>Neighbours follow an edge</span></label><span class="oaar-sp"></span><button class="pbtn" id="oaar-add">Add an arc</button></div>`;
 const line=S.rows.length?lineHtml(S,d,n)+`<p class="mute oaar-p" id="oaar-read" aria-live="polite">${r?esc(says(r)):"Pick an arc."}</p>`:'<div class="empty">No arcs yet. An arc is a stretch of chapters with one goal. Add the first one to start the line.</div>';
 const script=d.script?'<p class="oaar-gen">A script in this book makes its outline and would write over changes made here. Saving keeps your change as a proposal; the outline stays as it is.</p>':"";
 const skip=d.skipped?`<p class="mute oaar-p">${plural(d.skipped,"entry","entries")} in the outline cannot be shown here and ${d.skipped===1?"is":"are"} left alone. Story, Problems says why.</p>`:"";
 const help=S.rows.length?'<p class="mute oaar-p">Drag a bar to move it, or an edge to stretch it. With the keyboard: arrow keys move the picked arc, Shift and an arrow key move its last chapter.</p>':"";
 return card("Arcs",tools+line+help+skip+script)
  +(S.rows.length?`<div class="oaar-cols"><div>${r?card(r.title,formHtml(S,d,r)):""}</div><div>${card("Checks",`<div class="oaar-warns" id="oaar-warns">${warnsHtml(S.warn)}</div>`)}${propHtml(S,d)}</div></div>`:propHtml(S,d))}

/* ---------- Volumes ---------- */
const volOrder=S=>S.vols.map(v=>({v,r:volRange(S,v)})).sort((a,b)=>(a.r?a.r[0]:1e9)-(b.r?b.r[0]:1e9)||(+a.v.n||0)-(+b.v.n||0));
const some=(l,total,none)=>total?`<details><summary>${total.toLocaleString("en-US")}</summary><ul class="oaar-ul">${l.map(t=>`<li>${esc(t)}</li>`).join("")}${total>l.length?`<li class="mute">and ${total-l.length} more</li>`:""}</ul></details>`:`<span class="mute">${none}</span>`;
const kv=(k,v)=>`<div class="oaar-kv"><span class="mute">${k}</span><div>${v}</div></div>`;
function volHtml(S,d,n,x,i,all,vd){const v=x.v,r=x.r,id=k=>`oaar-v${k}-${v.key==null?"n":"k"}${v.n}`,s=vd.volumes.find(y=>y.n===v.n),mine=S.rows.filter(a=>a.volume===v.n);
 const start=!r?'<span class="mute">No arcs in it yet</span>':i===0?`chapter ${r[0]}`:`<input type="number" min="1" step="1" id="${id("s")}" data-av-start="${esc(v.n)}" value="${r[0]}" aria-label="First chapter of volume ${esc(v.n)}">`;
 const own=vd.covers.find(c=>c.id===vd.chosen);
 const cover=!s?'<span class="mute">Save first</span>':vd.covers.length?`<select id="${id("c")}" data-av-cover="${esc(v.n)}" aria-label="Cover of volume ${esc(v.n)}">${opt("",own?"The novel's cover ("+own.name+")":"No cover picked",s.cover)}${vd.covers.map(c=>opt(c.id,c.name,s.cover)).join("")}</select>`:'<span class="mute">No pictures in Publish, Covers yet</span>';
 const sum=s&&{early:'<span class="mute">comes when the volume is finished</span>',missing:'<span class="oaar-pill warn">missing</span>',unreadable:'<span class="oaar-pill warn">cannot be read</span>',there:`<details><summary><span class="oaar-pill ok">there</span></summary><div class="oaar-sum">${esc(s.summary_text)}</div></details>`}[s.summary];
 const nums=!s?'<p class="mute oaar-p">The numbers come after saving.</p>':`<div class="oaar-meter" role="img" aria-label="${s.share}% written"><i style="width:${Math.min(100,s.share)}%"></i></div><p class="oaar-p">${s.size?`${s.written.toLocaleString("en-US")} of ${plural(s.size,"chapter")} written (${s.share}%), ${plural(s.words,"word")}`:'<span class="mute">No chapters in it yet</span>'}</p>
  ${kv("Threads opened here, still open",some(s.open,s.open_total,"none"))}${kv("Threads closed here",some(s.closed,s.closed_total,"none"))}
  ${kv("First line",s.first?`${esc(s.first)} <span class="clk oaar-ch" data-ch="${s.from}">ch ${s.from}</span>`:'<span class="mute">not written yet</span>')}${kv("Last line so far",s.last?`${esc(s.last)} <span class="clk oaar-ch" data-ch="${s.to}">ch ${s.to}</span>`:'<span class="mute">not written yet</span>')}
  ${kv("Summary",sum)}`;
 const prev=i>0?all[i-1].v:null;
 return`<section class="card span12 m12 oaar-v" style="--c:${volColor(S,v.n)}"><div class="chead"><h3>Volume ${esc(v.n)}${v.title?": "+esc(v.title):""}</h3><span class="mute">${r?esc(span(r[0],r[1])):""}</span></div>
  <div class="oaar-two"><label class="oaar-lab"><span>Name</span><input type="text" maxlength="200" id="${id("t")}" data-av-title="${esc(v.n)}" value="${esc(v.title)}"></label><div class="oaar-lab"><span>Starts at</span><div class="oaar-row oaar-ink">${start}</div></div><div class="oaar-lab"><span>Cover</span>${cover}</div></div>
  ${nums}${mine.length?kv("Arcs",mine.map(a=>`<button class="chip oaar-go" data-av-arc="${a.uid}">${esc(a.title)}</button>`).join(" ")):""}
  <div class="oaar-row oaar-acts"><button class="pbtn" data-av-exp="${esc(v.n)}"${s&&s.written?"":' disabled title="No written chapters in it yet"'}>Export this volume</button><span class="oaar-sp"></span>${mine.length?prev?`<button class="pbtn" data-av-merge="${esc(v.n)}">Join with volume ${esc(prev.n)}</button>`:"":`<button class="pbtn" data-av-del="${esc(v.n)}">Remove</button>`}</div></section>`}
function renderVols(n,d,S,all){const vd=all.vols;if(!vd)return'<div class="empty oa-loading">Loading…</div>';if(vd.error||vd.broken)return card("Volumes",`<div class="empty">${esc(vd.error||vd.broken)}</div>`);
 const l=volOrder(S),free=S.rows.reduce((m,r)=>Math.max(m,r.end),0)+1;
 const note=d.n!==n?`<p class="note">Updating for chapter ${n}…</p>`:"";
 const add=card("Add a volume",`<div class="oaar-row"><label class="oaar-in1"><span>It starts at chapter</span><input type="number" min="1" step="1" id="oaar-vnew" value="${free}"></label><input type="text" id="oaar-vname" maxlength="200" placeholder="Name" aria-label="Name of the new volume"><button class="pbtn" id="oaar-vadd">Add volume</button></div><p class="mute oaar-p">Arcs from that chapter on move into it.</p>`);
 return`${note}${dirty(S)&&l.length?'<p class="note">The numbers below are those of the saved outline, until you save.</p>':""}${l.length?l.map((x,i)=>volHtml(S,d,n,x,i,l,vd)).join(""):card("Volumes",'<div class="empty">No volumes yet. A volume is a book of its own made of arcs: give it a first chapter and a name.</div>')}${add}`}

/* a new volume border at chapter c needs an arc border there: the arc across it is split, after a question */
async function borderAt(S,c){const a=S.rows.find(r=>r.start<c&&r.end>=c);if(!a)return true;
 if(!await OA.confirm(`Chapter ${c} is inside the arc “${a.title}” (${span(a.start,a.end)}). Split the arc there?`,{ok:"Split it"}))return false;splitArc(S,a,c);return true}
function afterVols(root,n,d,S,all){const vd=all.vols;if(!vd||vd.error||vd.broken)return;const l=volOrder(S),at=x=>l.findIndex(y=>y.v.n===x);
 root.querySelectorAll("[data-av-title]").forEach(el=>el.onchange=()=>{const v=l[at(el.dataset.avTitle)].v;v.title=el.value.trim().replace(/\s+/g," ");OA.forget(el.id);redraw()});
 root.querySelectorAll("[data-av-start]").forEach(el=>el.onchange=async()=>{const i=at(el.dataset.avStart),v=l[i].v,p=l[i-1].v,was=l[i].r,pr=l[i-1].r,back=String(was[0]);
  const c=chapterIn(el,back,c=>c<=pr[0]?`It has to start after volume ${p.n} does (chapter ${pr[0]})`:c>was[1]?`It has to start before it ends (chapter ${was[1]})`:"");if(c===null||c===was[0])return;
  if(!await borderAt(S,c)){el.value=back;OA.forget(el.id);return}
  for(const r of S.rows)if((r.volume===v.n||r.volume===p.n)&&r.start>=pr[0])r.volume=r.start>=c?v.n:p.n;
  if(v.chapters)v.chapters=[c,v.chapters[1]];if(p.chapters)p.chapters=[p.chapters[0],c-1];redraw()});
 root.querySelectorAll("[data-av-cover]").forEach(el=>el.onchange=async()=>{const s=vd.volumes.find(y=>y.n===el.dataset.avCover),r=await OA.call("arcs.cover_set",{path:cur(),volume:s.n,cover:el.value});
  if(fail(r)){el.value=s.cover;return}s.cover=el.value;OA.toast("Cover kept for volume "+s.n,"ok")});
 root.querySelectorAll("[data-av-arc]").forEach(b=>b.onclick=()=>{S.sel=b.dataset.avArc;S.side="arcs";S.show=true;render()});
 root.querySelectorAll("[data-av-merge]").forEach(b=>b.onclick=()=>{const i=at(b.dataset.avMerge),v=l[i],p=l[i-1];for(const r of S.rows)if(r.volume===v.v.n)r.volume=p.v.n;
  if(p.v.chapters&&v.r)p.v.chapters=[p.v.chapters[0],Math.max(p.v.chapters[1],v.r[1])];S.vols=S.vols.filter(x=>x!==v.v);OA.forget();redraw()});
 root.querySelectorAll("[data-av-del]").forEach(b=>b.onclick=()=>{S.vols=S.vols.filter(v=>v.n!==b.dataset.avDel);OA.forget();redraw()});
 root.querySelectorAll("[data-av-exp]").forEach(b=>b.onclick=async()=>{const s=vd.volumes.find(y=>y.n===b.dataset.avExp);
  if(dirty(S)&&!await OA.confirm("The changes to the arcs are not saved yet. Export the volume as it was saved?",{ok:"Export"}))return;
  OA.exportVolume({n:s.n,title:s.title,from:s.from,to:s.to,cover:vd.covers.find(c=>c.id===(s.cover||vd.chosen))||null})});
 OA.q(root,"#oaar-vadd").onclick=async()=>{const el=root.querySelector("#oaar-vnew"),nm=root.querySelector("#oaar-vname"),z=[...l].reverse().find(x=>x.r);
  const c=chapterIn(el,el.defaultValue,c=>z&&c<=z.r[0]?`A new volume comes last: after chapter ${z.r[0]}, where volume ${z.v.n} starts`:"");if(c===null)return;if(!await borderAt(S,c)){el.value=el.defaultValue;OA.forget(el.id);return}
  const num=String(S.vols.reduce((m,v)=>Math.max(m,+v.n||0),0)+1);S.vols.push({key:null,n:num,title:nm.value.trim().replace(/\s+/g," "),chapters:null});
  let some=false;for(const r of S.rows)if(r.start>=c){r.volume=num;some=true}
  if(z&&z.v.chapters&&z.v.chapters[1]>=c)z.v.chapters=[z.v.chapters[0],c-1];
  if(!some){S.rows.push(freshArc(S,c,c+9,num));order(S);OA.toast(`Volume ${num} starts with a new arc, ${span(c,c+9)}`,"ok")}
  OA.forget();redraw()}}

const SIDES=[["arcs","Arcs"],["volumes","Volumes"]],SIDE={arcs:{html:renderArcs,after:afterArcs},volumes:{html:renderVols,after:afterVols}};
function renderView(n,all){const S0=state(),d=all.arcs;
 const head=SIDES.length>1?`<div class="oaar-row">${seg("data-ar-side",SIDES,S0.side)}</div>`:"";
 if(d.error||d.broken)return`<div class="oaar">${head}${card("Arcs",`<div class="empty">${esc(d.error||d.broken)}</div>`)}</div>`;
 const S=sync(d);if(S.side==="volumes"&&d.n!==n&&!OA.loading()&&S.ask!==n){S.ask=n;setTimeout(()=>OA.invalidate(VIEW),0)}else if(d.n===n)S.ask=null;
 const stale=S.stale?'<div class="oaar-gen">The outline changed since you started, for example in another program. Your changes are still on screen but cannot be saved over it. <button class="pbtn" id="oaar-fresh">Load the new outline</button></div>':"";
 return`<div class="oaar">${head}${stale}${S.rows.length||S.vols.length||dirty(S)?barHtml(S,d):""}${SIDE[S.side].html(n,d,S,all)}</div>`}
async function load({book,n}){const S=state();const [arcs,vols]=await Promise.all([OA.call("arcs.load",{path:book,n}),S.side==="volumes"?OA.call("arcs.volumes",{path:book,n}):null]);return{arcs,vols}}

/* ---------- what the controls do ---------- */
const redraw=()=>{render();check()};
/* the keyboard keeps the bar or edge it is on through the redraw */
const hold=id=>{const f=()=>{const e=document.getElementById(id);if(e&&document.activeElement!==e)e.focus({preventScroll:true})};f();requestAnimationFrame(f)};
/* a number field takes a whole chapter number or goes back to what it was */
function chapterIn(el,back,ok){const v=el.value.trim(),c=Number(v);const why=!/^\d+$/.test(v)||c<1||c>CH_MAX?"Type a chapter number, 1 or higher":ok?ok(c):"";
 if(why){OA.toast(why,"warn");el.value=back;OA.forget(el.id);return null}OA.forget(el.id);return c}
function marks(root,S){const on=dirty(S),b=root.querySelector("#oaar-save"),x=root.querySelector("#oaar-drop"),s=root.querySelector("#oaar-state");
 if(b)b.disabled=!on||S.stale;if(x)x.disabled=!on;if(s)s.textContent=stateText(S)}
function splitArc(S,r,c){const t=clone(r);Object.assign(t,{key:null,start:c,title:(r.title+", part 2").slice(0,200),goal:"",promise:"",power_change:"",beats:[],held:[]});
 if((r.held||[]).includes("cast"))t.cast=[];r.end=c-1;S.rows.push(tag(S,t));order(S);return t}
const freshArc=(S,start,end,volume)=>tag(S,{key:null,title:"New arc",start,end,volume,goal:"",promise:"",power_change:"",beats:[],cast:[],held:[]});

let DRAG=null;
function bindLine(root,S,d){const box=root.querySelector("#oaar-in"),pan=root.querySelector("#oaar-pan");if(!box)return;const N=+box.dataset.n,read=root.querySelector("#oaar-read");
 if(S.close){pan.scrollLeft=S.x||0;pan.onscroll=()=>{S.x=pan.scrollLeft}
  if(S.show){S.show=false;const b=root.querySelector("#oaar-b-"+S.sel);if(b)pan.scrollLeft=Math.max(0,b.offsetLeft-pan.clientWidth/3)}}
 const paint=ch=>{for(const r of S.rows){const el=root.querySelector("#oaar-b-"+r.uid),x=ch[r.uid]||[r.start,r.end];if(el){el.style.left=(x[0]-1)/N*100+"%";el.style.width=(x[1]-x[0]+1)/N*100+"%"}}};
 const pick=u=>{if(S.sel===u)return;S.sel=u;render()};
 root.querySelectorAll("[data-ar-bar]").forEach(b=>{const u=b.dataset.arBar;
  b.onpointerdown=e=>{if(e.button!==0||DRAG)return;const h=e.target.closest("[data-ar-h]");
   DRAG={u,el:b,how:h?h.dataset.arH:"m",x0:e.clientX,id:e.pointerId,change:{},on:false};try{b.setPointerCapture(e.pointerId)}catch(_){}};
  b.onpointermove=e=>{const g=DRAG;if(!g||g.el!==b)return;if(!g.on&&Math.abs(e.clientX-g.x0)<4)return;g.on=true;b.classList.add("drag");
   /* the text size setting zooms the page, so measured and not computed: screen pixels per chapter */
   g.change=moved(S.rows,u,g.how,Math.round((e.clientX-g.x0)/(box.getBoundingClientRect().width/N)),S.follow);paint(g.change);
   const r=S.rows.find(x=>x.uid===u),x=g.change[u]||[r.start,r.end];if(read)read.textContent=`${r.title}: ${span(x[0],x[1])}`};
  const end=ok=>{const g=DRAG;if(!g||g.el!==b)return;DRAG=null;b.classList.remove("drag");try{b.releasePointerCapture(g.id)}catch(_){}
   if(!g.on){if(ok)pick(u);return}
   if(ok&&commit(S,g.change)){S.sel=u;redraw()}else{paint({});if(read&&picked(S))read.textContent=says(picked(S))}};
  b.onpointerup=()=>end(true);b.onpointercancel=()=>end(false);
  b.onkeydown=e=>{if(e.key==="Escape"&&DRAG){e.stopPropagation();end(false);return}if(e.altKey||e.ctrlKey||e.metaKey)return;
   if(e.key==="Enter"||e.key===" "){e.preventDefault();pick(u);hold(b.id);return}
   const by={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageDown:-10,PageUp:10}[e.key];if(!by)return;e.preventDefault();e.stopPropagation();
   const h=e.target.closest("[data-ar-h]"),was=S.sel,at=(h||b).id;S.sel=u;
   if(commit(S,moved(S.rows,u,h?h.dataset.arH:e.shiftKey?"r":"m",by,S.follow)))redraw();else if(was!==u)render();hold(at)}});
}
function afterArcs(root,n,d,S){bindLine(root,S,d);
 root.querySelectorAll("[data-ar-zoom]").forEach(b=>b.onclick=()=>{const c=b.dataset.arZoom==="close";if(S.close===c)return;S.close=c;S.show=c;render()});
 const fo=OA.q(root,"#oaar-follow");fo.onchange=()=>{S.follow=fo.checked};
 OA.q(root,"#oaar-add").onclick=()=>{const last=S.rows.reduce((a,r)=>!a||r.end>a.end?r:a,null),s=last?last.end+1:1,v=last?last.volume:S.vols.length?S.vols[S.vols.length-1].n:"";
  const r=freshArc(S,s,s+9,v);S.rows.push(r);order(S);S.sel=r.uid;S.show=true;redraw();
  hold("oaar-title-"+r.uid);requestAnimationFrame(()=>{const t=document.getElementById("oaar-title-"+r.uid);if(t&&t.select)t.select()})};
 const pl=root.querySelector("#oaar-pload");if(pl)pl.onclick=async()=>{if(dirty(S)&&!await OA.confirm("Put the proposal in place of the changes on screen?",{ok:"Show the proposal"}))return;
  OA.forget();take(S,d,d.proposal.arcs,d.proposal.volumes);S.ok=S.rows.flatMap(r=>r.cast);redraw()};
 const pd=root.querySelector("#oaar-pdrop");if(pd)pd.onclick=async()=>{if(!await OA.confirm("Remove the kept proposal? The outline is not touched.",{ok:"Remove",danger:true}))return;
  if(!fail(await OA.call("arcs.proposal_clear",{path:cur()})))OA.invalidate(VIEW)};
 const r=picked(S);if(!r)return;
 root.querySelectorAll("[data-ar-f]").forEach(el=>{const k=el.dataset.arF;
  const on=()=>{const v=k==="beats"?el.value.split("\n").map(x=>x.trim()).filter(Boolean):k==="title"?el.value.trim():el.value;if(k==="title"&&!v||JSON.stringify(v)===JSON.stringify(r[k]))return;r[k]=v;marks(root,S);check()};
  if(el.tagName==="SELECT"){el.onchange=()=>{r[k]=el.value;redraw()};return}
  el.oninput=on;el.onchange=()=>{if(k==="title"){if(!el.value.trim()){OA.toast("An arc needs a name","warn");el.value=r.title;OA.forget(el.id);return}on();OA.forget(el.id);render()}else on()}});
 root.querySelectorAll("[data-ar-n]").forEach(el=>{const k=el.dataset.arN;el.onchange=()=>{
  const c=chapterIn(el,r[k],c=>k==="start"&&c>r.end?"The first chapter cannot be after the last one ("+r.end+")":k==="end"&&c<r.start?"The last chapter cannot be before the first one ("+r.start+")":"");if(c===null||c===r[k])return;
  let ch=moved(S.rows,r.uid,k==="start"?"l":"r",c-r[k],S.follow);if(!ch[r.uid]||ch[r.uid][k==="start"?0:1]!==c)ch={[r.uid]:k==="start"?[c,r.end]:[r.start,c]}; /* no room to follow: the typed number wins, Checks names the overlap */
  commit(S,ch);redraw()}});
 const add=c=>{if(!r.cast.includes(c))r.cast=[...r.cast,c];redraw()};
 const pk=OA.q(root,"#oaar-pick");pk.onchange=()=>{if(pk.value)add(pk.value)};
 const who=OA.q(root,"#oaar-who"),type=async()=>{const v=(who.value||"").trim().replace(/\s+/g," "),low=v.toLowerCase();if(!v)return;
  const hit=d.people.find(e=>e.name.toLowerCase()===low||e.id===v||e.aliases.some(a=>a.toLowerCase()===low));
  if(!hit&&!await OA.confirm(`Nobody called “${v}” has a card. Add the name to this arc anyway?`,{ok:"Add it"}))return;
  OA.forget("oaar-who");who.value="";if(!hit)S.ok.push(v);add(hit?hit.id:v)};
 OA.q(root,"#oaar-whoadd").onclick=type;who.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();type()}};
 root.querySelectorAll("[data-ar-rm]").forEach(b=>b.onclick=()=>{r.cast=r.cast.filter(c=>c!==b.dataset.arRm);redraw()});
 const cut=OA.q(root,"#oaar-cut-"+r.uid);
 OA.q(root,"#oaar-split").onclick=()=>{const c=chapterIn(cut,cut.defaultValue,c=>c<=r.start||c>r.end?`The second part has to start at chapter ${r.start+1} to ${r.end}`:"");if(c===null)return;S.sel=splitArc(S,r,c).uid;redraw()};
 OA.q(root,"#oaar-join").onclick=async()=>{const b=S.rows[S.rows.indexOf(r)+1];if(!b)return;
  const odd=[...(r.held||[]),...(b.held||[])];if(odd.length){OA.toast("These two cannot be joined here: one of them holds notes this form can only show","warn");return}
  if(b.start>r.end+1&&!await OA.confirm(`“${b.title}” starts at chapter ${b.start}. Joined, the arc also holds ${span(r.end+1,b.start-1)}.`,{ok:"Join them"}))return;
  for(const k of["goal","promise","power_change"])r[k]=[r[k],b[k]].map(x=>x.trim()).filter((x,i,a)=>x&&a.indexOf(x)===i).join("; then ");
  r.beats=[...r.beats,...b.beats];r.cast=[...new Set([...r.cast,...b.cast])];r.end=Math.max(r.end,b.end);S.rows=S.rows.filter(x=>x!==b);OA.forget();redraw()};
 OA.q(root,"#oaar-del").onclick=()=>{const i=S.rows.indexOf(r);S.rows.splice(i,1);S.sel=S.rows.length?S.rows[Math.min(i,S.rows.length-1)].uid:"";redraw()}}

async function save(S,d,btn){const path=cur(),a=asked(S),args={path,arcs:a.arcs,volumes:a.volumes,ok_names:S.ok};btn.disabled=true;
 const p=await OA.call("arcs.preview",args);btn.disabled=false;if(fail(p,"Not saved"))return;
 if(p.stamp!==S.stamp){S.stale=true;render();OA.toast("The outline changed since you started, so nothing was saved","warn");return}
 const m=OA.modal(`<p class="mute oaar-p">${d.script?"This is kept as a proposal. The outline itself stays as it is.":`${plural(p.changed.length,"change")} to the outline. Everything else in it stays as it is.`}</p>${changesHtml(p.changed)}${p.warnings.length?`<div class="oaar-warns oaar-mw">${warnsHtml(p.warnings)}</div>`:""}<div class="oabtns"><button class="pbtn" data-oaclose="">Go back</button><button class="pbtn pri oaprimary" id="oaar-yes">${d.script?"Keep the proposal":"Save arcs"}</button></div>`,{title:"What changes",wide:true});
 m.el.querySelector("#oaar-yes").onclick=async e=>{const y=e.currentTarget;y.disabled=true;y.textContent="Saving…";
  const r=await OA.call("arcs.save",Object.assign({stamp:S.stamp},args));
  if(fail(r,"Not saved")){m.close(null);if(/changed since/.test(r.error)){OA.invalidate(VIEW)}return}
  m.close(true);OA.forget();S.orig=JSON.stringify(a);S.warn=p.warnings;
  if(r.proposal){S.stamp=null;OA.toast(r.message,"ok");OA.invalidate(VIEW);return}
  S.stamp=null;OA.undoToast(r.message,{book:path,files:r.files,after:()=>{const T=ST[path];if(T)T.stamp=null}});
  OA.invalidate();if(cur()===path&&typeof loadBook==="function")loadBook(path,true)}}
function after(root,n,all){if(!all||!all.arcs)return;const S=state(),d=all.arcs;
 root.querySelectorAll("[data-ar-side]").forEach(b=>b.onclick=()=>{if(S.side===b.dataset.arSide)return;S.side=b.dataset.arSide;OA.invalidate(VIEW)});
 if(d.error||d.broken)return;
 const fr=root.querySelector("#oaar-fresh");if(fr)fr.onclick=async()=>{if(!await OA.confirm("Load the new outline and drop your changes?",{ok:"Load it",cancel:"Keep looking",danger:true}))return;OA.forget();S.stamp=null;OA.invalidate(VIEW)};
 OA.q(root,"#oaar-drop").onclick=async()=>{if(!await OA.confirm("Throw away the changes to the arcs and volumes?",{ok:"Discard",cancel:"Keep editing",danger:true}))return;OA.forget();S.stamp=null;OA.invalidate(VIEW)};
 OA.q(root,"#oaar-save").onclick=e=>save(S,d,e.currentTarget);
 SIDE[S.side].after(root,n,d,S,all)}

/* ---------- Story > Problems: the switch of the story checks (the page of that view is 52-canon.js, loaded later) ---------- */
const CK={};      /* per book: {d, on, busy} */
function checksCard(){const k=cur(),c=CK[k]||(CK[k]={});if(!k)return"";
 if(c.d!==D&&!c.busy){c.busy=true;const d=D;OA.call("arcs.story_checks",{path:k}).then(r=>{c.busy=false;c.d=d;const on=r.error?null:r.on;if(on===c.on)return;c.on=on;if(OA.tab()==="Problems")render()})}
 if(c.on==null)return"";
 return`<section class="card oaar-ck"><div class="chead"><h3>Story checks</h3><button class="pbtn" id="oaar-ck" aria-pressed="${c.on}">${c.on?"Turn off":"Turn on"}</button></div>
  <p class="mute oaar-p">${c.on?"On. A win with no price, and a death, loss or injury nobody comes back to, show in the list as notes.":"Off for this novel. Turned on, two quiet notes join the list: a win nothing was paid for, and a death, loss or injury that no later chapter comes back to."}</p></section>`}
setTimeout(()=>{const old=views.Problems;if(old)views.Problems=function(){const h=old.apply(this,arguments);return checksCard()+h}},0);
document.getElementById("main").addEventListener("click",async e=>{const b=e.target.closest("#oaar-ck");if(!b||b.disabled)return;const path=cur(),c=CK[path];b.disabled=true;
 const r=await OA.call("arcs.story_checks_set",{path,on:!c.on});b.disabled=false;if(fail(r,"Not changed"))return;c.on=r.on;
 OA.undoToast(r.message,{book:path,files:r.files});if(cur()===path)loadBook(path,true)});

OA.view({name:VIEW,group:"Plan",order:15,load,render:renderView,after});
})();
