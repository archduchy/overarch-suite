/* Planning many chapters (batch C): Chapter plan (with Seeds), Payoffs (Calendar, Subplots, Ending) and Scene bank.
   Actions: features/planplus.py. The plan changes only on "Save to the plan"; with a plan generator it becomes a
   proposal. Everything else is kept in the book's app/ folder. */
(function(){
"use strict";
const esc=OA.esc,G="Plan";
const plural=(n,w)=>n+" "+w+(n===1?"":"s");
const card=(title,body,span,extra)=>`<section class="card span${span||12} m12"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`;
const pill=(t,cls)=>`<span class="pill oapp-pill ${cls||""}">${esc(t)}</span>`;
const chLink=c=>`<span class="clk oapp-ch" data-ch="${+c}">ch ${+c}</span>`;
const seg=(attr,opts,on)=>`<div class="seg2">${opts.map(([v,l])=>`<button ${attr}="${v}" class="${v===on?"on":""}">${esc(l)}</button>`).join("")}</div>`;
const opt=(v,label,sel)=>`<option value="${esc(v)}"${v===sel?" selected":""}>${esc(label)}</option>`;
const clone=o=>JSON.parse(JSON.stringify(o));
const fail=(r,what)=>{if(r&&r.error){OA.toast(what+": "+r.error,"error");return true}return false};

/* views whose data depends on the slider reload when it moves */
const WANT={};
function upd(name,n,d){if(!d||d.n===n)return"";const k=name+"\u0001"+OA.cur();
 if(WANT[k]!==n&&!OA.loading()){WANT[k]=n;setTimeout(()=>OA.invalidate(name),0)}return`<p class="note">Updating for chapter ${n}…</p>`}

/* ================= Chapter plan ================= */
const ST={};          /* per book: {side, ch, forms:{ch:{orig,cur,stamp,warn,proposed}}, undo, filter} */
const state=()=>ST[OA.cur()]||(ST[OA.cur()]={side:"plan",ch:null,forms:{},undo:null,filter:"all"});
/* other chapter numbers (a split, a join, or its undo): the chapter on screen and unsaved forms move along. `gen`: an answer
   asked for before that is about the old numbers */
OA.onMoved((book,one)=>{const S=ST[book];if(!S)return;S.gen=(S.gen||0)+1;S.undo=null;if(S.ch!=null)S.ch=one(+S.ch);
 const old=S.forms;S.forms={};for(const c of Object.keys(old))if(dirty(old[c])||old[c].proposed){const n=one(+c);if(!S.forms[n]||dirty(old[c]))S.forms[n]=old[c]}});
OA.planDirty=(book,ch)=>{const f=ST[book]&&ST[book].forms[ch];return!!f&&dirty(f)};
const LINES=["beats","seeded_details","props"],ARR=["cast","threads"];
function toForm(f){const o={};for(const k in f){const v=f[k];o[k]=ARR.includes(k)?v.slice():LINES.includes(k)?(Array.isArray(v)?v.join("\n"):""):String(v==null?"":v)}return o}
const norm=(k,v)=>ARR.includes(k)?JSON.stringify(v):LINES.includes(k)?v.split("\n").map(x=>x.trim()).filter(Boolean).join("\n"):v.trim();
function changes(st){const o={};for(const k in st.cur)if(norm(k,st.cur[k])!==norm(k,st.orig[k]))o[k]=st.cur[k];return o}
const dirty=st=>{const c=changes(st);return Object.keys(c).length>0&&JSON.stringify(c)!==st.proposed};
function sync(d){const S=state();if(d._in&&S.forms[d.ch])return S.forms[d.ch]; /* gone after save or discard: rebuilt until the reload lands */
 d._in=1;S.ch=d.ch;
 const server=toForm(d.fields);let st=S.forms[d.ch];
 if(!st||!dirty(st))st=S.forms[d.ch]={orig:server,cur:clone(server),proposed:st&&st.proposed};
 else{const mine=changes(st),both=Object.keys(mine).filter(k=>norm(k,server[k])!==norm(k,st.orig[k])&&norm(k,server[k])!==norm(k,mine[k]));
  if(both.length)setTimeout(()=>OA.toast("Also changed in the plan since you started: "+both.join(", ").replace(/_/g," ")+". Your text would replace it. Press Preview to compare.","warn"),0);
  st.orig=server;st.cur=Object.assign(clone(server),mine)}
 st.stamp=d.stamp;st.warn=d.warnings;st.fresh=!Object.keys(changes(st)).length;return st}

/* other screens open this view at one chapter (page/52-canon.js) */
OA.planAt=ch=>{if(ch)state().ch=+ch;OA.invalidate("Chapter plan");OA.go("Chapter plan")};

/* closing the window asks while the form holds unsaved changes (the OA.unsaved pattern of 00-core) */
const coreUnsaved=OA.unsaved;
OA.unsaved=()=>coreUnsaved()||Object.values(ST).some(S=>Object.values(S.forms).some(dirty));

function warnsHtml(w){return w&&w.length?`<div class="oapp-warns">${w.map(x=>`<div class="oapp-w ${x.level==="warn"?"warn":""}"><b>${x.level==="warn"?"Check":"Note"}</b><span>${esc(x.text)}</span></div>`).join("")}</div>`:'<p class="mute" style="margin:0">Nothing to check.</p>'}
function bankMatches(d,st){const who=new Set([st.cur.pov,...st.cur.cast].filter(Boolean));
 const th=new Set();st.cur.threads.forEach(t=>{th.add(t.toLowerCase());const x=d.threads.find(y=>y.id===t);if(x)th.add(x.title.toLowerCase())});
 return(d.bank||[]).filter(b=>b.people.some(p=>who.has(p))||b.tags.some(t=>th.has(t.toLowerCase()))||(d.arc&&b.arc===d.arc.id)).slice(-8).reverse()}
function chips(d,st,key){const names={};(key==="cast"?d.entities:d.threads).forEach(e=>names[e.id]=key==="cast"?e.name:e.title);
 return`<div class="oapp-chips">${st.cur[key].map(id=>`<span class="chip${names[id]?"":" oapp-unknown"}">${esc(names[id]||id+(key==="cast"?" (no card)":" (not open)"))}<button class="oapp-x" data-pp-rm="${key}" data-v="${esc(id)}" title="Remove" aria-label="Remove ${esc(names[id]||id)}">${lu("x")}</button></span>`).join("")||'<span class="mute">None</span>'}</div>`}
function formHtml(d,st){const c=st.cur,fid=k=>`oapp-c${d.ch}-${k}`; /* ids per chapter, so typed-text drafts never cross chapters */
 const held=d.locked||{};
 const area=(k,label,rows,hint)=>`<label class="oapp-lab">${label}${held[k]?` <span class="mute">read only here: ${esc(held[k])}. Edit it in outline/plan.yaml.</span>`:hint?` <span class="mute">${hint}</span>`:""}<textarea id="${fid(k)}" data-pp-f="${k}" rows="${rows}"${held[k]?" readonly":""}>${esc(c[k])}</textarea></label>`;
 const sel=(k,label,opts)=>`<label class="oapp-lab">${label}<select id="${fid(k)}" data-pp-f="${k}">${opt("","(none)",c[k])}${opts.map(([v,l])=>opt(v,l,c[k])).join("")}${c[k]&&!opts.some(o=>o[0]===c[k])?opt(c[k],c[k],c[k]):""}</select></label>`;
 const chars=d.entities.filter(e=>e.type==="character"),rest=d.entities.filter(e=>e.type!=="character");
 return`<div class="oapp-two">${sel("pov","Point of view",chars.map(e=>[e.id,e.name]))}<label class="oapp-lab"><span>Words <span class="mute">${d.words_default?"(empty means "+esc(d.words_default)+")":""}</span></span><input type="number" min="100" max="20000" id="${fid("words")}" data-pp-f="words" value="${esc(c.words)}"></label></div>
 <div class="oapp-lab">Cast${chips(d,st,"cast")}<div class="oapp-row"><select id="oapp-addcast" data-pp-add="cast"><option value="">Add a name…</option>${[...chars,...rest].filter(e=>!c.cast.includes(e.id)).map(e=>opt(e.id,e.name,"")).join("")}</select><input id="oapp-typecast" placeholder="or type a name or id"><button class="pbtn" id="oapp-typeadd">Add</button></div></div>
 ${area("beats","Beats",5,"one per line")}
 <div class="oapp-lab">Threads${chips(d,st,"threads")}<select id="oapp-addthread" data-pp-add="threads"><option value="">Add an open thread…</option>${d.threads.filter(t=>!c.threads.includes(t.id)).map(t=>opt(t.id,t.title,"")).join("")}</select></div>
 ${area("goal","Goal",2,"what the point of view character wants")}${area("dread","Dread",2,"what the reader should fear")}${area("clash","Clash",2,"two people who both have a point")}
 <div class="oapp-two">${sel("payoff_type","Payoff",d.payoff_types.map(t=>[t,t]))}${sel("hook_type","Hook",d.hook_types.map(t=>[t,t]))}</div>
 ${area("seeded_details","Details to plant",3,"one per line")}${area("props","Names, places and objects to use",3,"one per line")}${area("notes","Notes",4)}`}
function renderPlanSide(n,d){const S=state(),st=sync(d),ch=d.ch,c=Object.keys(changes(st)).length;
 const pick=`<div class="oapp-row"><select id="oapp-ch" aria-label="Chapter">${d.chapters.map(x=>`<option value="${x}"${x===ch?" selected":""}>Chapter ${x}${x===d.next?" (next)":""}</option>`).join("")}</select><span class="mute">${d.planned?"Has a plan":"No plan yet"}${d.arc?", "+esc(d.arc.title):""}</span><span class="oapp-sp"></span><input type="number" min="1" id="oapp-newch" placeholder="Chapter number" style="width:140px"><button class="pbtn" id="oapp-new">New chapter plan</button></div>`;
 const gen=d.generator?`<p class="oapp-gen">This plan is made by <code>${esc(d.generator)}</code>. Your change is saved as a proposal in <code>app/boards.json</code>; <code>plan.yaml</code> is not changed.</p>`:"";
 const undo=S.undo&&S.undo.ch===ch?'<button class="pbtn" id="oapp-undo">Undo last save</button>':"";
 const bar=`<div class="oapp-row oapp-bar"><span class="mute" id="oapp-state">${dirty(st)?"Unsaved changes":c?"Saved as a proposal":"Saved"}</span><span class="oapp-sp"></span>${undo}<button class="pbtn" id="oapp-discard"${c?"":" disabled"}>Discard changes</button><button class="pbtn" id="oapp-preview"${c?"":" disabled"}>Preview</button><button class="pbtn pri" id="oapp-save"${dirty(st)?"":" disabled"}>${d.generator?"Save as proposal":"Save to the plan"}</button></div>`;
 const extra=d.extra.length?card("Also in this chapter's plan",`<p class="mute" style="margin:0 0 8px">Kept as they are. Edit them in <code>outline/plan.yaml</code>.</p>${d.extra.map(x=>`<div class="oapp-kv"><span class="pk">${esc(x.key)}</span> ${esc(x.value)}</div>`).join("")}`,12):"";
 const bank=bankMatches(d,st);
 const bankCard=card("From your scene bank",bank.length?bank.map(b=>`<div class="oapp-item"><div>${pill(b.kind)} ${esc(b.text)}</div><button class="pbtn" data-pp-note="${esc(b.id)}">Put into notes</button></div>`).join(""):'<p class="mute" style="margin:0">Unused entries from the Scene bank show here when they match the cast, threads or arc.</p>',12);
 return card("Chapter plan",pick+gen+bar)+`<div class="oapp-cols"><div>${card("Chapter "+ch,formHtml(d,st))}</div><div>${card("Checks",`<div id="oapp-warns">${warnsHtml(st.fresh?d.warnings:st.warn)}</div>`)}${bankCard}${extra}</div></div>`}
function renderSeeds(n,d){const S=state(),rows=d.rows;
 const F={all:["All",()=>true],off:["Not on the page",r=>r.where==="no"],open:["No payoff yet",r=>!r.linked],paid:["Paid",r=>r.paid]};
 if(!F[S.filter])S.filter="all";const shown=rows.filter(F[S.filter][1]);
 const where=r=>r.where==="found"?`<span class="pill oapp-pill ok clk" data-ch="${+r.found}">found in ch ${+r.found}</span>`:r.where==="probably"?`<span class="pill oapp-pill warn clk" data-ch="${+r.found}">probably ch ${+r.found}</span>`:pill(r.later&&r.ch>n?"not written yet":"not on the page",r.later&&r.ch>n?"":"bad");
 const pay=r=>r.linked?`<span class="mute">payoff: ${r.pay_ch?"ch "+r.pay_ch:""}${r.pay_ch&&r.thread?", ":""}${r.thread?"thread "+esc(r.thread_title||r.thread):""}</span>${r.paid?pill("paid","ok"):pill("planned","")}`:'<span class="mute">no payoff yet</span>';
 const body=rows.length?seg("data-pp-filter",Object.entries(F).map(([k,v])=>[k,v[0]+" "+rows.filter(v[1]).length]),S.filter)+(shown.length?shown.map(r=>`<div class="oapp-item"><div class="oapp-grow"><div>${esc(r.text)}</div><div class="oapp-row oapp-small"><span class="mute">planned in ch ${+r.ch}</span>${where(r)}${r.changed?pill("text changed","warn"):""}${pay(r)}</div></div><button class="pbtn" data-pp-link="${esc(r.key)}">${r.linked?"Change payoff":"Link payoff"}</button>${r.linked?`<button class="pbtn" data-pp-unlink="${esc(r.key)}">Remove link</button>`:""}</div>`).join(""):'<div class="empty">Nothing matches this filter.</div>')+(d.total>rows.length?`<p class="note">Showing ${rows.length} of ${d.total}.</p>`:""):'<div class="empty">No details to plant yet. Add them under "Details to plant" in a chapter plan, and each one is followed here until it pays off.</div>';
 return card("Seeds",`<p class="mute" style="margin:0 0 10px">Every detail a chapter plan says to plant, and whether it reached the page (up to chapter ${n}).</p>${body}`)}
function renderForm(n,d){const S=state();const head=`<div class="oapp-row">${seg("data-pp-side",[["plan","Plan"],["seeds","Seeds"]],S.side)}</div>`;
 const ok=d&&d.side===S.side&&d.gen===(S.gen||0);if(!ok)return`<div class="oapp">${head}<div class="empty">Loading…</div></div>`;
 const note=upd("Chapter plan",n,d.data);
 if(d.data.error)return`<div class="oapp">${head}${card("Chapter plan",`<div class="empty">${esc(d.data.error)}</div>`)}</div>`;
 return`<div class="oapp">${head}${note}${S.side==="seeds"?renderSeeds(n,d.data):renderPlanSide(n,d.data)}</div>`}
async function loadForm({book,n}){const S=state(),side=S.side,gen=S.gen||0;
 const data=await OA.call(side==="seeds"?"planplus.seeds":"planplus.form",side==="seeds"?{path:book,n}:{path:book,n,ch:S.ch});
 return{side,data,gen}}
const reload=()=>{OA.invalidate("Chapter plan")};

let CHECK=0;
function scheduleCheck(root,d,st){clearTimeout(CHECK);const path=OA.cur(),ch=d.ch;
 CHECK=setTimeout(async()=>{const values=changes(st),mine=JSON.stringify(values);
  const r=await OA.call("planplus.check",{path,ch,values});
  if(OA.cur()!==path||state().ch!==ch||JSON.stringify(changes(st))!==mine)return;
  st.warn=r.error?[{level:"warn",text:r.error}]:r.warnings;st.fresh=false;
  const el=document.getElementById("main").querySelector("#oapp-warns");if(el)el.innerHTML=warnsHtml(st.warn)},400)}
function marks(root,st){const c=Object.keys(changes(st)).length,set=(id,on)=>{const b=root.querySelector(id);if(b)b.disabled=!on};
 set("#oapp-save",dirty(st));set("#oapp-preview",c);set("#oapp-discard",c);
 const s=root.querySelector("#oapp-state");if(s)s.textContent=dirty(st)?"Unsaved changes":c?"Saved as a proposal":"Saved"}
async function doSave(d,st,btn){const path=OA.cur(),S=state(),values=changes(st),label=btn.textContent;btn.disabled=true;btn.textContent="Saving…";
 const r=await OA.call("planplus.save",{path,ch:d.ch,values,stamp:st.stamp});
 if(fail(r,"Not saved")){btn.disabled=false;btn.textContent=label;if(/changed since/.test(r.error))reload();return false}
 OA.forget();OA.undoToast(r.message||"Saved",{book:path,files:[{plan:true,version:r.version,stamp:r.stamp}],after:()=>{S.undo=null;delete S.forms[d.ch]}});
 if(r.proposal){st.proposed=JSON.stringify(values);render();return true}
 S.undo=r.version?{ch:d.ch,version:r.version,stamp:r.stamp}:null;delete S.forms[d.ch];OA.invalidate();if(typeof loadBook==="function")loadBook(path,true);return true}
function afterForm(root,n,d){const S=state();
 root.querySelectorAll("[data-pp-side]").forEach(b=>b.onclick=()=>{if(S.side===b.dataset.ppSide)return;S.side=b.dataset.ppSide;reload()});
 if(!d||d.side!==S.side||d.gen!==(S.gen||0)||d.data.error)return;
 if(S.side==="seeds"){afterSeeds(root,d.data);return}
 const f=d.data,st=S.forms[f.ch];if(!st)return;
 const changed=()=>{marks(root,st);scheduleCheck(root,f,st)};
 root.querySelectorAll("[data-pp-f]").forEach(el=>{const k=el.dataset.ppF;const on=()=>{if(st.cur[k]===el.value)return;st.cur[k]=el.value;changed()};el.oninput=on;el.onchange=on});
 const redraw=()=>{render();scheduleCheck(root,f,st)};
 const add=(k,v)=>{if(v&&!st.cur[k].includes(v)){st.cur[k]=[...st.cur[k],v];redraw()}};
 root.querySelectorAll("[data-pp-add]").forEach(s=>s.onchange=()=>add(s.dataset.ppAdd,s.value));
 root.querySelectorAll("[data-pp-rm]").forEach(b=>b.onclick=()=>{const k=b.dataset.ppRm;st.cur[k]=st.cur[k].filter(x=>x!==b.dataset.v);redraw()});
 const typed=OA.q(root,"#oapp-typecast");const typeAdd=()=>{const v=(typed.value||"").trim();if(!v)return;const low=v.toLowerCase();
  const hit=f.entities.find(e=>e.id===v)||f.entities.find(e=>e.name.toLowerCase()===low||e.aliases.some(a=>a.toLowerCase()===low));
  OA.forget("oapp-typecast");typed.value="";add("cast",hit?hit.id:v)};
 OA.q(root,"#oapp-typeadd").onclick=typeAdd;typed.onkeydown=e=>{if(e.key==="Enter")typeAdd()};
 OA.q(root,"#oapp-ch").onchange=e=>{S.ch=+e.target.value;reload()};
 OA.q(root,"#oapp-new").onclick=()=>{const i=OA.q(root,"#oapp-newch"),v=+i.value;
  if(!Number.isInteger(v)||v<1){OA.toast("Type a chapter number","warn");return}
  if(v<f.next&&!f.chapters.includes(v)){OA.toast("Chapter "+v+" may already be written. Pick one from "+f.next+" on.","warn");return}
  OA.forget("oapp-newch");S.ch=v;reload()};
 root.querySelectorAll("[data-pp-note]").forEach(b=>b.onclick=()=>{const x=f.bank.find(y=>y.id===b.dataset.ppNote);if(!x)return;
  st.cur.notes=(st.cur.notes.trim()?st.cur.notes.replace(/\s+$/,"")+"\n":"")+x.text;OA.forget(`oapp-c${f.ch}-notes`);redraw();OA.toast("Added to the notes field. Not saved yet.","ok")});
 OA.q(root,"#oapp-discard").onclick=async()=>{if(!await OA.confirm("Throw away the changes to chapter "+f.ch+"?",{ok:"Discard",cancel:"Keep editing",danger:true}))return;
  OA.forget();delete S.forms[f.ch];reload()};
 OA.q(root,"#oapp-save").onclick=e=>doSave(f,st,e.currentTarget);
 OA.q(root,"#oapp-preview").onclick=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent="Reading…";
  const r=await OA.call("planplus.preview",{path:OA.cur(),ch:f.ch,values:changes(st)});b.disabled=false;b.textContent="Preview";
  if(fail(r,"No preview"))return;
  const diff=r.diff.lines.length?`<p class="mute" style="margin:0 0 8px">${r.diff.added} line${r.diff.added===1?"":"s"} added, ${r.diff.removed} removed${r.diff.cut?" (long change cut)":""}.</p><pre class="oapp-diff">${r.diff.lines.map(l=>`<span class="${l.startsWith("+")&&!l.startsWith("+++")?"a":l.startsWith("-")&&!l.startsWith("---")?"d":""}">${esc(l)}</span>`).join("\n")}</pre>`:'<p class="mute">No change to the file.</p>';
  const m=OA.modal(`<p class="mute" style="margin-top:0">${r.will==="proposal"?"This book has a plan generator, so this will be saved as a proposal and plan.yaml stays as it is.":"This is the change to outline/plan.yaml."}</p>${warnsHtml(r.warnings)}<div style="margin-top:12px">${diff}</div><div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="oapp-msave">${r.will==="proposal"?"Save as proposal":"Save to the plan"}</button></div>`,{title:"Preview: chapter "+f.ch,wide:true});
  st.stamp=r.stamp;
  m.el.querySelector("#oapp-msave").onclick=async ev=>{if(await doSave(f,st,ev.currentTarget))m.close(true)}};
 const u=root.querySelector("#oapp-undo");if(u)u.onclick=async()=>{u.disabled=true;u.textContent="Undoing…";const path=OA.cur();
  const r=await OA.call("planplus.undo",{path,version:S.undo.version,stamp:S.undo.stamp});S.undo=null;
  if(!fail(r,"Not undone")){OA.undoToast("The plan is as it was before that save");delete S.forms[f.ch];OA.invalidate();if(typeof loadBook==="function")loadBook(path,true)}else render()}}
function afterSeeds(root,d){const S=state();
 root.querySelectorAll("[data-pp-filter]").forEach(b=>b.onclick=()=>{S.filter=b.dataset.ppFilter;render()});
 root.querySelectorAll("[data-pp-unlink]").forEach(b=>b.onclick=async()=>{b.disabled=true;const r=await OA.call("planplus.seed_unlink",{path:OA.cur(),key:b.dataset.ppUnlink});fail(r,"Not removed");reload()});
 root.querySelectorAll("[data-pp-link]").forEach(b=>b.onclick=()=>{const r=d.rows.find(x=>x.key===b.dataset.ppLink);if(!r)return;
  const m=OA.modal(`<p class="mute">${esc(r.text)}</p><label class="oapp-lab">Payoff chapter<input type="number" min="${+r.ch}" id="oapp-pay" value="${r.pay_ch||""}"></label><label class="oapp-lab">Or a thread<select id="oapp-paythread">${opt("","(none)",r.thread)}${d.threads.map(t=>opt(t.id,t.title,r.thread)).join("")}</select></label><div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="oapp-paysave">Save</button></div>`,{title:"Where does it pay off?"});
  m.el.querySelector("#oapp-paysave").onclick=async ev=>{ev.currentTarget.disabled=true;const btn=ev.currentTarget;
   const res=await OA.call("planplus.seed_link",{path:OA.cur(),key:r.key,pay_ch:m.el.querySelector("#oapp-pay").value,thread:m.el.querySelector("#oapp-paythread").value});
   if(fail(res,"Not saved")){btn.disabled=false;return}m.close(true);reload()}})}

/* ================= Payoffs ================= */
let PSEG="cal";
async function loadPayoffs({book,n}){const [cal,sub,end]=await Promise.all(["calendar","subplots","ending"].map(x=>OA.call("planplus."+x,{path:book,n})));
 const bad=[cal,sub,end].find(x=>x.error);return bad?bad:{n:cal.n,cal,sub,end}}
function findings(c){const out=[];
 c.crowds.forEach(x=>out.push(`${x.count} payoffs crowd into chapters ${x.from}-${x.to}.`));
 c.gaps.forEach(x=>out.push(`No payoff planned for chapters ${x.from}-${x.to}.`));
 if(c.gap_total>c.gaps.length)out.push(`And ${c.gap_total-c.gaps.length} more quiet stretches.`);
 if(c.overdue_total)out.push(`${plural(c.overdue_total,"thread")} past the due chapter.`);
 return out.length?`<ul class="oapp-list">${out.map(t=>`<li>${esc(t)}</li>`).join("")}</ul>`:'<p class="mute" style="margin:0">No crowded or empty stretches.</p>'}
function calHtml(c){const span=Math.max(1,c.end-c.start),pct=x=>((x-c.start)/span*100).toFixed(3);
 const gapBox=`<label class="oapp-row oapp-small">Call it empty after <input type="number" min="2" max="500" id="oapp-gap" value="${c.gap}" style="width:80px"> chapters</label>`;
 const axisNeeded=c.bars.length||c.arcs.length;
 let axis;
 if(!axisNeeded)axis='<div class="empty">No open thread has a due chapter yet. Give threads a payoff window (due) in the fact files and each one shows here as a bar.</div>';
 else{const step=[1,2,5,10,20,25,50,100,200,500,1000].find(s=>span/s<=14)||2000,ticks=[];for(let t=Math.ceil((c.start+1)/step)*step;t<=c.end;t+=step)ticks.push(`<span style="left:${pct(t)}%${parseFloat(pct(t))>97?";transform:translateX(-100%)":""}">${t}</span>`);
  const bars=c.bars.map((b,i)=>{const a=Math.max(b.lo,c.start);return`<button class="oapp-pbar" data-pp-bar="${i}" style="left:${pct(a)}%;width:${Math.max(.4,(b.hi-a)/span*100).toFixed(3)}%;top:${b.lane*26}px" data-oatip="${esc(`<b>${esc(b.title)}</b><span class="sep">|</span>due ch ${b.lo}-${b.hi}`)}">${esc(b.title)}</button>`}).join("");
  const arcs=c.arcs.map(a=>`<span class="oapp-arc" style="left:${pct(Math.max(a.from,c.start))}%;width:${((a.to-Math.max(a.from,c.start))/span*100).toFixed(3)}%">${esc(a.title)}</span>`).join("");
  axis=`<div class="oapp-scroll"><div class="oapp-axis" style="width:max(100%,${Math.min(span*7,12000)}px)">
   ${c.bars.length?`<div class="oapp-small mute">Payoffs due per 10 chapters</div>${OA.chart.line([{name:"Due",ys:c.density.ys}],{xs:c.density.xs.map(x=>"Ch "+x),min:0,height:110,fmt:v=>String(Math.round(v*10)/10)})}`:""}
   <div class="oapp-ticks">${ticks.join("")}</div>${arcs?`<div class="oapp-arcs">${arcs}</div>`:""}<div class="oapp-lanes" style="height:${c.lanes*26}px">${bars}</div></div></div>${c.total>c.bars.length?`<p class="note">Showing the ${c.bars.length} soonest of ${c.total}.</p>`:""}`}
 const list=(rows,total,hint)=>rows.map(r=>`<div class="oapp-item"><span class="oapp-grow">${esc(r.title)} <span class="mute">opened ch ${+r.planted}${r.hi?", was due by ch "+r.hi:""}</span></span></div>`).join("")+(total>rows.length?`<p class="note">Showing ${rows.length} of ${total}.</p>`:"")+`<p class="mute oapp-small">${hint}</p>`;
 return card("Payoff calendar",gapBox+axis)+card("What stands out",findings(c)+'<p class="mute oapp-small">Counts due chapters, planned payoffs in chapter plans and "Pay" choices under Ending.</p>')+
  (c.overdue_total?card("Past due",list(c.overdue,c.overdue_total,"Pay these off soon, or set a new window in the fact files."),6):"")+
  (c.nodue_total?card("No due chapter",list(c.nodue,c.nodue_total,"Add due: [from, to] to the thread in its fact file and it gets a bar."),c.overdue_total?6:12):"")}
const MARK={open:"Opened",touch:"Touched",paid:"Paid",drop:"Closed without paying",plan:"Planned"};
const mk=(k,count)=>`<i class="oapp-m ${k}" aria-label="${MARK[k]}"></i>${count>1?`<small>${count}</small>`:""}`;
function subHtml(d){if(!d.rows.length)return card("Subplots",'<div class="empty">No threads yet. Threads opened in the fact files appear here, one row each, with every chapter that touched them.</div>');
 const head=d.cols.map(c=>`<th>${c.from}${c.to>c.from?"<br>"+c.to:""}</th>`).join("")+d.planned.map(c=>`<th class="oapp-pl">${c}</th>`).join(""),width=d.cols.length+d.planned.length;
 const rows=d.rows.map(r=>{const at={};r.cells.forEach(([i,m])=>at[i]=m);let tds="";
  for(let i=0;i<width;i++){const m=at[i];const col=d.cols[i],lab=col?(col.from===col.to?"Ch "+col.from:"Ch "+col.from+"-"+col.to):"Ch "+d.planned[i-d.cols.length]+" (planned)";
   tds+=m?`<td data-oatip="${esc(`<b>${esc(lab)}</b><span class="sep">|</span>${Object.entries(m).map(([k,v])=>MARK[k]+(v>1?" x"+v:"")).join(", ")}`)}">${Object.entries(m).map(([k,v])=>mk(k,v)).join("")}</td>`:`<td${col?"":' class="oapp-pl"'}></td>`}
  return`<tr><th class="oapp-name">${esc(r.title)}${r.closed?` <span class="mute">${r.outcome==="paid"?"paid":esc(r.outcome)} ch ${r.closed}</span>`:""}${r.quiet?` ${pill("quiet since ch "+r.quiet,"warn")}`:""}</th>${tds}</tr>`}).join("");
 const legend=`<div class="oapp-row oapp-small">${Object.entries(MARK).map(([k,l])=>`<span>${mk(k,1)} ${l}</span>`).join("")}</div>`;
 return card("Subplots",legend+`<div class="oapp-scroll oapp-gridwrap"><table class="oapp-grid"><tr><th class="oapp-name">Thread</th>${head}</tr>${rows}</table></div>`+
  `<p class="note">${d.size>1?"Each column is "+d.size+" chapters. ":""}${d.total>d.rows.length?`Showing ${d.rows.length} of ${d.total} threads (open ones first). `:""}${d.planned_total>d.planned.length?`Showing ${d.planned.length} of ${d.planned_total} planned chapters.`:""}</p>`)}
const ECH={"":"Undecided",pay:"Pay",open:"Leave open",drop:"Drop"};
function endHtml(d){const t=d.totals;
 const top=`<div class="oapp-row">${pill(t.undecided+" undecided",t.undecided?"warn":"ok")}${pill(t.pay+" to pay")}${pill(t.open+" to leave open")}${pill(t.drop+" to drop")}${t.done?pill(t.done+" done","ok"):""}</div>`;
 if(!d.items.length)return card("Ending checklist",'<div class="empty">Nothing to settle yet. Open threads, secrets the reader does not fully know, oaths and arc promises appear here.</div>');
 const rows=d.items.map((x,i)=>`<div class="oapp-item oapp-end${x.done!=null?" done":""}"><div class="oapp-grow"><div>${esc(x.title)}</div><div class="oapp-row oapp-small">${pill(x.type)}<span class="mute">since ch ${+x.since}${x.reader?", reader: "+esc(x.reader):""}${x.who?", "+esc(x.who):""}${x.arc?", "+esc(x.arc):""}</span>${x.done!=null?pill("done in ch "+x.done,"ok"):""}${x.past?pill("planned chapter is past","bad"):""}</div></div>
  <select data-pp-e="choice" data-i="${i}" data-oakey="c:${esc(x.key)}" aria-label="Choice">${Object.entries(ECH).map(([v,l])=>opt(v,l,x.choice)).join("")}</select>
  <input type="number" min="${d.n+1}" data-pp-e="ch" data-i="${i}" data-oakey="n:${esc(x.key)}" value="${x.ch||""}" placeholder="Chapter" aria-label="Planned chapter" style="width:100px">
  <input data-pp-e="note" data-i="${i}" data-oakey="t:${esc(x.key)}" value="${esc(x.note)}" placeholder="Note" maxlength="500" class="oapp-endnote" aria-label="Note"></div>`).join("");
 return card("Ending checklist",top+rows+(d.total>d.items.length?`<p class="note">Showing ${d.items.length} of ${d.total}.</p>`:""))}
function renderPayoffs(n,d){return`<div class="oapp"><div class="oapp-row">${seg("data-pp-seg",[["cal","Calendar"],["sub","Subplots"],["end","Ending"]],PSEG)}</div>${upd("Payoffs",n,d)}${PSEG==="sub"?subHtml(d.sub):PSEG==="end"?endHtml(d.end):calHtml(d.cal)}</div>`}
function barModal(b){const list=a=>a.length?a.map(c=>`<button class="pbtn" data-pp-go="${+c}">Ch ${+c}</button>`).join(" "):'<span class="mute">none</span>';
 const m=OA.modal(`<p class="mute">${esc(b.kind)}${b.about.length?", about "+esc(b.about.join(", ")):""}. Due ch ${+b.lo} to ${+b.hi}.</p><div class="oapp-lab">Opened<div>${list([b.planted])}</div></div><div class="oapp-lab">Came up again<div>${list(b.touches)}</div></div><div class="oapp-lab">Planned in<div>${b.planned.length?b.planned.map(c=>"ch "+c).join(", "):'<span class="mute">no chapter plan yet</span>'}</div></div>`,{title:b.title});
 m.el.addEventListener("click",e=>{const g=e.target.closest("[data-pp-go]");if(g){m.close(null);openChapter(+g.dataset.ppGo)}})}
function afterPayoffs(root,n,d){if(!d||!d.cal)return;
 root.querySelectorAll("[data-pp-seg]").forEach(b=>b.onclick=()=>{PSEG=b.dataset.ppSeg;render()});
 root.querySelectorAll("[data-pp-bar]").forEach(b=>b.onclick=()=>barModal(d.cal.bars[+b.dataset.ppBar]));
 const gap=root.querySelector("#oapp-gap");if(gap)gap.onchange=async()=>{const r=await OA.call("planplus.gap_set",{path:OA.cur(),gap:gap.value});OA.forget("oapp-gap");fail(r,"Not saved");OA.invalidate("Payoffs")};
 root.querySelectorAll("[data-pp-e]").forEach(el=>el.onchange=async()=>{const x=d.end.items[+el.dataset.i],row=el.closest(".oapp-end"),get=k=>row.querySelector(`[data-pp-e="${k}"]`).value;
  const r=await OA.call("planplus.ending_set",{path:OA.cur(),key:x.key,choice:get("choice"),ch:get("ch"),note:get("note"),n:d.end.n});
  if(fail(r,"Not saved"))return;OA.forget();OA.invalidate("Payoffs")})}

/* ================= Scene bank ================= */
const BANK={};  /* per book: {f: the add / edit form, q, kind, person, use} */
const blank=()=>({id:"",text:"",kind:"scene",tags:"",people:[],arc:""});
const bst=()=>BANK[OA.cur()]||(BANK[OA.cur()]={f:blank(),q:"",kind:"",person:"",use:"all"});
const bankUnsaved=OA.unsaved;
OA.unsaved=()=>bankUnsaved()||Object.values(BANK).some(b=>!b.f.id&&b.f.text.trim()!=="");
const KIND={scene:"Scene",joke:"Joke",line:"Line",image:"Image"};
function hit(x,B,names){const q=B.q.trim().toLowerCase();
 return(!B.kind||x.kind===B.kind)&&(!B.person||x.people.includes(B.person))&&(B.use==="all"||(B.use==="used")===(x.used!=null||x.later))&&
  (!q||(x.text+" "+x.tags.join(" ")+" "+x.people.map(p=>names[p]||p).join(" ")).toLowerCase().includes(q))}
function renderBank(n,d){const B=bst(),f=B.f,names=d.names,arcs={};d.arcs.forEach(a=>arcs[a.id]=a.title);
 const form=`<label class="oapp-lab">Text<textarea id="oapp-btext" rows="3" maxlength="4000" placeholder="A scene, a joke, a line or an image you don't want to lose">${esc(f.text)}</textarea></label>
 <div class="oapp-two"><label class="oapp-lab">Kind<select id="oapp-bkind">${d.kinds.map(k=>opt(k,KIND[k],f.kind)).join("")}</select></label><label class="oapp-lab">Arc<select id="oapp-barc">${opt("","(any)",f.arc)}${d.arcs.map(a=>opt(a.id,a.title,f.arc)).join("")}</select></label></div>
 <label class="oapp-lab">Tags <span class="mute">commas between them; a thread's name links it to that thread</span><input id="oapp-btags" value="${esc(f.tags)}"></label>
 <div class="oapp-lab">People<div class="oapp-chips">${f.people.map(p=>`<span class="chip">${esc(names[p]||p)}<button class="oapp-x" data-pp-brm="${esc(p)}" aria-label="Remove ${esc(names[p]||p)}">${lu("x")}</button></span>`).join("")||'<span class="mute">None</span>'}</div><select id="oapp-bperson"><option value="">Add a person…</option>${d.people.filter(p=>!f.people.includes(p.id)).map(p=>opt(p.id,p.name,"")).join("")}</select></div>
 <div class="oapp-row oapp-bar"><span class="oapp-sp"></span>${f.id||f.text?'<button class="pbtn" id="oapp-bclear">Clear</button>':""}<button class="pbtn pri" id="oapp-bsave">${f.id?"Save changes":"Add to the bank"}</button></div>`;
 const used=x=>x.used!=null?pill("used in ch "+x.used,"ok"):x.later?pill("used in a later chapter","ok"):"";
 const rows=d.items.map(x=>`<div class="oapp-item" data-pp-item="${esc(x.id)}"${hit(x,B,names)?"":" hidden"}><div class="oapp-grow"><div class="oapp-pre">${esc(x.text)}</div><div class="oapp-row oapp-small">${pill(KIND[x.kind])}${x.people.map(p=>`<span class="chip">${esc(names[p]||p)}</span>`).join("")}${x.tags.map(t=>`<span class="chip">#${esc(t)}</span>`).join("")}${x.arc?`<span class="mute">${esc(arcs[x.arc]||x.arc)}</span>`:""}${used(x)}</div></div>
  <div class="oapp-row"><input type="number" min="1" data-oakey="u:${esc(x.id)}" data-pp-useat="${esc(x.id)}" value="${x.used!=null?x.used:""}" placeholder="Chapter" aria-label="Used in chapter" style="width:100px"><button class="pbtn" data-pp-used="${esc(x.id)}">Mark used</button><button class="pbtn" data-pp-bedit="${esc(x.id)}">Edit</button><button class="pbtn" data-pp-bdel="${esc(x.id)}">Delete</button></div></div>`).join("");
 const filters=`<div class="oapp-row"><input id="oapp-bq" type="search" placeholder="Search" value="${esc(B.q)}" aria-label="Search the scene bank">${seg("data-pp-bk",[["","All"],...d.kinds.map(k=>[k,KIND[k]])],B.kind)}${seg("data-pp-bu",[["all","All"],["unused","Unused"],["used","Used"]],B.use)}<select id="oapp-bwho" aria-label="Person">${opt("","Anyone",B.person)}${d.people.map(p=>opt(p.id,p.name,B.person)).join("")}</select></div>`;
 return`<div class="oapp">${upd("Scene bank",n,d)}${card(f.id?"Edit entry":"New entry",form)}${card("Scene bank",d.items.length?filters+rows+`<div class="empty" id="oapp-bnone"${d.items.some(x=>hit(x,B,names))?" hidden":""}>Nothing matches.</div>`:'<div class="empty">Empty so far. Write down loose scenes, jokes, lines and images above, and pull them into a chapter plan when the moment comes.</div>')}</div>`}
function afterBank(root,n,d){if(!d||!d.items)return;const B=bst(),f=B.f,path=OA.cur();
 const bind=(id,k)=>{const el=OA.q(root,id);el.oninput=el.onchange=()=>{f[k]=el.value}};
 bind("#oapp-btext","text");bind("#oapp-bkind","kind");bind("#oapp-barc","arc");bind("#oapp-btags","tags");
 OA.q(root,"#oapp-bperson").onchange=e=>{if(e.target.value){f.people=[...f.people,e.target.value];render()}};
 root.querySelectorAll("[data-pp-brm]").forEach(b=>b.onclick=()=>{f.people=f.people.filter(x=>x!==b.dataset.ppBrm);render()});
 const again=()=>OA.invalidate("Scene bank");
 OA.q(root,"#oapp-bclear").onclick=()=>{B.f=blank();OA.forget();render()};
 OA.q(root,"#oapp-bsave").onclick=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent="Saving…";
  const r=await OA.call("planplus.bank_save",{path,item:f});if(fail(r,"Not saved")){render();return}B.f=blank();OA.forget();OA.toast("Saved","ok");again()};
 const filter=()=>{let any=false;root.querySelectorAll("[data-pp-item]").forEach(el=>{const x=d.items.find(y=>y.id===el.dataset.ppItem);el.hidden=!hit(x,B,d.names);if(!el.hidden)any=true});const none=root.querySelector("#oapp-bnone");if(none)none.hidden=any};
 const q=OA.q(root,"#oapp-bq");q.oninput=()=>{B.q=q.value;filter()};
 OA.q(root,"#oapp-bwho").onchange=e=>{B.person=e.target.value;filter()};
 root.querySelectorAll("[data-pp-bk]").forEach(b=>b.onclick=()=>{B.kind=b.dataset.ppBk;render()});
 root.querySelectorAll("[data-pp-bu]").forEach(b=>b.onclick=()=>{B.use=b.dataset.ppBu;render()});
 root.querySelectorAll("[data-pp-used]").forEach(b=>b.onclick=async()=>{const i=[...root.querySelectorAll("[data-pp-useat]")].find(x=>x.dataset.ppUseat===b.dataset.ppUsed);
  if(!i.value&&(d.items.find(y=>y.id===b.dataset.ppUsed)||{}).used==null){OA.toast("Type the chapter it was used in first","error");i.focus();return}
  const r=await OA.call("planplus.bank_used",{path,id:b.dataset.ppUsed,ch:i.value});if(!fail(r,"Not saved")){OA.forget();again()}});
 root.querySelectorAll("[data-pp-bedit]").forEach(b=>b.onclick=()=>{const x=d.items.find(y=>y.id===b.dataset.ppBedit);B.f={id:x.id,text:x.text,kind:x.kind,tags:x.tags.join(", "),people:x.people.slice(),arc:x.arc};OA.forget();render();const t=document.getElementById("main").querySelector("#oapp-btext");if(t){t.scrollIntoView({block:"center"});t.focus()}});
 root.querySelectorAll("[data-pp-bdel]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Delete this entry from the scene bank? This can't be undone.",{ok:"Delete",danger:true}))return;
  const r=await OA.call("planplus.bank_delete",{path,id:b.dataset.ppBdel});if(!fail(r,"Not deleted"))again()})}

OA.view({name:"Chapter plan",group:G,order:5,load:loadForm,render:renderForm,after:afterForm});
OA.view({name:"Payoffs",group:G,order:42,load:loadPayoffs,render:renderPayoffs,after:afterPayoffs});
OA.view({name:"Scene bank",group:G,order:55,load:({book,n})=>OA.call("planplus.bank",{path:book,n}),render:renderBank,after:afterBank});
})();
