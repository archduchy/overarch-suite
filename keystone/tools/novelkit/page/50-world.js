/* Characters and world (package E). Two views in the Story group:
   Cast  = Depth | Portraits | Relationships | Screen time | Voices      World = Map | Power | Names
   Everything respects the "as of chapter" slider. Actions: features/world.py. Never writes canon. */
(function(){
"use strict";
const esc=OA.esc;
const G="Story";
const plural=(n,w)=>n+" "+w+(n===1?"":"s");
const S={cast:"depth",world:"map",style:"eastern",cnt:12};
/* what was picked, generated or checked belongs to one book, so another book starts clean: S.a, S.names ... read the open book's */
const PER={},mine=b=>PER[b=b||OA.cur()||""]||(PER[b]={a:"",b:"",who:"",sel:"",pw:"",pk:"all",names:null,check:null});
for(const k of Object.keys(mine()))Object.defineProperty(S,k,{get:()=>mine()[k],set:v=>{mine()[k]=v}});
const CAST=[["depth","Depth"],["portraits","Portraits"],["relations","Relationships"],["screen","Screen time"],["voices","Voices"]];
const WORLD=[["map","Map"],["power","Power"],["names","Names"]];
/* another module's side in one of the two switches (54-lore.js): side = {load({book,n}), render(n,d), after(root,n,d)} */
const EXTRA={Cast:{},World:{}};
OA.worldSide=(view,key,label,side,after)=>{const list=view==="Cast"?CAST:WORLD,i=list.findIndex(x=>x[0]===after);list.splice(i<0?list.length:i+1,0,[key,label]);EXTRA[view][key]=side};
function card(title,body,span,extra){return`<section class="card span${span||12} m12"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`}
const sw=(list,cur,attr)=>`<div class="seg2 oaw-sw">${list.map(([k,t])=>`<button class="${cur===k?"on":""}" ${attr}="${k}">${esc(t)}</button>`).join("")}</div>`;
const avi=(id,name,cls)=>`<span class="av ${cls||""}" style="${av(id)}">${esc(ini(name))}</span>`;
const nameBtn=(id,name)=>`<a class="oaw-nm" data-go="e:${esc(id)}" title="Show ${esc(name)}">${esc(name)}</a>`;
const WANT={};
function needN(name,n,d){if(!d||d.error||d.n===undefined||d.n===n)return false;const k=name+"\u0001"+OA.cur();
 if(WANT[k]!==n&&!OA.loading()){WANT[k]=n;setTimeout(()=>OA.invalidate(name),0)}return true}
const upd=(name,n,d)=>needN(name,n,d)?`<p class="note oaw-upd">Updating for chapter ${n}…</p>`:"";
function pickFile(accept,cb){const i=document.createElement("input");i.type="file";i.accept=accept;
 i.onchange=()=>{const f=i.files&&i.files[0];if(!f)return;if(f.size>12*1024*1024){OA.toast("That file is over 12 MB.","error");return}
  const r=new FileReader();r.onload=()=>cb(String(r.result),f);r.onerror=()=>OA.toast("The file could not be read.","error");r.readAsDataURL(f)};i.click()}

/* ---------- loaders (one section at a time) ---------- */
/* a section that fails keeps the section switcher: the other sections still work (no oa-verr class: core skips after() then) */
const failed=(r,sec,n,ask)=>({failed:r&&r.error||"no answer",sec,n,ask});
async function loadCast({book,n}){const sec=S.cast,own=mine(book),ask=sec==="relations"?own.a+"|"+own.b:"";let r;
 if(EXTRA.Cast[sec])r=await EXTRA.Cast[sec].load({book,n});
 else if(sec==="depth")r=await OA.call("world.depth",{path:book,n});
 else if(sec==="portraits")r=await OA.call("world.portraits",{path:book});
 else if(sec==="relations")r=await OA.call("world.relations",{path:book,n,a:own.a||null,b:own.b||null});
 else if(sec==="screen")r=await OA.call("world.screen",{path:book,n});
 else r=await OA.call("world.voices",{path:book,n});
 if(!r||r.error)return failed(r,sec,n,ask);r.sec=sec;r.ask=ask;return r}
async function loadWorld({book,n}){const sec=S.world;let r;
 if(EXTRA.World[sec])r=await EXTRA.World[sec].load({book,n});
 else if(sec==="map")r=await OA.call("world.map_get",{path:book,n});
 else if(sec==="power")r=await OA.call("world.power",{path:book,n});
 else r={n,names:mine(book).names};
 if(!r||r.error)return failed(r,sec,n);r.sec=sec;return r}
const failBody=(name,n,d)=>`${upd(name,n,d)}<b style="color:var(--badfg)">This section could not be loaded</b><p class="mute" style="margin:8px 0 12px;overflow-wrap:anywhere">${esc(d.failed)}</p><button class="pbtn" data-oaw-again>Try again</button>`;
const again=(root,name)=>{const b=root.querySelector("[data-oaw-again]");if(b)b.onclick=()=>OA.invalidate(name)};
const stale=(d,sec,key)=>!d||d.sec!==sec||(sec==="relations"&&d.ask!==S.a+"|"+S.b);
function switchTo(view,key,val){if(S[key]===val)return;S[key]=val;OA.invalidate(view)}

/* ---------- Cast: depth ---------- */
function pill(t,c){return`<span class="pill oaw-pill ${c||""}">${esc(t)}</span>`}
function depthCard(r,keys){
 const lines=keys.map(k=>`<div class="oaw-erow"><span class="oaw-ek">${esc(k.label)}</span>${r.engine[k.key]?`<span>${esc(r.engine[k.key])}</span>`:`<span class="oaw-miss">missing</span>`}</div>`).join("");
 const ch=r.changes.length?`<details><summary>${plural(r.changes.length,"change")}</summary><ul>${r.changes.map(c=>`<li><span class="mute">ch ${c.ch}</span> <b>${esc(c.key.replace(/_/g," "))}</b>: ${esc(c.old??"-")} &rarr; ${esc(c.new??"-")} <span class="mute">${esc(c.note)}</span></li>`).join("")}</ul></details>`:"";
 return`<div class="card oaw-dc ${r.missing.length&&r.major?"oaw-warn":""}"><div class="ehead">${avi(r.id,r.name)}<div class="emeta"><div class="ename">${nameBtn(r.id,r.name)}</div><div class="eid">${esc(r.tags.join(", ")||"character")}</div></div>${r.missing.length===0?pill("complete","ok"):r.major?pill(r.missing.length+" missing","warn"):pill("partial","quiet")}</div>${lines}${ch}</div>`}
function renderDepth(n,d){const note=upd("Cast",n,d);
 if(!d.rows.length)return`<div class="empty">No character cards yet. Add one with <code>novel.py new-entity</code>, with an <code>engine:</code> block (want, fear, wound, false_belief, line).</div>`;
 const lack=d.lacking.length?`<div class="oaw-lack"><b>${plural(d.lacking.length,"major character")} without a full engine:</b> ${d.lacking.map(x=>`${nameBtn(x.id,x.name)} <span class="mute">(${x.missing.map(k=>k.replace(/_/g," ")).join(", ")})</span>`).join(" &middot; ")}</div>`:`<div class="oaw-lack ok">${d.major?"Every major character has all five parts.":"No character is tagged major yet."}</div>`;
 return`${note}<div class="kpis oaw-kpis"><div class="kpi"><b>${d.major}</b><span>major character${d.major===1?"":"s"}</span></div><div class="kpi"><b>${d.complete}</b><span>with a full engine</span></div><div class="kpi"><b>${d.lacking.length}</b><span>missing parts</span></div></div>${lack}
 <p class="mute oaw-p">What drives each character at chapter ${d.n}: what they want, fear, carry as a wound, wrongly believe, and swear never to do. Later changes (<code>engine.*</code> in a fact file) apply from their chapter.</p>
 <div class="oaw-grid">${d.rows.map(r=>depthCard(r,d.keys)).join("")}</div>`}

/* ---------- Cast: portraits ---------- */
function renderPortraits(n,d){
 /* only what has appeared by chapter n, as on Characters and Places & things */
 const rows=d.rows.filter(r=>{const e=E&&E[r.id];return!e||e.first==null||e.first<=n}),have=rows.filter(r=>r.image).length;
 if(!rows.length)return`<div class="empty">${d.rows.length?"Nobody and nothing has appeared up to this chapter.":"No characters or places yet."}</div>`;
 return`<p class="mute oaw-p">Pick a picture for a character (PNG, JPEG, GIF, WebP or BMP, up to ${d.max_mb} MB). The app checks it, crops it square and saves a copy in the book's <code>app/media</code> folder. Without a picture the initials stay. ${have} of ${rows.length} have one.</p>
 <div class="oaw-gal">${rows.map(r=>`<div class="oaw-pt" data-wp="${esc(r.id)}"><div class="oaw-ph">${r.image?`<img src="${r.image}" alt="${esc(r.name)}">`:avi(r.id,r.name,"oaw-big")}</div><div class="ename">${nameBtn(r.id,r.name)}</div><div class="mute">${esc(r.type)}</div>
 <div class="oaw-btns"><button class="pbtn" data-wp-set="${esc(r.id)}">${r.image?"Change":"Choose picture"}</button>${r.image?`<button class="pbtn" data-wp-clear="${esc(r.id)}">Remove</button>`:""}</div></div>`).join("")}</div>`}
function afterPortraits(root){
 root.querySelectorAll("[data-wp-set]").forEach(b=>b.onclick=()=>{const id=b.dataset.wpSet;pickFile("image/png,image/jpeg,image/gif,image/webp,image/bmp",async data=>{
  b.disabled=true;const r=await OA.call("world.portrait_set",{path:OA.cur(),id,data});b.disabled=false;
  if(r.error){OA.toast(r.error,"error");return}OA.toast("Picture saved","ok");delete CI[OA.cur()];OA.invalidate("Cast")})});
 root.querySelectorAll("[data-wp-clear]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Remove this picture? The initials come back.",{ok:"Remove"}))return;
  const r=await OA.call("world.portrait_clear",{path:OA.cur(),id:b.dataset.wpClear});if(r.error){OA.toast(r.error,"error");return}delete CI[OA.cur()];OA.invalidate("Cast")})}

/* ---------- Cast: relationships ---------- */
const SIDE=["var(--soft)","color-mix(in srgb,var(--blue) 45%,var(--soft))","color-mix(in srgb,var(--pink) 45%,var(--soft))","var(--blue)"];
function renderRelations(n,d){const note=upd("Cast",n,d);
 if(d.people.length<2)return`<div class="empty">Relationships need at least two characters.</div>`;
 const opt=v=>`<option value="">Pick a character</option>`+d.people.map(p=>`<option value="${esc(p.id)}" ${p.id===v?"selected":""}>${esc(p.name)}</option>`).join("");
 const sel=`<div class="oaw-bar"><select id="oawA" aria-label="First character">${opt(S.a)}</select><span class="mute">and</span><select id="oawB" aria-label="Second character">${opt(S.b)}</select></div>`;
 const nm=id=>(d.people.find(p=>p.id===id)||{}).name||id;
 const pairs=d.pairs.length?`<div class="oaw-pairs">${d.pairs.slice(0,24).map(p=>`<button class="chip oaw-pair ${p.a===S.a&&p.b===S.b?"on":""}" data-wr-a="${esc(p.a)}" data-wr-b="${esc(p.b)}">${esc(nm(p.a))} &amp; ${esc(nm(p.b))} <span class="mute">${p.shared} ch${p.bonds?`, ${p.bonds} bond${p.bonds===1?"":"s"}`:""}${p.now?`, ${esc(p.now)}`:""}</span></button>`).join("")}</div>`:`<div class="empty">No two characters have appeared together yet.</div>`;
 let det="";const x=d.detail;
 if(x&&x.error)det=`<p class="mute">${esc(x.error)}</p>`;
 else if(x){
  const items=x.chapters.map(([ch,m])=>({ch,value:m===3?1:0,color:SIDE[m],tip:`<b>Ch ${ch}</b><span class="sep">|</span>${m===3?"together":m===1?esc(x.a.name)+" only":m===2?esc(x.b.name)+" only":"neither"}`}));
  const legend=`<div class="oaw-leg"><span><i style="background:${SIDE[3]}"></i>together</span><span><i style="background:${SIDE[1]}"></i>${esc(x.a.name)} only</span><span><i style="background:${SIDE[2]}"></i>${esc(x.b.name)} only</span><span><i style="background:${SIDE[0]}"></i>neither</span></div>`;
  const ev=[...x.relationships.map(r=>({ch:r.ch,t:"Relationship",h:`<b>${esc(r.value??"changed")}</b> <span class="mute">${esc(nm(r.a))} &rarr; ${esc(nm(r.b))} ${esc(r.note)}</span>`})),...x.bonds.map(b=>({ch:b.ch,t:"Bond",h:`<b>${esc(b.kind)}</b>: ${esc(b.text)}`}))].sort((p,q)=>p.ch-q.ch);
  det=`<h4 class="oaw-h">${esc(x.a.name)} and ${esc(x.b.name)} up to chapter ${d.n}</h4>
  <div class="kpis oaw-kpis"><div class="kpi"><b>${x.shared.length}</b><span>chapter${x.shared.length===1?"":"s"} together</span></div><div class="kpi"><b>${x.bonds.length}</b><span>bond moment${x.bonds.length===1?"":"s"}</span></div><div class="kpi"><b>${x.relationships.length}</b><span>relationship change${x.relationships.length===1?"":"s"}</span></div></div>
  ${OA.chart.strip(items,{empty:"No chapters yet."})}${legend}
  ${ev.length?`<div class="oaw-ev">${ev.map(e=>`<div class="oaw-evr"><span class="chn clk" data-ch="${e.ch}">${e.ch}</span><span class="pill oaw-pill quiet">${e.t}</span><span>${e.h}</span></div>`).join("")}</div>`:`<div class="empty">No recorded bonds or relationship changes between them yet. The fact files record these under <code>relationships</code> and <code>bonds</code>.</div>`}`}
 else det=`<p class="mute oaw-p">Pick two characters, or click a pair below, to see how they came together over the chapters.</p>`;
 return`${note}${sel}${det}<h4 class="oaw-h">Pairs that appear together</h4>${pairs}`}
function afterRelations(root,n,d){
 const go=()=>OA.invalidate("Cast");
 const A=root.querySelector("#oawA"),B=root.querySelector("#oawB");
 if(A)A.onchange=()=>{S.a=A.value;go()};if(B)B.onchange=()=>{S.b=B.value;go()};
 root.querySelectorAll("[data-wr-a]").forEach(b=>b.onclick=()=>{S.a=b.dataset.wrA;S.b=b.dataset.wrB;go()})}

/* ---------- Cast: screen time ---------- */
function renderScreen(n,d){const note=upd("Cast",n,d);
 if(d.empty)return`<div class="empty">No chapter is recorded yet at this point. Screen time comes from the <code>present</code> list in each fact file.</div>`;
 const heat=OA.chart.heat(d.cells,{rows:d.rows.map(r=>r.name),cols:d.cols,labelWidth:120,fmt:v=>v+(v===1?" chapter":" chapters")});
 const van=d.vanished.length?`<div class="oaw-lack warn"><b>Not seen for ${d.vanish_after}+ chapters:</b> ${d.vanished.map(v=>`${nameBtn(v.id,v.name)} <span class="mute">(last ch ${v.last}, ${v.gap} ago)</span>`).join(" &middot; ")}</div>`:`<div class="oaw-lack ok">Nobody who has appeared three times has been away ${d.vanish_after}+ chapters.</div>`;
 const dom=d.dominant.length?`<div class="oaw-lack"><b>On the page most:</b> ${d.dominant.map(v=>`${nameBtn(v.id,v.name)} <span class="mute">(${Math.round(v.share*100)}% of chapters)</span>`).join(" &middot; ")}</div>`:"";
 const tbl=`<div class="sheet"><table><tr><th>Character</th><th>Chapters</th><th>Share</th><th>First</th><th>Last seen</th><th>POV</th><th>Mentioned</th></tr>${d.rows.map(r=>`<tr><td>${nameBtn(r.id,r.name)}${r.dead?' <span class="mute">(dead)</span>':""}</td><td>${r.chapters}</td><td><span class="oaw-bar2"><i style="width:${Math.max(r.share*100,3)}%"></i></span> ${Math.round(r.share*100)}%</td><td>${r.first}</td><td>${r.last}${r.gap?` <span class="mute">(${r.gap} ago)</span>`:""}</td><td>${r.pov}</td><td>${r.mentions}</td></tr>`).join("")}</table></div>`;
 return`${note}${van}${dom}<p class="mute oaw-p">Each square is how many chapters${d.size>1?" in a block of "+d.size:""} a character is on the page (the <code>present</code> list and the POV). ${d.hidden?plural(d.hidden,"more character")+" with fewer appearances "+(d.hidden===1?"is":"are")+" not shown.":""}</p>${heat}<div style="margin-top:14px">${tbl}</div>`}

/* ---------- Cast: voices ---------- */
function renderVoices(n,d){const note=upd("Cast",n,d);
 if(d.empty&&!d.rows.length)return`${note}<div class="empty">${esc(d.empty)}</div>`;
 const u=d.unattributed;
 const cols=d.rows.slice(0,8).map(r=>`<div class="card oaw-vc"><div class="ehead">${avi(r.id,r.name,"s")}<div class="emeta"><div class="ename">${nameBtn(r.id,r.name)}</div><div class="eid">${plural(r.lines,"line")}, ${plural(r.words,"word")}</div></div></div>
  <dl class="kvs"><dt>Words a line</dt><dd>${r.avg}</dd><dt>Longest</dt><dd>${plural(r.longest,"word")}</dd><dt>Contractions</dt><dd>${r.contractions} per 100 words</dd><dt>Questions</dt><dd>${r.questions}%</dd><dt>Exclamations</dt><dd>${r.exclaims}%</dd></dl>
  <div class="oaw-fav">${r.fav.length?r.fav.map(([w,c])=>`<span class="chip">${esc(w)} <span class="mute">${c}</span></span>`).join(""):'<span class="mute">no word used twice yet</span>'}</div>
  <div class="oaw-sm">${r.samples.map(s=>`<p><span class="chn clk" data-ch="${s.ch}">${s.ch}</span> &ldquo;${esc(s.text)}&rdquo;</p>`).join("")}</div></div>`).join("");
 const how=d.how||{};
 const warn=`<div class="oaw-lack ${u.share>=40?"warn":""}"><b>${u.count} of ${d.total} spoken lines (${u.share}%) could not be tied to a speaker</b> and are left out. ${esc(d.rule)}<span class="mute"> Counted: ${how["tag after"]||0} named after the quote, ${how["tag before"]||0} named before it, ${how["continues"]||0} carried across a tag.</span>
 ${u.samples.length?`<details><summary>Examples of lines not attributed</summary><ul>${u.samples.map(s=>`<li><span class="chn clk" data-ch="${s.ch}">${s.ch}</span> &ldquo;${esc(s.text)}&rdquo;</li>`).join("")}</ul></details>`:""}</div>`;
 return`${note}${warn}${d.rows.length?`<div class="oaw-vgrid">${cols}</div>${d.rows.length>8?`<p class="mute">${plural(d.rows.length-8,"more speaker")} ${d.rows.length===9?"is":"are"} not shown.</p>`:""}`:`<div class="empty">No line could be tied to a speaker yet. Lines are matched when the text names the speaker next to the quote (&ldquo;...&rdquo; Lin Feng said).</div>`}`}

/* ---------- Cast view ---------- */
function renderCast(n,d){
 const head=`<div class="oaw-top">${sw(CAST,S.cast,"data-wc")}</div>`;
 if(stale(d,S.cast))return`<div class="ov oaw">${head}<div class="empty oa-loading">Loading…</div></div>`;
 const body=d.failed?failBody("Cast",n,d):EXTRA.Cast[S.cast]?upd("Cast",n,d)+EXTRA.Cast[S.cast].render(n,d):{depth:renderDepth,portraits:renderPortraits,relations:renderRelations,screen:renderScreen,voices:renderVoices}[S.cast](n,d);
 return`<div class="ov oaw">${head}<section class="card span12 m12${d.failed?" oaw-verr":""}">${body}</section></div>`}
function afterCast(root,n,d){
 root.querySelectorAll("[data-wc]").forEach(b=>b.onclick=()=>switchTo("Cast","cast",b.dataset.wc));
 if(stale(d,S.cast))return;if(d.failed)return again(root,"Cast");if(EXTRA.Cast[S.cast])return EXTRA.Cast[S.cast].after(root,n,d);
 if(S.cast==="portraits")afterPortraits(root);if(S.cast==="relations")afterRelations(root,n,d)}

/* ---------- World: map ---------- */
let DRAG=null;
function renderMap(n,d){const note=upd("World",n,d);
 if(!d.places.length)return`${note}<div class="empty">No place cards yet. Places come from <code>canon/places/</code>; when one exists it appears here to be put on the map.</div>`;
 const placed=d.places.filter(p=>p.placed),tray=d.places.filter(p=>!p.placed);
 const jr=d.journeys.filter(j=>!S.who||j.who===S.who);
 const pos=Object.fromEntries(placed.map(p=>[p.id,p]));
 const lines=jr.filter(j=>pos[j.from]&&pos[j.to]).slice(-60).map((j,i,a)=>`<line x1="${pos[j.from].x*100}" y1="${pos[j.from].y*100}" x2="${pos[j.to].x*100}" y2="${pos[j.to].y*100}" class="oaw-jl ${j.ch===n?"new":""}" marker-end="url(#oawArr)"><title>${esc(j.name)}: ${esc(pos[j.from].name)} to ${esc(pos[j.to].name)} (ch ${j.ch})</title></line>`).join("");
 const dots=placed.map(p=>{const w=(d.here[p.id]||[]).filter(x=>!S.who||x.id===S.who);
  return`<button class="oaw-dot ${S.sel===p.id?"sel":""} ${w.length?"live":""}" data-wm-place="${esc(p.id)}" style="left:${p.x*100}%;top:${p.y*100}%" title="${esc(p.name)}${w.length?": "+esc(w.map(x=>x.name).join(", ")):""}"><i>${w.length||""}</i><span>${esc(p.name)}</span></button>`}).join("");
 const bg=d.image?`background-image:url(${d.image});background-size:100% 100%;`:"";
 const hint=S.sel?`Click the map to put <b>${esc((d.places.find(p=>p.id===S.sel)||{}).name||S.sel)}</b> there.`:"Drag a place onto the map, or click a place in the tray and then the map. Drag a dot to move it.";
 const trayH=tray.length?tray.map(p=>`<button class="chip oaw-tp ${S.sel===p.id?"on":""}" data-wm-place="${esc(p.id)}" data-tray="1">${esc(p.name)}</button>`).join(""):'<span class="mute">Every place is on the map.</span>';
 const where=d.places.filter(p=>(d.here[p.id]||[]).length).map(p=>`<div class="oaw-wr"><b>${esc(p.name)}</b> ${(d.here[p.id]).filter(x=>!S.who||x.id===S.who).map(x=>`<span class="chip">${nameBtn(x.id,x.name)}${x.dead?' <span class="mute">dead</span>':""}</span>`).join("")}</div>`).join("");
 const els=d.elsewhere.length?`<div class="mute oaw-p">Somewhere not on the list of places: ${d.elsewhere.map(x=>`${esc(x.name)} (${esc(x.where)})`).join(", ")}</div>`:"";
 return`${note}<div class="oaw-bar"><span class="mute">Show journeys of</span><select id="oawWho" aria-label="Show journeys of"><option value="">everyone</option>${d.people.map(p=>`<option value="${esc(p.id)}" ${p.id===S.who?"selected":""}>${esc(p.name)}</option>`).join("")}</select>
  <span class="oaw-sp"></span><button class="pbtn" id="oawImg">${d.has_image?"Change map picture":"Use my own picture"}</button>${d.has_image?'<button class="pbtn" id="oawBlank">Blank canvas</button>':""}</div>
  <p class="mute oaw-p" id="oawHint">${hint}</p>
  <div class="oaw-map" id="oawMap" style="aspect-ratio:${+d.aspect||1.6};${bg}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" class="oaw-svg"><defs><marker id="oawArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="oaw-ar"/></marker></defs>${lines}</svg>${dots}</div>
  <h4 class="oaw-h">Tray (${tray.length} not placed)</h4><div class="oaw-tray" id="oawTray">${trayH}</div>
  <h4 class="oaw-h">Who is where at chapter ${d.n}</h4>${where||'<div class="empty">No location recorded yet. Fact files record it as a <code>location</code> change.</div>'}${els}
  <p class="mute oaw-p">${jr.length?`${plural(jr.length,"journey")} up to chapter ${d.n}${d.journey_total>jr.length&&!S.who?" of "+d.journey_total:""}; the latest 60 between placed places are drawn.`:"No journeys between places recorded yet."}</p>`}
async function place(id,x,y){const own=mine(),r=await OA.call("world.map_place",{path:OA.cur(),id,x,y});if(r.error){OA.toast(r.error,"error");return false}own.sel="";OA.invalidate("World");return true}
function frac(map,e){const r=map.getBoundingClientRect();const x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;return{x:Math.round(x*1e4)/1e4,y:Math.round(y*1e4)/1e4,inside:x>=0&&x<=1&&y>=0&&y<=1}}
function afterMap(root,n,d){const map=root.querySelector("#oawMap");if(!map)return;
 const who=root.querySelector("#oawWho");if(who)who.onchange=()=>{S.who=who.value;OA.invalidate("World")};
 const img=root.querySelector("#oawImg");if(img)img.onclick=()=>pickFile("image/png,image/jpeg,image/gif,image/webp,image/bmp",async data=>{
  const r=await OA.call("world.map_image",{path:OA.cur(),data});if(r.error){OA.toast(r.error,"error");return}OA.toast("Map picture saved","ok");OA.invalidate("World")});
 const bl=root.querySelector("#oawBlank");if(bl)bl.onclick=async()=>{const r=await OA.call("world.map_image",{path:OA.cur(),clear:true});if(r.error)OA.toast(r.error,"error");else OA.invalidate("World")};
 map.onclick=async e=>{if(e.target.closest(".oaw-dot")||!S.sel)return;const f=frac(map,e);if(f.inside)await place(S.sel,f.x,f.y)};
 root.querySelectorAll("[data-wm-place]").forEach(b=>{
  b.onclick=e=>{e.stopPropagation();if(DRAG&&DRAG.moved)return;S.sel=S.sel===b.dataset.wmPlace?"":b.dataset.wmPlace;OA.invalidate("World")};
  b.onpointerdown=e=>{if(e.button!==0)return;DRAG={id:b.dataset.wmPlace,el:b,left:b.style.left,top:b.style.top,x0:e.clientX,y0:e.clientY,moved:false,tray:!!b.dataset.tray};try{b.setPointerCapture(e.pointerId)}catch(_){}};
  b.onpointermove=e=>{if(!DRAG||DRAG.el!==b||DRAG.up)return;if(!DRAG.moved&&Math.hypot(e.clientX-DRAG.x0,e.clientY-DRAG.y0)<5)return;DRAG.moved=true;b.classList.add("drag");
   if(!DRAG.tray){const f=frac(map,e);b.style.left=Math.max(0,Math.min(1,f.x))*100+"%";b.style.top=Math.max(0,Math.min(1,f.y))*100+"%"}else{const w=map.offsetWidth,k=w&&map.getBoundingClientRect().width/w||1; /* the text size setting zooms the page: pointer px are screen px */
    b.style.transform=`translate(${(e.clientX-DRAG.x0)/k}px,${(e.clientY-DRAG.y0)/k}px)`}};
  /* nothing was saved: the dot goes back by hand, because a redraw with the same HTML keeps the page as it is */
  const back=dg=>{b.classList.remove("drag");b.style.transform="";b.style.left=dg.left;b.style.top=dg.top;OA.invalidate("World")};
  b.onpointercancel=()=>{const dg=DRAG;if(!dg||dg.el!==b||dg.up)return;DRAG=null;if(dg.moved)back(dg)};
  b.onpointerup=async e=>{const dg=DRAG;if(!dg||dg.el!==b||dg.up)return;dg.up=true;try{b.releasePointerCapture(e.pointerId)}catch(_){}
   if(!dg.moved){DRAG=null;return}const f=frac(map,e);b.classList.remove("drag");b.style.transform="";
   if(f.inside){if(!await place(dg.id,f.x,f.y))back(dg)}else if(!dg.tray){const tr=root.querySelector("#oawTray").getBoundingClientRect();
    if(e.clientX>=tr.left&&e.clientX<=tr.right&&e.clientY>=tr.top-12&&e.clientY<=tr.bottom+12){if(!await place(dg.id,null,null))back(dg)}else back(dg)}else back(dg);
   setTimeout(()=>{if(DRAG===dg)DRAG=null},0)}})}

/* ---------- World: power ---------- */
function stepSeries(s,n){const pts=s.points.filter(p=>p.ch<=n);const xs=pts.map(p=>p.ch),ys=pts.map(p=>+p.value);if(xs.length&&xs[xs.length-1]<n){xs.push(n);ys.push(ys[ys.length-1])}return{xs,ys}}
function renderPower(n,d){const note=upd("World",n,d);
 if(!d.system){return`${note}<div class="empty">This book records no levels, skills, items or money, so there is nothing to track. That is normal for a story that is not a system novel.</div>
  <p class="mute oaw-p">If you want this view, put the numbers or ranks in a card's <code>initial:</code> and in the fact files' <code>changes</code>. A field is read when its name contains one of these words:</p>
  <div class="oaw-reads">${d.reads.map(r=>`<div><b>${esc(r.label)}</b><div class="oaw-fav">${r.words.map(w=>`<span class="chip">${esc(w)}</span>`).join("")}</div></div>`).join("")}<div><b>Other numbers</b><div class="mute">any other field that holds a number</div></div></div>`}
 const kinds=d.kinds.filter(k=>d.series.some(s=>s.kind===k.kind));
 const shown=d.series.filter(s=>S.pk==="all"||s.kind===S.pk);
 const cur=shown.find(s=>s.id+"|"+s.field===S.pw)||shown.find(s=>s.numeric&&s.points.length>1)||shown[0];
 let detail="";
 if(cur){const pts=cur.points.filter(p=>p.ch<=n);
  detail=`<h4 class="oaw-h">${esc(cur.name)}: ${esc(cur.field.replace(/_/g," "))}</h4>`+(cur.numeric&&pts.length>1?OA.chart.line([{name:cur.field,ys:stepSeries(cur,n).ys}],{xs:stepSeries(cur,n).xs,height:160,legend:false,empty:"Not enough points."}):"")
   +`<div class="oaw-ev">${pts.map(p=>`<div class="oaw-evr"><span class="chn ${p.ch?"clk":""}" ${p.ch?`data-ch="${p.ch}"`:""}>${p.ch||"start"}</span><span><b>${esc(p.value??"gone")}</b> <span class="mute">${esc(p.note)}</span></span></div>`).join("")}</div>`}
 return`${note}<div class="oaw-bar">${sw([["all","All"],...kinds.map(k=>[k.kind,k.label])],S.pk,"data-wk")}</div>
 <div class="sheet"><table><tr><th>Who</th><th>Field</th><th>Kind</th><th>At chapter ${d.n}</th><th>Changes</th></tr>${shown.slice(0,300).map(s=>{const pts=s.points.filter(p=>p.ch<=d.n),last=pts[pts.length-1];
  return`<tr class="oaw-prow ${cur&&s.id===cur.id&&s.field===cur.field?"on":""}" data-wp-sel="${esc(s.id+"|"+s.field)}" data-oakey><td>${esc(s.name)}</td><td><code>${esc(s.field)}</code></td><td class="mute">${esc(s.kind)}</td><td>${esc(last?last.value:"-")}</td><td>${pts.filter(p=>p.ch>0).length}</td></tr>`}).join("")}</table></div>${shown.length>300?`<p class="mute oaw-p">First 300 of ${shown.length}.</p>`:""}${detail}`}
function afterPower(root,n,d){
 root.querySelectorAll("[data-wk]").forEach(b=>b.onclick=()=>{S.pk=b.dataset.wk;OA.invalidate("World")});
 root.querySelectorAll("[data-wp-sel]").forEach(r=>r.onclick=()=>{S.pw=r.dataset.wpSel;OA.invalidate("World")})}

/* ---------- World: names ---------- */
const STY=[["eastern","Eastern fantasy"],["elvish","Elvish and old"],["medieval","Medieval Western"],["harsh","Harsh and stony"],["japanese","Japanese style"],["place","Places"]];
function probTxt(ps){return ps.map(p=>`${esc(p.kind)}: ${esc(p.name)}`).join("; ")}
function renderNames(n,d){
 const res=S.names;
 const list=res?(res.names.length?`<div class="oaw-names">${res.names.map(x=>`<span class="chip oaw-name ${x.clear?"":"soft"}" title="${x.clear?"No clash with any name in the book":probTxt(x.problems)}">${esc(x.name)}${x.clear?"":' <span class="mute">'+esc(x.problems[0].kind)+"</span>"}</span>`).join("")}</div>
  <p class="mute oaw-p">${res.checked} candidates checked against every name and alias in this book; ${res.skipped.length?`some were dropped for clashing or nearly matching (${res.skipped.slice(0,4).map(s=>esc(s.name)+" ~ "+esc(s.problems[0].name)).join(", ")}).`:"none had to be dropped."}</p>`:'<div class="empty">Every candidate clashed with a name already in the book. Try again.</div>'):`<p class="mute oaw-p">Pick a style and press Generate. Nothing is sent anywhere: names are built here from syllable patterns.</p>`;
 const ck=S.check?(S.check.error?`<p class="mute">${esc(S.check.error)}</p>`:S.check.clear?`<p class="oaw-ok"><b>${esc(S.check.name)}</b> is free: it matches no name or alias in this book.</p>`:`<p class="oaw-bad"><b>${esc(S.check.name)}</b> is too close to: ${S.check.problems.map(p=>`${nameBtn(p.id,p.name)} <span class="mute">(${esc(p.kind)})</span>`).join(", ")}</p>`):"";
 return`<div class="oaw-bar">${sw(STY,S.style,"data-wn-style")}<span class="oaw-sp"></span><label class="mute">How many <input type="number" id="oawCnt" min="1" max="40" value="${S.cnt}" style="width:56px"></label><button class="pbtn pri" id="oawGen">Generate</button></div>${list}
 <h4 class="oaw-h">Check a name</h4><div class="oaw-bar"><input type="text" id="oawChk" aria-label="Name to check" maxlength="80" placeholder="Type a name" style="min-width:220px"><button class="pbtn" id="oawChkBtn">Check</button></div>${ck}`}
function afterNames(root){
 const again=()=>OA.invalidate("World"),own=mine();
 root.querySelectorAll("[data-wn-style]").forEach(b=>b.onclick=()=>{S.style=b.dataset.wnStyle;S.names=null;again()});
 const cnt=root.querySelector("#oawCnt");
 OA.q(root,"#oawGen").onclick=async()=>{S.cnt=Math.max(1,Math.min(40,Math.round(+cnt.value||12)));const r=await OA.call("world.names",{path:OA.cur(),style:S.style,count:S.cnt});
  if(r.error){OA.toast(r.error,"error");return}own.names=r;OA.forget("oawCnt");again()};
 const inp=root.querySelector("#oawChk"),go=async()=>{const v=inp.value.trim();if(!v)return;const r=await OA.call("world.name_check",{path:OA.cur(),name:v});own.check=r;again()};
 OA.q(root,"#oawChkBtn").onclick=go;inp.onkeydown=e=>{if(e.key==="Enter")go()}}

function renderWorld(n,d){
 const head=`<div class="oaw-top">${sw(WORLD,S.world,"data-ww")}</div>`;
 if(stale(d,S.world))return`<div class="ov oaw">${head}<div class="empty oa-loading">Loading…</div></div>`;
 const body=d.failed?failBody("World",n,d):EXTRA.World[S.world]?upd("World",n,d)+EXTRA.World[S.world].render(n,d):{map:renderMap,power:renderPower,names:renderNames}[S.world](n,d);
 return`<div class="ov oaw">${head}<section class="card span12 m12${d.failed?" oaw-verr":""}">${body}</section></div>`}
function afterWorld(root,n,d){
 root.querySelectorAll("[data-ww]").forEach(b=>b.onclick=()=>switchTo("World","world",b.dataset.ww));
 if(stale(d,S.world))return;if(d.failed)return again(root,"World");if(EXTRA.World[S.world])return EXTRA.World[S.world].after(root,n,d);
 if(S.world==="map")afterMap(root,n,d);if(S.world==="power")afterPower(root,n,d);if(S.world==="names")afterNames(root)}

OA.view({name:"Cast",group:G,order:200,load:loadCast,render:renderCast,after:afterCast});
OA.view({name:"World",group:G,order:210,load:loadWorld,render:renderWorld,after:afterWorld});

/* ---------- entity card: engine and portrait ---------- */
const CI={},CIB={};      /* book path -> {engine, portraits, major} or "loading"; CIB: the loaded book it was fetched for */
function ensureCI(){const b=OA.cur();if(!b)return null;const c=CI[b];
 if(c&&c!=="loading"){if(CIB[b]!==OA.book()){CIB[b]=OA.book(); /* the book was loaded again: show what there is, fetch quietly */
   OA.call("world.cardinfo",{path:b}).then(r=>{if(r&&!r.error&&CI[b]===c&&JSON.stringify(r)!==JSON.stringify(c)){CI[b]=r;if(OA.cur()===b){render();faces()}}})}return c}
 if(c!=="loading"){CI[b]="loading";CIB[b]=OA.book();
 OA.call("world.cardinfo",{path:b}).then(r=>{if(r&&!r.error){CI[b]=r;if(OA.cur()===b)render()}else CI[b]={engine:{},portraits:{},major:[],failed:true}})}return null}
OA.entityCard((e,n)=>{const c=ensureCI();if(!c||e.type!=="character")return"";
 const eng=Object.assign({},(c.engine||{})[e.id]||{});
 for(const h of e.history||[]){if(h.ch<=n&&/^engine\./.test(h.field)){const k=h.field.slice(7);if(h.new==null)delete eng[k];else eng[k]=String(h.new)}}
 const labels={want:"Want",fear:"Fear",wound:"Wound",false_belief:"False belief",line:"Line"},keys=Object.keys(labels);
 const have=keys.filter(k=>eng[k]),miss=keys.filter(k=>!eng[k]),major=(c.major||[]).includes(e.id);
 if(!have.length&&!major)return"";
 return`<details class="oaw-ec"><summary>Character depth${miss.length&&major?` <span class="oaw-miss">${miss.length} missing</span>`:""}</summary>${have.length?`<dl class="kvs">${have.map(k=>`<dt>${labels[k]}</dt><dd>${esc(eng[k])}</dd>`).join("")}</dl>`:""}${miss.length&&major?`<p class="mute" style="margin:8px 0 0">Not written yet: ${miss.map(k=>labels[k].toLowerCase()).join(", ")}.</p>`:""}</details>`});
/* a picture replaces the initials on the card. Runs when cards are drawn and when newer pictures arrive: the page's
   HTML is then often the same, so nothing would be drawn again by itself */
let facing=false;
function faces(){const main=document.getElementById("main"),c=CI[OA.cur()];if(!main||facing||!c||c==="loading"||!c.portraits)return;facing=true;
 try{main.querySelectorAll(".card[data-id] .ehead .av").forEach(a=>{const u=c.portraits[a.closest(".card").dataset.id]||"",had=a.oawFace||"";if(u===had)return;
  if(!had)a.oawInit=[a.innerHTML,a.style.background];a.oawFace=u;a.classList.toggle("oaw-done",!!u);
  if(u){a.style.background="none";a.innerHTML=`<img class="oaw-face" alt="" src="${u}">`}else{a.innerHTML=a.oawInit[0];a.style.background=a.oawInit[1]}})}finally{facing=false}}
try{const main=document.getElementById("main");if(main)new MutationObserver(faces).observe(main,{childList:true,subtree:true})}catch(e){console.error(e)}
})();
