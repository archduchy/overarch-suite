/* Plan group (package C): Board, Tension, Hooks, Promises, Ideas, What-if. Actions: features/planning.py.
   The plan only changes through a preview and an explicit Apply (or a proposal in app/boards.json when the book has
   a plan generator). Ideas files are never changed; ratings, tags and notes live in appdata/ideas.json. */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk;
const G="Plan";
const plural=(n,w)=>n+" "+w+(n===1?"":"s");
const pillS=(t,cls)=>`<span class="pill oapl-pill ${cls||""}">${esc(t)}</span>`;
function card(title,body,span,extra){return`<section class="card span${span||12} m12"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`}

/* views whose data depends on the slider reload when it moves */
const WANT={};
function needN(name,n,d){if(!d||d.error||d.n===n)return false;const k=name+"\u0001"+OA.cur();
 if(WANT[k]!==n&&!OA.loading()){WANT[k]=n;setTimeout(()=>OA.invalidate(name),0)}return true}
const upd=(name,n,d)=>needN(name,n,d)?`<p class="note oapl-upd">Updating for chapter ${n}…</p>`:"";

/* ---------- shared preview and apply ---------- */
const LV={warn:"Check",info:"Note",good:"Better"};
function diffHtml(d){if(!d||!d.lines.length)return'<p class="mute">No change to the file.</p>';
 return`<p class="mute" style="margin:0 0 8px">${d.added} lines added, ${d.removed} removed${d.cut?" (long diff cut)":""}.</p><pre class="oapl-diff">${d.lines.map(l=>`<span class="${l.startsWith("@@")?"h":l.startsWith("+")&&!l.startsWith("+++")?"a":l.startsWith("-")&&!l.startsWith("---")?"d":""}">${esc(l)}</span>`).join("\n")}</pre>`}
function previewHtml(r){
 const map=r.mapping&&r.mapping.length?`<div class="oapl-map">${r.mapping.map(m=>`<span class="chip">ch ${m.from} &rarr; ch ${m.to}</span>`).join("")}</div>`:"";
 const ws=(r.warnings||[]).slice().sort((a,b)=>({warn:0,info:2,good:1}[a.level]-{warn:0,info:2,good:1}[b.level]));
 const wl=ws.length?`<div class="oapl-warns">${ws.map(w=>`<div class="oapl-w ${esc(w.level)}"><b>${esc(LV[w.level]||w.level)}</b><span>${esc(w.text)}</span></div>`).join("")}</div>`:'<p class="mute">Nothing tied to chapter numbers is affected.</p>';
 const how=r.will==="proposal"?`<p class="oapl-gen"><b>This plan is made by <code>${esc(r.generator)}</code>.</b> Running it again would overwrite <code>plan.yaml</code>, so Apply saves this change as a proposal in <code>app/boards.json</code> and leaves the plan as it is. Make the change in the generator (or ask Claude to), then run it.</p>`
  :`<p class="mute">Apply writes <code>outline/plan.yaml</code>. The old plan is kept in Settings, Version history, so you can undo it.${r.kept_comments?" Comments are kept.":" <b>Comments inside the plan can't be kept for this change</b> (header comments stay)."}</p>`;
 return`${map?`<h4 class="oapl-h">Renumbering</h4>${map}`:""}<h4 class="oapl-h">Tied to chapter numbers</h4>${wl}<h4 class="oapl-h">What happens</h4>${how}<h4 class="oapl-h">Change to the plan</h4>${diffHtml(r.diff)}`}
async function preview(r,applyFn,title){
 if(r.error){OA.toast("No preview: "+r.error,"error");return}
 const changes=(r.mapping&&r.mapping.length)||(r.changed&&r.changed.length);
 const book=OA.cur(),m=OA.modal(previewHtml(r)+`<div class="oapl-btns oapl-end"><button class="pbtn" data-pl-cancel="">Cancel</button>${changes?`<button class="pbtn pri" data-pl-apply="">${r.will==="proposal"?"Save as proposal":"Apply to the plan"}</button>`:""}</div>`,{title:title||"Preview",wide:true});
 m.el.addEventListener("click",async e=>{if(e.target.closest("[data-pl-cancel]")){m.close(null);return}
  const b=e.target.closest("[data-pl-apply]");if(!b)return;b.disabled=true;b.textContent="Working…";
  const x=await applyFn(r.stamp);if(x.error){OA.toast("Not applied: "+x.error,"error");b.disabled=false;b.textContent="Apply to the plan";return}
  OA.undoToast(x.message||"Done",{book,files:[{plan:true,version:x.version,stamp:x.stamp}]});m.close(true);OA.invalidate();if(!x.proposal&&typeof loadBook==="function")loadBook(OA.cur(),true)})}

/* ---------- 24 Board ---------- */
const BS={};   /* per book: {key, order, slots, mode} */
function bstate(d){const k=OA.cur(),key=d.movable.join(",")+"|"+d.stamp;let s=BS[k];
 if(!s||s.key!==key)s=BS[k]={key,order:d.movable.slice(),slots:d.movable.slice(),mode:s?s.mode:"up"};return s}
function arcOf(d,n){return d.arcs.find(a=>a.chapters[0]<=n&&n<=a.chapters[1])||null}
function bcard(c,slot,mov,i,len){const moved=mov&&c.n!==slot;
 const st=c.state==="planned"?pillS("planned","pl"):pillS(c.state==="ingested"?"written":"written, not ingested","wr");
 const words=c.words?fk(c.words)+" words":c.target?"target "+fk(c.target):"";
 const tags=[c.turn?"turn":"",c.loss?"loss":"",c.seeds?plural(c.seeds,"seed"):""].filter(Boolean);
 return`<div class="oapl-c ${c.state}${mov?" mov":""}${moved?" moved":""}"${mov?` draggable="true" tabindex="0" data-pb="${c.n}" aria-label="Chapter ${slot}, ${esc(c.title||c.goal||"untitled")}. Alt and arrow keys move it."`:""}>
  <div class="oapl-ct"><b class="${c.state!=="planned"?"clk":""}"${c.state!=="planned"?` data-ch="${c.n}"`:""}>Ch ${slot}</b>${moved?`<span class="mute">was ${c.n}</span>`:""}<span class="oapl-sp"></span>${st}</div>
  ${c.title?`<div class="oapl-title">${esc(c.title)}</div>`:""}
  <div class="oapl-goal ${c.goal?"":"mute"}">${esc(c.goal||(c.planned?"No goal in the plan":"No plan"))}</div>
  <div class="oapl-tags">${c.hook_type?`<span class="chip" title="Hook type">hook ${esc(c.hook_type)}</span>`:""}${c.payoff_type?`<span class="chip" title="Payoff type">payoff ${esc(c.payoff_type)}</span>`:""}${tags.map(t=>`<span class="chip">${esc(t)}</span>`).join("")}</div>
  <div class="oapl-cf"><span class="mute">${esc(words)}</span>${mov?`<span class="oapl-btns"><button class="pbtn oapl-mv" data-pb-mv="-1" data-pb-n="${c.n}" title="Move earlier (Alt+Left)" ${i===0?"disabled":""}>${lu("left")}</button><button class="pbtn oapl-mv" data-pb-mv="1" data-pb-n="${c.n}" title="Move later (Alt+Right)" ${i===len-1?"disabled":""}>${lu("right")}</button></span>`:""}</div></div>`}
function renderBoard(n,d){
 if(!d.cards.length)return card("Plan board",`<div class="empty">No chapters yet. Add chapter plans to <code>outline/plan.yaml</code> (goal, hook_type, payoff_type) and they appear here as cards you can reorder.</div>`);
 const s=bstate(d),by={};d.cards.forEach(c=>by[c.n]=c);
 const moves=s.order.filter((c,i)=>c!==s.slots[i]).length;
 /* what sits in each position: written chapters stay, unwritten slots take the chapters in s.order */
 const pos=[];const slotIx={};s.slots.forEach((x,i)=>slotIx[x]=i);
 for(const c of d.cards){if(slotIx[c.n]!=null)pos.push({slot:c.n,c:by[s.order[slotIx[c.n]]],mov:true,i:slotIx[c.n]});
  else if(c.state==="planned"||c.n<=n)pos.push({slot:c.n,c,mov:false})}
 const shown=s.mode==="all"?pos:pos.filter(p=>p.mov||p.c.state==="planned"||p.slot>d.last_written-3);
 const groups=[];for(const p of shown){const a=arcOf(d,p.slot),id=a?a.id:"";let g=groups[groups.length-1];if(!g||g.id!==id){g={id,a,items:[]};groups.push(g)}g.items.push(p)}
 const hidden=d.cards.filter(c=>c.state!=="planned"&&c.n>n).length;
 const gen=d.generator?`<p class="oapl-gen">This plan is made by <code>${esc(d.generator)}</code>. A new order is saved as a proposal in <code>app/boards.json</code>, because running the generator again would overwrite <code>plan.yaml</code>.</p>`:"";
 const props=(d.proposals||[]).length?`<div class="oapl-props"><div class="oapl-ct"><b>Saved proposals</b><span class="oapl-sp"></span><button class="pbtn" data-pb-clear="">Clear all</button></div>${d.proposals.slice().reverse().map(p=>`<div class="oapl-prop"><span class="mute">${esc(OA.when(p.at))}</span> ${esc(p.kind==="branch"?"What-if "+(p.branch&&p.branch.name||""):p.kind==="chapter"?"Chapter plan":"New order")}: ${(p.mapping||[]).map(m=>`ch ${m.from} &rarr; ${m.to}`).join(", ")||(p.chapters||[]).map(c=>"ch "+c).join(", ")}</div>`).join("")}</div>`:"";
 const head=`<div class="oapl-bar"><div class="seg2" id="oaplMode"><button data-pb-mode="up" class="${s.mode!=="all"?"on":""}">Upcoming</button><button data-pb-mode="all" class="${s.mode==="all"?"on":""}">All chapters</button></div>
  <button class="pbtn" data-pb-plan="">Chapter plan</button><span class="oapl-sp"></span><span class="mute">${moves?plural(moves,"chapter")+" moved, not saved":d.movable.length?"Drag unwritten chapters, or use the arrows":"No unwritten chapters to move"}</span>
  <span class="oapl-btns"><button class="pbtn" id="oaplReset" ${moves?"":"disabled"}>Reset</button><button class="pbtn pri" id="oaplPrev" ${moves?"":"disabled"}>Preview change</button></span></div>`;
 const body=groups.map(g=>`<h2 class="sect">${g.a?`${esc(g.a.title)} <span class="mute">ch ${g.a.chapters[0]}-${g.a.chapters[1]}</span>`:"No arc"}</h2><div class="oapl-grid">${g.items.map(p=>bcard(p.c,p.slot,p.mov,p.i,s.slots.length)).join("")}</div>`).join("");
 return`<div class="oapl">${card("Plan board",head+gen+props+(hidden?`<p class="note" style="margin-top:10px">${plural(hidden,"written chapter")} after chapter ${n} hidden by the slider.</p>`:""))}${body||'<div class="empty">Nothing to show with this filter.</div>'}</div>`}
function moveTo(s,from,to){const i=s.order.indexOf(from);if(i<0||to<0||to>=s.order.length)return false;s.order.splice(i,1);s.order.splice(to,0,from);return true}
function afterBoard(root,n,d){if(!d||!d.cards)return;const s=bstate(d);
 /* looked up in #main: while a change runs, inert copies of the board (the motion's #oa-win / #oa-old) come first in the page */
 const refocus=c=>{render();const el=document.getElementById("main").querySelector(`[data-pb="${c}"]`);if(el)el.focus()};
 root.querySelectorAll("[data-pb-mode]").forEach(b=>b.onclick=()=>{s.mode=b.dataset.pbMode;render()});
 root.querySelectorAll("[data-pb-mv]").forEach(b=>b.onclick=e=>{e.stopPropagation();const c=+b.dataset.pbN,i=s.order.indexOf(c);if(moveTo(s,c,i+(+b.dataset.pbMv)))refocus(c)});
 const rs=root.querySelector("#oaplReset");if(rs)rs.onclick=()=>{s.order=s.slots.slice();render()};
 const pv=root.querySelector("#oaplPrev");if(pv)pv.onclick=async()=>{const order=s.order.slice(),path=OA.cur();
  const r=await OA.call("plan.preview",{path,order});
  preview(r,stamp=>OA.call("plan.apply",{path,order,stamp}),"Preview: new chapter order")};
 const cp=root.querySelector("[data-pb-plan]");if(cp)cp.onclick=()=>OA.go("Chapter plan");
 const cl=root.querySelector("[data-pb-clear]");if(cl)cl.onclick=async()=>{if(!await OA.confirm("Remove the saved proposals? The plan is not touched.",{ok:"Remove"}))return;
  const r=await OA.call("plan.proposal_clear",{path:OA.cur()});if(r.error)OA.toast(r.error,"error");else OA.invalidate("Board")};
 let drag=null;
 root.querySelectorAll("[data-pb]").forEach(el=>{const c=+el.dataset.pb;
  el.ondragstart=e=>{drag=c;el.classList.add("dragging");try{e.dataTransfer.setData("text/plain",String(c));e.dataTransfer.effectAllowed="move"}catch(_){}};
  el.ondragend=()=>{drag=null;el.classList.remove("dragging");root.querySelectorAll(".oapl-c.over").forEach(x=>x.classList.remove("over"))};
  el.ondragover=e=>{if(drag==null||drag===c)return;e.preventDefault();el.classList.add("over")};
  el.ondragleave=()=>el.classList.remove("over");
  el.ondrop=e=>{e.preventDefault();if(drag==null||drag===c)return;const from=drag;drag=null;if(moveTo(s,from,s.order.indexOf(c)))refocus(from)};
  el.onkeydown=e=>{if(!e.altKey)return;const k=e.key,i=s.order.indexOf(c);
   const t=k==="ArrowLeft"||k==="ArrowUp"?i-1:k==="ArrowRight"||k==="ArrowDown"?i+1:null;if(t==null)return;e.preventDefault();if(moveTo(s,c,t))refocus(c)}})}

/* ---------- 25 Tension ---------- */
function renderTension(n,d){const note=upd("Tension",n,d);
 const W=d.weights,wt=o=>Object.entries(o).map(([k,v])=>`<span class="chip">${esc(k)} ${v}</span>`).join("");
 const formula=`<p class="oapl-f">The app's estimate adds <b>payoff + hook + extras</b> and scales the sum to 0-10 (points &times; 10 / ${+d.scale||15}). Chapters up to the slider's chapter (${+d.n}) use what the fact file recorded; later ones use the plan only, which has fewer inputs, so they are <b>plan estimates</b>. Your own rating always replaces the estimate, and the estimate stays shown next to it.</p>
  <div class="oapl-wt"><span class="pk">Payoff</span>${wt(W.payoff)}</div><div class="oapl-wt"><span class="pk">Hook</span>${wt(W.hook)}</div>
  <div class="oapl-wt"><span class="pk">Extras</span><span class="chip">dread ${W.extra.dread}</span><span class="chip">clash ${W.extra.clash}</span><span class="chip">turn ${W.extra.turn}</span><span class="chip">loss ${W.extra.loss}</span><span class="chip">a death ${W.extra.death}</span><span class="chip">each thread closed ${W.extra.closed} (up to 2)</span></div>
  <p class="mute" style="margin:8px 0 0">Types not in these lists count ${W.unknown}. A <b>flat stretch</b> is ${d.flat_run} or more chapters in a row that stay within ${d.flat_spread} point.</p>`;
 const rows=d.rows.filter(r=>r.value!=null);
 if(!rows.length)return`<div class="ov oapl">${note}${card("Tension","<div class=\"empty\">No chapter has a hook type, payoff type, dread, clash, turn or loss yet. Add them to <code>outline/plan.yaml</code> (or the fact files) and the curve appears here. You can also set a value by hand below.</div>")}${card("How it is worked out",formula,6)}${card("Set by hand",manualHtml(d),6)}</div>`;
 const lo=rows[0].ch,hi=rows[rows.length-1].ch,by={};d.rows.forEach(r=>by[r.ch]=r);const xs=[],ys=[],auto=[];
 for(let c=lo;c<=hi;c++){xs.push("Ch "+c);const r=by[c];ys.push(r&&r.value!=null?r.value:null);auto.push(r&&r.auto!=null?r.auto:null)}
 const anyMan=d.rows.some(r=>r.manual!=null),f1=v=>(+v).toFixed(1).replace(/\.0$/,"");
 const pts=[];for(let c=lo;c<=hi;c++){const r=by[c];if(!r||r.value==null)continue;
  if(r.manual!=null)pts.push({i:c-lo,v:r.value,color:"var(--orange)",label:"Ch "+c+": your rating"});
  else if(r.kind==="plan estimate")pts.push({i:c-lo,v:r.value,color:"var(--gray)",hollow:true,label:"Ch "+c+": plan estimate"})}
 const chart=OA.chart.line(anyMan?[{name:"Your rating, else the estimate",ys},{name:"App estimate",ys:auto,color:"var(--gray)"}]:[{name:"App estimate",ys}],{xs,min:0,fmt:f1,height:220,dots:pts,legend:true})
  +`<p class="mute oapl-key"><span class="oadotkey"></span> your rating &nbsp; <span class="oadotkey hollow"></span> plan estimate (no fact file yet) &nbsp; line without a dot: estimate from a written chapter. Click a chapter to rate it.</p>`;
 const est=`<p class="note oapl-est">${esc(d.estimate_note||"The line is the app's estimate, not a reader's rating.")}</p>`;
 const inFlat=new Set();d.flat.forEach(([a,b])=>{for(let c=a;c<=b;c++)inFlat.add(c)});
 const strip=`<div class="oapl-strip">${rows.map(r=>`<span class="oapl-cell clk ${inFlat.has(r.ch)?"flat":""} ${r.manual!=null?"man":""} ${r.kind==="plan estimate"?"plan":""}" data-pl-rate="${+r.ch}" style="--v:${+r.value/10}" data-oatip="${esc(`<b>Ch ${+r.ch}</b><span class="sep">|</span>${r.manual!=null?`your rating <b>${esc(f1(r.manual))}</b><span class="sep">|</span>app estimate ${r.auto==null?"none":esc(f1(r.auto))}`:`${esc(r.kind||"estimate")} <b>${esc(f1(r.value))}</b>`}${r.parts.length?"<br>"+r.parts.map(p=>esc(p[0])+" +"+esc(p[1])).join(", ")+(r.raw!=null?` = ${esc(r.raw)} points`:""):""}<br>Click to rate`)}"></span>`).join("")}</div>`;
 const flats=d.flat.length?`<div class="oapl-list">${d.flat.map(([a,b])=>`<div><b>Ch ${a}-${b}</b> <span class="mute">${b-a+1} chapters at about the same tension. Add a turn, a threat or a payoff somewhere in here.</span></div>`).join("")}</div>`:'<p class="mute" style="margin:0">No flat stretches.</p>';
 return`<div class="ov oapl">${note?`<div class="span12">${note}</div>`:""}${card("Tension by chapter",est+chart+strip+`<p class="note" style="margin:10px 0 0">Grey cells with a stripe are flat stretches; a dot marks your rating.</p>`)}${card("Flat stretches",flats,6)}${card("Set by hand",manualHtml(d),6)}${card("How it is worked out",formula)}</div>`}
function manualHtml(d){const man=d.rows.filter(r=>r.manual!=null);
 return`<div class="oapl-form"><label>Chapter <input type="number" min="1" id="oaplTCh" class="oapl-in" style="width:84px"></label><label>Tension <input type="number" min="0" max="10" step="0.5" id="oaplTV" class="oapl-in" style="width:84px"></label><span class="oapl-btns"><button class="pbtn" id="oaplTSet">Save</button><button class="pbtn" id="oaplTClr">Clear</button></span></div>
 ${man.length?`<div class="oapl-list">${man.map(r=>`<div class="oapl-row"><span>Ch ${+r.ch}: <b>${esc(r.manual)}</b> <span class="mute">(app estimate ${r.auto==null?"none":esc(r.auto)})</span></span><button class="pbtn" data-pl-tclr="${r.ch}">Clear</button></div>`).join("")}</div>`:'<p class="mute" style="margin:10px 0 0">No values set by hand. They are kept in <code>app/tension.json</code>, not in the plan.</p>'}`}
function afterTension(root,n,d){if(!d||!d.rows)return;
 const set=async(ch,value)=>{const book=OA.cur(),r=await OA.call("plan.tension_set",{path:book,ch,value});if(r.error){OA.toast("Not saved: "+r.error,"error");return}OA.undoToast(value==null?"Cleared":"Saved",{book,files:[r]});OA.invalidate("Tension");return true};
 const done=ok=>{if(ok){OA.forget("oaplTCh");OA.forget("oaplTV")}};const b=root.querySelector("#oaplTSet"),c=root.querySelector("#oaplTClr"),ch=root.querySelector("#oaplTCh"),v=root.querySelector("#oaplTV");
 if(b)b.onclick=()=>{if(!ch.value){OA.toast("Pick a chapter","warn");return}if(v.value===""){OA.toast("Type a value from 0 to 10","warn");return}set(+ch.value,+v.value).then(done)};
 if(c)c.onclick=()=>{if(!ch.value){OA.toast("Pick a chapter","warn");return}set(+ch.value,null).then(done)};
 root.querySelectorAll("[data-pl-tclr]").forEach(x=>x.onclick=()=>set(+x.dataset.plTclr,null));
 const rows=d.rows.filter(r=>r.value!=null),lo=rows.length?rows[0].ch:0,by={};d.rows.forEach(r=>by[r.ch]=r);
 const rate=ch=>{const r=by[ch]||{};const m=OA.modal(`<p class="mute">App estimate: <b>${r.auto==null?"none":esc(r.auto)}</b>${r.kind==="plan estimate"?" (plan estimate)":""}. Your rating replaces it on the line.</p>
  <div class="oapl-form"><label>Tension (0 to 10) <input type="number" min="0" max="10" step="0.5" class="oapl-in" id="oaplRate" value="${r.manual!=null?esc(r.manual):""}"></label></div>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn" id="oaplRClr"${r.manual==null?" disabled":""}>Clear</button><button class="pbtn pri oaprimary" id="oaplRSave">Save</button></div>`,{title:"Rate chapter "+ch});
  const inp=m.el.querySelector("#oaplRate");setTimeout(()=>inp.focus(),0);
  const save=()=>{const v=inp.value.trim();if(v===""||!(+v>=0&&+v<=10)){OA.toast("Type a value from 0 to 10","warn");return}m.close(null);set(ch,+v)};
  m.el.querySelector("#oaplRSave").onclick=save;inp.addEventListener("keydown",e=>{if(e.key==="Enter")save()});
  m.el.querySelector("#oaplRClr").onclick=()=>{m.close(null);set(ch,null)}};
 root.querySelectorAll("[data-pl-rate]").forEach(x=>x.onclick=()=>rate(+x.dataset.plRate));
 root.querySelectorAll(".oachart .oahz i[data-i]").forEach(x=>{x.classList.add("clk");x.onclick=()=>rate(lo+(+x.dataset.i))})}

/* ---------- 26 Hooks and payoffs ---------- */
const PALV=["var(--blue)","var(--pink)","var(--green)","var(--orange)","var(--purple)","var(--teal)","var(--red)","var(--indigo)","var(--gray)"];
function renderHooks(n,d){const note=upd("Hooks",n,d);
 if(!d.rows.length)return`<div class="oapl">${note}${card("Hooks and payoffs",'<div class="empty">No chapter has a hook type or payoff type yet. Add <code>hook_type</code> and <code>payoff_type</code> to each chapter in <code>outline/plan.yaml</code> (or the fact files) and the strips appear here.</div>')}</div>`;
 const hc={},pc={};d.hook_types.forEach((t,i)=>hc[t.toLowerCase()]=PALV[i%PALV.length]);d.payoff_types.forEach((t,i)=>pc[t.toLowerCase()]=PALV[i%PALV.length]);
 const colr=(map,t)=>!t?"var(--soft)":map[t]||"var(--gray)";
 const cell=(r,kind)=>{const t=kind==="hook"?r.hook_type:r.payoff_type,from=kind==="hook"?r.hook_from:r.payoff_from;
  const flag=kind==="hook"?(r.repeat?" rep":r.overused?" over":""):(r.drought?" dry":"");
  const tip=`<b>Ch ${r.ch}</b><span class="sep">|</span>${esc(t||"not set")}${from?` <span class="mute">(${from==="written"?"written":"planned"})</span>`:""}${kind==="hook"&&r.repeat?"<br>same hook as the chapter before":kind==="hook"&&r.overused?"<br>used 3 of the last 5":""}${kind==="payoff"&&r.drought?"<br>part of a payoff drought":""}`;
  return`<span class="oapl-hc${flag}${from==="plan"?" pl":""}${r.ch<=n?" clk":""}"${r.ch<=n?` data-ch="${r.ch}"`:""} style="background:${colr(kind==="hook"?hc:pc,t)}" data-oatip="${esc(tip)}">${esc((t||"").slice(0,3))}</span>`};
 const legend=(types,map)=>`<div class="legend oapl-leg">${types.map(t=>`<span><i style="--c:${map[t.toLowerCase()]}"></i>${esc(t)}</span>`).join("")}</div>`;
 const m=d.marks,count=(k)=>{const o={};d.rows.forEach(r=>{const t=r[k]||"not set";o[t]=(o[t]||0)+1});return Object.entries(o).sort((a,b)=>b[1]-a[1]).map(([label,value])=>({label,value,color:(k==="hook_type"?hc:pc)[label]||"var(--gray)"}))};
 const probs=[...m.repeat.map(c=>`<div><b>Ch ${c}</b> <span class="mute">ends on the same hook type as ch ${c-1}. Rotate them.</span></div>`),
  ...m.overused.map(c=>`<div><b>Ch ${c}</b> <span class="mute">one hook type ends 3 of the last 5 chapters.</span></div>`),
  ...m.droughts.map(([a,b])=>`<div><b>Ch ${a}-${b}</b> <span class="mute">${b-a+1} chapters in a row with payoff none or setup. Readers need something delivered.</span></div>`)];
 return`<div class="ov oapl">${note?`<div class="span12">${note}</div>`:""}${card("Hook at the end of each chapter",`<div class="oapl-hs">${d.rows.map(r=>cell(r,"hook")).join("")}</div>${legend(d.hook_types,hc)}`)}
 ${card("Payoff in each chapter",`<div class="oapl-hs">${d.rows.map(r=>cell(r,"payoff")).join("")}</div>${legend(d.payoff_types,pc)}`)}
 ${card("Problems",(probs.length?`<div class="oapl-list">${probs.join("")}</div>`:'<p class="mute" style="margin:0">No repeats in a row and no payoff droughts.</p>')+`<p class="note" style="margin:12px 0 0">Same rules as <code>novel.py lint</code>: a repeat is the same hook type as the chapter before; a drought is more than ${m.limit} chapters in a row with payoff none or setup (<code>max_chapters_without_payoff</code> in book.yaml). A red edge marks a repeat, a dashed edge a drought; faded cells are planned, not written.</p>`,6)}
 ${card("How often each is used",`<div class="oapl-two"><div><div class="pk">Hooks</div>${OA.chart.bars(count("hook_type"))}</div><div><div class="pk">Payoffs</div>${OA.chart.bars(count("payoff_type"))}</div></div>`,6)}</div>`}

/* ---------- 27 Promises ---------- */
let PF="all";
const SCLS={"overdue":"bad","due now":"warn","due soon":"warn","gone quiet":"quiet","open":"","binding":"oath","arc":"arc"};
function renderPromises(n,d){const note=upd("Promises",n,d);
 const items=d.items.filter(x=>PF==="all"||(PF==="threads"?x.kind==="thread":x.kind!=="thread"));
 const c=d.counts,k=(label,v,cls)=>`<div class="card kpi oapl-kpi span3 m6 ${cls||""}"><div class="mute">${esc(label)}</div><div class="oapl-kv">${v||0}</div></div>`;
 const kp=k("Overdue",c["overdue"],"bad")+k("Due now or soon",(c["due now"]||0)+(c["due soon"]||0),"warn")+k("Gone quiet",c["gone quiet"])+k("Open threads",(c["open"]||0)+(c["overdue"]||0)+(c["due now"]||0)+(c["due soon"]||0)+(c["gone quiet"]||0));
 const row=x=>{const due=x.due?(x.due[0]!=null?`due ch ${x.due[0]}-${x.due[1]}`:`due by ch ${x.due[1]}`):"no due chapter";
  const who=x.kind==="oath"?[x.who_name,x.to_name&&"to "+x.to_name].filter(Boolean).join(" "):(x.about_names||[]).join(", ");
  return`<div class="oapl-pr ${SCLS[x.state]||""}"><div class="oapl-ct"><b class="oapl-pt">${esc(x.kind==="oath"?"“"+x.title+"”":x.title)}</b><span class="oapl-sp"></span>${pillS(x.state,SCLS[x.state]||"")}</div>
  <div class="oapl-pm mute"><span>${esc(x.kind==="arc"?"arc promise, "+x.arc:x.what)}</span>${who?`<span>${esc(who)}</span>`:""}<span class="clk" data-ch="${x.since}">since ch ${x.since}</span><span>${plural(x.age,"chapter")} old</span>
  ${x.kind==="thread"?`<span>${esc(due)}</span><span>last came up ch ${x.last}${x.quiet?` (${plural(x.quiet,"chapter")} ago)`:""}</span>${x.planned_in&&x.planned_in.length?`<span>planned in ch ${x.planned_in.join(", ")}</span>`:"<span>not in the plan yet</span>"}`:""}${x.kind==="arc"?`<span>arc ends ch ${x.due[1]}</span>`:""}</div></div>`};
 const list=items.length?items.map(row).join(""):`<div class="empty">${d.items.length?"Nothing in this filter.":n?"Nothing is owed to readers as of chapter "+n+". Threads opened in the fact files, binding quotes (oaths, vows, prophecies) and the arc's promise appear here.":"The slider is at 0: no chapter read yet, so nothing is owed."}</div>`;
 return`<div class="ov oapl">${note?`<div class="span12">${note}</div>`:""}${kp}${card("What readers are owed at chapter "+n,`<div class="oapl-bar" style="margin-bottom:12px"><div class="seg2">${[["all","All"],["threads","Threads"],["oaths","Oaths and arc"]].map(([v,l])=>`<button data-pl-pf="${v}" class="${PF===v?"on":""}">${l}</button>`).join("")}</div><button class="pbtn" data-pl-pay="">Payoffs</button><span class="oapl-sp"></span><span class="mute">Most urgent first. Quiet means untouched for over ${d.stale_after} chapters; due soon means within ${d.due_soon}.</span></div>${list}`)}</div>`}
function afterPromises(root){const py=root.querySelector("[data-pl-pay]");if(py)py.onclick=()=>OA.go("Payoffs");
 root.querySelectorAll("[data-pl-pf]").forEach(b=>b.onclick=()=>{PF=b.dataset.plPf;render()})}

/* ---------- 28 Ideas ---------- */
const IS={tag:"",sort:"rating"};
const star=(r,id,kind)=>`<span class="oapl-stars" role="group" aria-label="Rating">${[1,2,3,4,5].map(i=>`<button class="oapl-star ${i<=r?"on":""}" data-il-rate="${i}" data-il-id="${esc(id)}" data-il-kind="${kind}" title="${i} of 5">${lu("star",0,i<=r)}</button>`).join("")}</span>`;
function renderIdeas(n,d){
 let cs=d.cards.filter(c=>!IS.tag||c.tags.includes(IS.tag));
 cs=cs.slice().sort((a,b)=>IS.sort==="rating"?(b.rating-a.rating)||a.title.localeCompare(b.title):IS.sort==="new"?String(b.modified).localeCompare(String(a.modified)):a.title.localeCompare(b.title));
 const add=card("New idea",`<textarea id="oaplNew" class="oapl-in oapl-ta" rows="3" maxlength="4000" placeholder="One line is enough. The first line becomes the title."></textarea><div class="oapl-form" style="margin-top:8px"><input id="oaplNewTags" class="oapl-in" placeholder="Tags, with commas" style="flex:1"><span class="oapl-btns"><button class="pbtn pri" id="oaplAdd">Add idea</button></span></div>`,12);
 const bar=`<div class="oapl-bar span12"><div class="seg2">${[["rating","Best rated"],["new","Newest"],["name","A-Z"]].map(([v,l])=>`<button data-il-sort="${v}" class="${IS.sort===v?"on":""}">${l}</button>`).join("")}</div>
  ${d.tags.length?`<div class="oapl-chips"><button class="chip oapl-tag ${!IS.tag?"on":""}" data-il-tag="">All</button>${d.tags.map(t=>`<button class="chip oapl-tag ${IS.tag===t?"on":""}" data-il-tag="${esc(t)}">${esc(t)}</button>`).join("")}</div>`:""}<span class="oapl-sp"></span><span class="mute">${plural(d.cards.length,"idea")}</span></div>`;
 const icard=c=>`<section class="card span6 m12 oapl-idea" data-il-card="${esc(c.id)}"><div class="chead"><h3>${esc(c.title)}</h3>${star(c.rating,c.id,c.kind)}</div>
  <div class="mute oapl-meta">${c.kind==="file"?`<code>ideas/${esc(c.name)}</code> &middot; `:"Quick idea &middot; "}${esc(OA.when(c.modified))} &middot; ${fk(c.words)} words</div>
  <p class="oapl-ex">${esc(c.excerpt)}${c.excerpt.length>=320?"…":""}</p>
  ${c.sections.length?`<div class="oapl-chips">${c.sections.map(s=>`<span class="chip">${esc(s)}</span>`).join("")}</div>`:""}
  <label class="oapl-lab">Tags<input class="oapl-in" data-il-tags="${esc(c.id)}" data-il-kind="${c.kind}" value="${esc(c.tags.join(", "))}" placeholder="comma, separated"></label>
  <label class="oapl-lab">Notes<textarea class="oapl-in oapl-ta" rows="2" data-il-notes="${esc(c.id)}" data-il-kind="${c.kind}" maxlength="4000">${esc(c.notes)}</textarea></label>
  <div class="oapl-btns" style="margin-top:10px">${c.kind==="file"?`<button class="pbtn" data-il-open="${esc(c.id)}">Read</button>`:""}<button class="pbtn" data-il-start="${esc(c.id)}">Start a book from this</button>${c.kind==="quick"?`<button class="pbtn" data-il-del="${esc(c.id)}">Remove</button>`:""}</div></section>`;
 const empty=!d.cards.length?card("Ideas",`<div class="empty">${d.folder_exists?"No ideas yet.":"There is no <code>ideas</code> folder yet."} Put Markdown or text files in <code>${esc(d.folder)}</code>, or add a quick idea above. Ratings, tags and notes are kept in <code>appdata/ideas.json</code>; the files are never changed.</div>`):"";
 return`<div class="ov oapl">${add}${d.note?`<p class="note span12">${esc(d.note)}</p>`:""}${d.cards.length?bar:""}${empty}${cs.map(icard).join("")}</div>`}
function afterIdeas(root,n,d){if(!d||!d.cards)return;const find=id=>d.cards.find(c=>c.id===id);
 const set=async(id,kind,values,quiet)=>{const r=await OA.call("ideas.set",{id,kind,values});if(r.error){OA.toast("Not saved: "+r.error,"error");return false}if(!quiet)OA.toast("Saved","ok");return true};
 const ad=root.querySelector("#oaplAdd");if(ad)ad.onclick=async()=>{const t=root.querySelector("#oaplNew").value.trim();if(!t){OA.toast("Write the idea first","warn");return}
  const r=await OA.call("ideas.add",{text:t,tags:root.querySelector("#oaplNewTags").value});if(r.error){OA.toast(r.error,"error");return}OA.forget("oaplNew");OA.forget("oaplNewTags");OA.toast("Idea added","ok");OA.invalidate("Ideas")};
 root.querySelectorAll("[data-il-sort]").forEach(b=>b.onclick=()=>{IS.sort=b.dataset.ilSort;render()});
 root.querySelectorAll("[data-il-tag]").forEach(b=>b.onclick=()=>{IS.tag=b.dataset.ilTag;render()});
 root.querySelectorAll("[data-il-rate]").forEach(b=>b.onclick=async()=>{const c=find(b.dataset.ilId),v=+b.dataset.ilRate,nv=c&&c.rating===v?0:v;
  if(await set(b.dataset.ilId,b.dataset.ilKind,{rating:nv},true))OA.invalidate("Ideas")});
 root.querySelectorAll("[data-il-tags]").forEach(i=>i.onchange=async()=>{if(await set(i.dataset.ilTags,i.dataset.ilKind,{tags:i.value}))OA.invalidate("Ideas")});
 root.querySelectorAll("[data-il-notes]").forEach(i=>i.onchange=async()=>{const v=i.value;if(await set(i.dataset.ilNotes,i.dataset.ilKind,{notes:v})){const c=find(i.dataset.ilNotes);if(c)c.notes=v}});
 root.querySelectorAll("[data-il-open]").forEach(b=>b.onclick=async()=>{const r=await OA.call("ideas.read",{name:b.dataset.ilOpen});if(r.error){OA.toast(r.error,"error");return}
  OA.modal(`${r.note?`<p class="note">${esc(r.note)}</p>`:""}<div class="oapl-md">${OA.md(r.text)}</div>`,{title:r.name,wide:true})});
 root.querySelectorAll("[data-il-del]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Remove this quick idea? This can't be undone.",{ok:"Remove",danger:true}))return;
  const r=await OA.call("ideas.remove",{id:b.dataset.ilDel});if(r.error)OA.toast(r.error,"error");else OA.invalidate("Ideas")});
 root.querySelectorAll("[data-il-start]").forEach(b=>b.onclick=async()=>{const c=find(b.dataset.ilStart);if(!c)return;
  /* the new novel wizard (page/80-extras.js) opens prefilled; the fallbacks below run only when it is missing */
  if(typeof OA.newBook==="function"&&OA.views().some(v=>v.name==="New novel")){try{OA.newBook({title:c.title,file:c.kind==="file"?c.name:"",text:c.kind==="quick"?c.text:c.excerpt,tags:c.tags||[]});return}catch(e){OA.toast("The new novel wizard could not open: "+(e&&e.message||e),"warn")}}
  if(d.new_book){const r=await OA.call(d.new_book_action,{idea:{title:c.title,file:c.kind==="file"?c.name:null,text:c.kind==="quick"?c.text:c.excerpt,tags:c.tags}});
   if(!r.error){OA.toast(r.message||"New book started","ok");return}OA.toast("The new book wizard said: "+r.error,"warn")}
  const m=OA.modal(`<p style="margin:0 0 10px">${d.new_book?"The wizard could not start, so here is the command.":"The new book wizard isn't in this app yet."} Run this in the project folder to make the book folder, then plan it with the story planner:</p><pre class="oapl-diff" id="oaplCmd">${esc(c.command)}</pre><div class="oapl-btns oapl-end"><button class="pbtn" data-il-copy="">Copy</button></div>`,{title:"Start a book from “"+c.title+"”"});
  m.el.querySelector("[data-il-copy]").onclick=async()=>{try{await navigator.clipboard.writeText(c.command);OA.toast("Copied","ok")}catch(e){OA.toast("Could not copy: select the text instead","warn")}}})}

/* ---------- 29 What-if ---------- */
let WSEL={};
/* branch edits run one after the other, each on top of the branch as the last save left it, so two quick clicks both count */
let WQ=Promise.resolve(),WBUSY=0;const WLAST={};
const FL={title:"Title",goal:"Goal",hook_type:"Hook",payoff_type:"Payoff",dread:"Dread",clash:"Clash",turn:"Turn",notes:"Notes",beats:"Beats",words:"Words"};
const show=v=>v==null||v===""?"":Array.isArray(v)?v.map(x=>typeof x==="object"?JSON.stringify(x):x).join(" / "):typeof v==="object"?JSON.stringify(v):String(v);
function sideCell(p,diff,other){if(!p)return'<td class="mute">Not in this plan</td>';
 const keys=Object.keys(FL).filter(k=>p[k]!=null&&p[k]!==""||diff.includes(k));
 return`<td>${keys.map(k=>`<div class="oapl-fv${diff.includes(k)?" chg":""}"><span class="pk">${esc(FL[k])}</span> ${esc(show(p[k]))||'<span class="mute">(none)</span>'}</div>`).join("")||'<span class="mute">Empty</span>'}</td>`}
function renderWhatif(n,d){const bs=d.branches,k=OA.cur();let sel=bs.find(b=>b.id===WSEL[k])||bs[0]||null;
 const gen=d.generator?`<p class="oapl-gen">This plan is made by <code>${esc(d.generator)}</code>, so applying a branch saves it as a proposal in <code>app/boards.json</code> instead of changing <code>plan.yaml</code>.</p>`:"";
 const intro=`<p class="mute" style="margin:0 0 10px">A branch is a copy of the unwritten part of the plan that you can change freely. It is kept in <code>app/branches.json</code> and never touches the plan unless you preview it and press Apply.</p>${gen}`;
 const list=`<div class="oapl-bar">${bs.length?`<div class="seg2 oapl-bsel">${bs.map(b=>`<button data-wf-sel="${esc(b.id)}" class="${sel&&sel.id===b.id?"on":""}">${esc(b.name)}</button>`).join("")}</div>`:""}<span class="oapl-sp"></span><span class="oapl-btns"><input id="oaplBName" class="oapl-in" placeholder="Name of a new branch" maxlength="80" style="width:200px"><button class="pbtn" id="oaplBNew">New branch</button></span></div>`;
 if(!sel)return`<div class="oapl">${card("What-if",intro+list+`<div class="empty">No branches yet. ${d.movable.length?"A new branch starts as a copy of the "+plural(d.movable.length,"unwritten chapter")+" in the plan.":"There are no unwritten chapters in the plan, so a new branch starts empty; add chapters to it."}</div>`)}</div>`;
 const rows=sel.rows.length?`<div class="sheet"><table class="oapl-side"><tr><th style="width:70px">Chapter</th><th>Plan now</th><th>${esc(sel.name)}</th><th style="width:150px"></th></tr>${sel.rows.map(r=>`<tr class="${r.diff.length||r.new?"chg":""}"><td><b>Ch ${r.ch}</b>${r.new?'<div class="mute">new</div>':r.diff.length?`<div class="mute">${plural(r.diff.length,"change")}</div>`:""}</td>${sideCell(r.real,[],null)}${r.branch?sideCell(r.branch,r.diff):'<td class="mute">Not in this branch</td>'}<td><span class="oapl-btns">${r.branch?`<button class="pbtn" data-wf-edit="${r.ch}">Edit</button><button class="pbtn" data-wf-drop="${r.ch}">Remove</button>`:`<button class="pbtn" data-wf-take="${r.ch}">Add to branch</button>`}</span></td></tr>`).join("")}</table></div>`:'<div class="empty">This branch has no chapters. Add one below.</div>';
 const head=`<div class="oapl-bar" style="margin-top:12px"><b>${esc(sel.name)}</b><span class="mute">${sel.changed.length?plural(sel.changed.length,"chapter")+" differ from the plan":"same as the plan"}</span><span class="oapl-sp"></span><span class="oapl-btns"><button class="pbtn" id="oaplBAdd">Add a chapter</button><button class="pbtn" id="oaplBRen">Rename</button><button class="pbtn" id="oaplBDel">Delete</button><button class="pbtn pri" id="oaplBPrev" ${sel.changed.length?"":"disabled"}>Preview and apply</button></span></div>${sel.note?`<p class="mute">${esc(sel.note)}</p>`:""}`;
 return`<div class="oapl">${card("What-if",intro+list+head)}${card("Side by side",rows)}</div>`}
function editForm(ch,e,d){const opt=(list,v)=>`<option value="">(none)</option>${list.map(t=>`<option ${String(v||"").toLowerCase()===t.toLowerCase()?"selected":""}>${esc(t)}</option>`).join("")}${v&&!list.map(x=>x.toLowerCase()).includes(String(v).toLowerCase())?`<option selected>${esc(v)}</option>`:""}`;
 const tx=(k,rows)=>`<label class="oapl-lab">${esc(FL[k])}<textarea class="oapl-in oapl-ta" rows="${rows||2}" data-wf-f="${k}">${esc(k==="beats"?(Array.isArray(e.beats)?e.beats.map(show).join("\n"):show(e.beats)):show(e[k]))}</textarea></label>`;
 const ip=k=>`<label class="oapl-lab">${esc(FL[k])}<input class="oapl-in" data-wf-f="${k}" value="${esc(show(e[k]))}"></label>`;
 return`${ip("title")}${tx("goal")}<div class="oapl-two"><label class="oapl-lab">Hook<select class="oapl-in" data-wf-f="hook_type">${opt(d.hook_types,e.hook_type)}</select></label><label class="oapl-lab">Payoff<select class="oapl-in" data-wf-f="payoff_type">${opt(d.payoff_types,e.payoff_type)}</select></label></div>
 ${tx("dread")}${tx("clash")}${tx("turn")}${tx("beats",5)}${tx("notes",3)}<label class="oapl-lab">Words<input class="oapl-in" type="number" min="100" max="20000" data-wf-f="words" value="${esc(show(e.words))}" style="width:120px"></label>
 <p class="mute" style="font-size:12.5px">Beats: one per line. Other fields the plan has for this chapter (cast, threads, seeds, rests_on…) are kept as they are.</p><div class="oapl-btns oapl-end"><button class="pbtn" data-wf-cancel="">Cancel</button><button class="pbtn pri" data-wf-save="">Save in branch</button></div>`}
function afterWhatif(root,n,d){if(!d||!d.branches)return;const k=OA.cur(),path=k;const sel=d.branches.find(b=>b.id===WSEL[k])||d.branches[0];
 if(!WBUSY&&!OA.loading())for(const x of Object.keys(WLAST))delete WLAST[x]; /* the data on screen is as new as the file */
 const lk=id=>path+"\u0001"+id,now=()=>WLAST[lk(sel.id)]||sel;
 const save=async b=>{const r=await OA.call("whatif.save",{path,branch:b});if(r.error){OA.toast("Not saved: "+r.error,"error");return null}WLAST[lk(r.branch.id)]=r.branch;if(OA.cur()===k)WSEL[k]=r.branch.id;OA.invalidate("What-if");return r.branch};
 const queue=f=>{WBUSY++;const p=WQ.then(f);WQ=p.then(()=>{WBUSY--},()=>{WBUSY--});return p};
 root.querySelectorAll("[data-wf-sel]").forEach(b=>b.onclick=()=>{WSEL[k]=b.dataset.wfSel;render()});
 const nb=root.querySelector("#oaplBNew");if(nb)nb.onclick=async()=>{const nm=root.querySelector("#oaplBName").value.trim();if(!nm){OA.toast("Give the branch a name","warn");return}if(await save({name:nm})){OA.forget("oaplBName");OA.toast("Branch made","ok")}};
 if(!sel)return;
 const chs=()=>JSON.parse(JSON.stringify(now().chapters||{}));
 const put=(c,entry)=>queue(()=>{const b=now(),all=chs();if(entry===null)delete all[c];else all[c]=entry;return save({id:sel.id,name:b.name,note:b.note||"",chapters:all})});
 const edit=c=>{const e=(now().chapters||{})[c]||{};const m=OA.modal(editForm(c,e,d),{title:`${sel.name}: chapter ${c}`,wide:true});
  m.el.addEventListener("click",async ev=>{if(ev.target.closest("[data-wf-cancel]")){m.close(null);return}if(!ev.target.closest("[data-wf-save]"))return;
   const ne=JSON.parse(JSON.stringify(e));m.el.querySelectorAll("[data-wf-f]").forEach(f=>{const key=f.dataset.wfF,v=f.value.trim();if(v==="")delete ne[key];else ne[key]=key==="beats"?v.split(/\n+/).map(x=>x.trim()).filter(Boolean):key==="words"?+v:v});
   if(await put(String(c),ne)){m.close(true);OA.toast("Saved in the branch. The plan is unchanged.","ok")}})};
 root.querySelectorAll("[data-wf-edit]").forEach(b=>b.onclick=()=>edit(+b.dataset.wfEdit));
 root.querySelectorAll("[data-wf-drop]").forEach(b=>b.onclick=async()=>{if(await OA.confirm(`Remove chapter ${b.dataset.wfDrop} from this branch? The plan is not touched.`,{ok:"Remove",danger:true}))put(b.dataset.wfDrop,null)});
 root.querySelectorAll("[data-wf-take]").forEach(b=>b.onclick=()=>{const r=sel.rows.find(x=>x.ch===+b.dataset.wfTake);put(b.dataset.wfTake,JSON.parse(JSON.stringify(r&&r.real||{})))});
 const ad=root.querySelector("#oaplBAdd");if(ad)ad.onclick=()=>{const used=[...Object.keys(now().chapters||{}).map(Number),...sel.rows.map(r=>r.ch),d.last_written];edit(Math.max(...used)+1)};
 const rn=root.querySelector("#oaplBRen");if(rn)rn.onclick=()=>{const m=OA.modal(`<label class="oapl-lab">Name<input class="oapl-in" id="oaplRn" maxlength="80" value="${esc(sel.name)}"></label><label class="oapl-lab">Note<textarea class="oapl-in oapl-ta" id="oaplRnN" rows="3" maxlength="2000">${esc(sel.note||"")}</textarea></label><div class="oapl-btns oapl-end"><button class="pbtn pri" id="oaplRnS">Save</button></div>`,{title:"Rename branch"});
  m.el.querySelector("#oaplRnS").onclick=async()=>{const name=m.el.querySelector("#oaplRn").value,note=m.el.querySelector("#oaplRnN").value;if(await queue(()=>save({id:sel.id,name,note,chapters:chs()})))m.close(true)}};
 const dl=root.querySelector("#oaplBDel");if(dl)dl.onclick=async()=>{if(!await OA.confirm(`Delete the branch "${sel.name}"? The plan is not touched.`,{ok:"Delete",danger:true}))return;
  const r=await OA.call("whatif.delete",{path,id:sel.id});if(r.error)OA.toast(r.error,"error");else{delete WSEL[k];OA.invalidate("What-if")}};
 const pv=root.querySelector("#oaplBPrev");if(pv)pv.onclick=async()=>{const r=await OA.call("whatif.preview",{path,id:sel.id});
  preview(r,stamp=>OA.call("whatif.apply",{path,id:sel.id,stamp}),"Preview: apply "+sel.name)}}

OA.view({name:"Board",group:G,order:10,load:({book})=>OA.call("plan.board",{path:book}),render:renderBoard,after:afterBoard});
OA.view({name:"Tension",group:G,order:20,load:({book,n})=>OA.call("plan.tension",{path:book,n}),render:renderTension,after:afterTension});
OA.view({name:"Hooks",group:G,order:30,load:({book,n})=>OA.call("plan.hooks",{path:book,n}),render:renderHooks});
OA.view({name:"Promises",group:G,order:40,load:({book,n})=>OA.call("plan.promises",{path:book,n}),render:renderPromises,after:afterPromises});
OA.view({name:"Ideas",group:G,order:50,global:true,load:()=>OA.call("ideas.list"),render:renderIdeas,after:afterIdeas});
OA.view({name:"What-if",group:G,order:60,load:({book})=>OA.call("whatif.list",{path:book}),render:renderWhatif,after:afterWhatif});
})();
