/* Continuity and safe revision (features/canon.py): Who knows, Changes, the passage behind a fact, problems that act,
   chapters to rework and the retcon log. Everything that shows the story is asked for "as of" the slider's chapter. */
(function(){
"use strict";
const ST={};  /* per book: choices kept for the session */
const st=()=>{const k=OA.cur()||"";return ST[k]||(ST[k]={who:"all",person:"",allChars:false,allRows:false,a:null,b:null,pstate:"open",allProblems:false,rev:"work",form:{id:"",chapters:""}})};
OA.onMoved((book,one)=>{const S=ST[book];if(!S)return;for(const k of["a","b"])if(S[k]!=null)S[k]=one(S[k]);S.form.chapters=String(S.form.chapters||"").replace(/\d+/g,x=>one(+x))});
const CAP_CHARS=24,CAP_ROWS=100,CAP_GROUPS=150,CAP_PROBLEMS=200;
const STATUS=[["todo","To do"],["working","Working"],["done","Done"],["checked","Checked"]];
const card=(title,body,extra)=>`<section class="card"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`;
const seg=(attr,opts,on)=>`<span class="seg2" role="group">${opts.map(([v,l])=>`<button class="${v===on?"on":""}" aria-pressed="${v===on}" ${attr}="${esc(v)}">${esc(l)}</button>`).join("")}</span>`;
const opt=(v,l,on)=>`<option value="${esc(v)}"${v===on?" selected":""}>${esc(l)}</option>`;
const chLink=c=>`<span class="clk chn" data-ch="${+c}">ch ${+c}</span>`;
const btn=(attrs,label,cls)=>`<button class="pbtn${cls?" "+cls:""}" ${attrs}>${esc(label)}</button>`;
const fail=r=>{if(r&&r.error){OA.toast(r.error,"error");return true}return false};
/* data fetched for another slider position (d.at is the one it was asked for): ask again, once */
const WANT={};
function stale(name,n,d){const k=name+"\u0001"+OA.cur();if(d.at===n){delete WANT[k];return""}
 if(WANT[k]!==n){if(OA.loading())setTimeout(()=>{if(OA.tab()===name)render()},300);else{WANT[k]=n;setTimeout(()=>OA.invalidate(name),0)}}
 return`<p class="note">Updating for chapter ${n}…</p>`}
const asked=async(n,p)=>Object.assign(await p,{at:n});
async function send(el,busy,action,args,view){const label=el&&el.textContent;if(el){el.disabled=true;if(busy)el.textContent=busy}
 const r=await OA.call(action,Object.assign({book:OA.cur()},args));
 if(el){el.disabled=false;if(busy)el.textContent=label}
 if(fail(r))return null;if(view)OA.invalidate(view);return r}
async function copy(text){try{await navigator.clipboard.writeText(text);return true}catch(e){}
 const t=document.createElement("textarea");t.value=text;t.style.cssText="position:fixed;left:-9999px;top:0";document.body.appendChild(t);t.select();let ok=false;try{ok=document.execCommand("copy")}catch(e){}t.remove();return ok}

/* ---------- the passage behind a fact ---------- */
async function openSource(ch,text,ids){const book=OA.cur(),r=await OA.call("canon.source",{book,ch:+ch,text:String(text||""),ids:ids||[]});
 if(fail(r)||OA.cur()!==book)return;
 if(!r.written){OA.toast(r.why||"That chapter has no text","warn");return}
 const ok=await OA.readerAt(book,r.ch,r.s==null?{}:{s:r.s});if(ok===false)return;
 if(r.kind==="exact")OA.toast("Found in the text","ok");
 else if(r.kind==="best")OA.toast("Best match. Check that it is the right passage","ok");
 else OA.toast(`Not found in the text. Opened chapter ${r.ch} at the top. The note: ${String(text||"").slice(0,160)}`,"warn")}
const srcButton=(li,ch,text,ids)=>{if(li.querySelector(".cn-src"))return;const b=document.createElement("button");b.className="pbtn cn-src";b.textContent="source";b.title="Open the passage behind this";
 b.dataset.cnSrc=ch;b.dataset.text=text;b.dataset.ids=ids.filter(Boolean).join(",");li.appendChild(b)};
/* a fact, history or relationship row of an entity card, added when its list is opened */
function decorate(det){const c=det.closest(".card[data-id]");if(!c||det.dataset.cn||!det.querySelector("li"))return;det.dataset.cn="1";
 for(const li of det.querySelectorAll("li")){const m=[...li.querySelectorAll("span.mute")].find(s=>/^ch \d+$/.test(s.textContent.trim()));if(!m)continue;
  const ch=m.textContent.trim().slice(3),text=li.textContent.replace(m.textContent,"").trim(),name=text.split(":")[0];
  const other=Object.values(E).find(e=>e.name===name);srcButton(li,ch,text,[c.dataset.id,other&&other.id])}}
function decorateAll(){
 if(!D)return;
 if(tab==="Threads"){const by=new Map(D.threads.map(t=>[t.id,t]));
  for(const c of main.querySelectorAll(".tcard[data-id]")){const t=by.get(c.dataset.id);if(!t)continue;
   for(const li of c.querySelectorAll("ul.tl li")){const b=li.querySelector("b");if(!b)continue;const ch=b.textContent.replace(/\D/g,""),text=li.textContent.slice(b.textContent.length).trim();
    srcButton(li,ch,(text==="planted"?"":text)+" "+t.title,t.about)}}}
 else if(tab==="Secrets"){const by=new Map(D.secrets.map(s=>[s.id,s])),n=OA.n();
  for(const c of main.querySelectorAll(".scard[data-id]")){const s=by.get(c.dataset.id);if(!s)continue;const head=c.querySelector(".eid");if(head)srcButton(head,s.created,s.text,s.about);
   const who=Object.entries(s.known_by).filter(([w,at])=>at<=n);
   c.querySelectorAll(".pres .chip").forEach((chip,i)=>{if(who[i])srcButton(chip,who[i][1],s.text,[who[i][0]])})}}
 else if(tab==="Timeline"){const rows=main.querySelectorAll(".sheet table tr");if(rows.length){const n=OA.n(),ev=D.timeline.filter(x=>x.ch<=n&&match(x.event,x.where,x.who.join(" ")));
   rows.forEach((tr,i)=>{const x=ev[i-1];if(x&&tr.cells[3])srcButton(tr.cells[3],x.ch,x.event,[...x.who,x.where])})}
  /* a timeline card opens its chapter at the passage: listen between the timeline's own box and <main> */
  const w=main.querySelector("[data-mode]");
  if(w&&!w.dataset.cn){w.dataset.cn="1";w.addEventListener("click",ev=>{const c=ev.target.closest(".clk[data-ch][data-k],.clk[data-ch][data-u]");if(!c||ev.target.closest("[data-go]"))return;
    const ch=+c.dataset.ch,x=D.timeline.find(x=>x.ch===ch&&c.textContent.includes(x.event));if(!x)return;
    ev.stopPropagation();openSource(ch,x.event,[...x.who,x.where].filter(Boolean))})}}
 else if(tab==="Characters"||tab==="Places & things"){for(const d of main.querySelectorAll(".card[data-id] details[open]"))decorate(d)}}
main.addEventListener("toggle",ev=>{if(ev.target.open&&(tab==="Characters"||tab==="Places & things"))decorate(ev.target)},true);
const _after=after;
after=function(){_after();try{decorateAll()}catch(e){console.error("Overarch: source buttons",e)}};
document.addEventListener("click",ev=>{const b=ev.target.closest&&ev.target.closest("[data-cn-src]");if(!b)return;
 ev.preventDefault();ev.stopPropagation();openSource(b.dataset.cnSrc,b.dataset.text,(b.dataset.ids||"").split(",").filter(Boolean))},true);

/* ---------- Who knows ---------- */
const MARK={knows:"knows",suspects:"suspects",hidden:"does not know"};
const mark=s=>`<span class="cn-mark ${s==="hidden"?"no":s}"></span>`;
const cell=(sid,who,state,label)=>`<td><button class="cn-cell" data-cn-s="${esc(sid)}" data-cn-w="${esc(who)}" title="${esc(label)}" aria-label="${esc(label)}">${mark(state)}</button></td>`;
function whoRows(d){const S=st();let rows=d.secrets;if(S.who==="open")rows=rows.filter(s=>s.public==null);
 if(S.person)rows=rows.filter(s=>s.cells[S.person]||s.public!=null);return rows}
function whoRender(n,d){const up=stale("Who knows",n,d),S=st();
 if(!d.secrets.length)return up+'<div class="empty">No secrets yet. They appear here once a chapter\'s facts record one.</div>';
 if(S.person&&!d.chars.some(c=>c.id===S.person))S.person="";
 let chars=S.person?d.chars.filter(c=>c.id===S.person):d.chars;const more=chars.length-CAP_CHARS;if(!S.allChars)chars=chars.slice(0,CAP_CHARS);
 const all=whoRows(d),rows=S.allRows?all:all.slice(0,CAP_ROWS);
 const bar=`<div class="cn-row">${seg("data-cn-who",[["all","All secrets"],["open","Only still hidden"]],S.who)}<select id="cn-person" aria-label="Character">${opt("","Everyone",S.person)}${d.chars.map(c=>opt(c.id,c.name,S.person)).join("")}</select>
  <span class="cn-sp"></span><span class="mute">${mark("knows")} knows &nbsp; ${mark("suspects")} suspects &nbsp; ${mark("hidden")} does not know</span></div>`;
 const head=`<tr><th>Secret</th><th>Reader</th>${chars.map(c=>`<th title="${esc(c.name)}">${esc(c.name)}<div class="mute">${c.count}</div></th>`).join("")}</tr>`;
 const body=rows.map(s=>`<tr><th scope="row">${esc(s.text)}<div class="mute">${chLink(s.created)}${s.public!=null?` · out in the open since ch ${s.public}`:""}</div></th>${cell(s.id,"reader",s.reader.state,"The reader "+MARK[s.reader.state])}${chars.map(c=>{const k=s.cells[c.id]||s.public!=null;return cell(s.id,c.id,k?"knows":"hidden",c.name+" "+(k?"knows":"does not know"))}).join("")}</tr>`).join("");
 const table=rows.length?`<div class="sheet cn-wrap"><table class="cn-grid"><thead>${head}</thead><tbody>${body}</tbody></table></div>`:'<div class="empty">No secret fits this filter.</div>';
 return`${up}<div class="cn">${bar}${table}<div class="cn-row">${more>0&&!S.person?btn('data-cn-allchars=""',S.allChars?"Show fewer people":`Show all ${d.chars.length} people`):""}${all.length>CAP_ROWS?btn('data-cn-allrows=""',S.allRows?"Show fewer secrets":`Show all ${all.length} secrets`):""}</div></div>`}
function whoPop(d,sid,wid){const s=d.secrets.find(x=>x.id===sid);if(!s)return;
 const c=d.chars.find(x=>x.id===wid),name=wid==="reader"?"The reader":c?c.name:wid;
 let body,ch=null,note="";
 if(wid==="reader"){const r=s.reader;ch=r.ch;note=r.note;
  body=r.steps.length||r.state!=="hidden"?`<p><b>${esc(name)} ${esc(MARK[r.state])}</b>${r.ch?` since ch ${r.ch}`:""}.</p><ul class="cn-list">${r.steps.map(x=>`<li>ch ${x.ch}: ${esc(MARK[x.state])}${x.note?". "+esc(x.note):""}</li>`).join("")}</ul>`:`<p><b>The reader does not know</b> as of chapter ${d.n}.</p>`}
 else{const k=s.cells[wid];
  if(k){ch=k.ch;note=k.note;body=`<p><b>${esc(name)} knows</b> since ch ${k.ch}.</p><p class="mute">${esc(name)} ${esc(k.how)}.${k.note?" "+esc(k.note):""}</p>`}
  else if(s.public!=null){ch=s.public;body=`<p><b>${esc(name)} knows</b>: it is out in the open since ch ${s.public}.</p>`}
  else body=`<p><b>${esc(name)} does not know</b> as of chapter ${d.n}.</p>`}
 const m=OA.modal(`<p class="mute">${esc(s.text)}</p>${body}${ch?`<div class="oabtns">${btn('data-cn-pop=""',"Open in chapter "+ch,"pri")}</div>`:""}`,{title:"Who knows"});
 const go=m.el.querySelector("[data-cn-pop]");if(go)go.onclick=()=>{m.close(null);openSource(ch,(note||"")+" "+s.text,wid==="reader"?s.about:[wid,...s.about])}}
OA.view({name:"Who knows",group:"Story",order:120,load:({book,n})=>asked(n,OA.call("canon.who",{book,n})),render:whoRender,
 after(root,n,d){const S=st(),box=root.querySelector(".cn");if(!box)return;box.onclick=ev=>{const c=ev.target.closest("[data-cn-s]");if(c){whoPop(d,c.dataset.cnS,c.dataset.cnW);return}
   const f=ev.target.closest("[data-cn-who]");if(f){S.who=f.dataset.cnWho;render();return}
   if(ev.target.closest("[data-cn-allchars]")){S.allChars=!S.allChars;render();return}
   if(ev.target.closest("[data-cn-allrows]")){S.allRows=!S.allRows;render()}};
  const p=root.querySelector("#cn-person");if(p)p.onchange=()=>{S.person=p.value;render()}}});

/* ---------- Changes ---------- */
const lines=g=>`<ul class="cn-list">${g.map(x=>`<li>${esc(x.text)} ${x.ch?chLink(x.ch):""}</li>`).join("")}</ul>`;
function changesRender(n,d){const up=stale("Changes",n,d);
 if(!d.n)return up+'<div class="empty">Move the chapter slider past chapter 0 to see what changes between two chapters.</div>';
 const bar=`<div class="cn-row"><label class="cn-row">From chapter <input type="number" class="cn-num" id="cn-a" min="0" max="${d.n}" value="${d.a}"></label><label class="cn-row">to chapter <input type="number" class="cn-num" id="cn-b" min="0" max="${d.n}" value="${d.b}"></label>
  <span class="mute">${d.days==null?"":d.days===1?"1 day passes":`${d.days} days pass`}</span><span class="cn-sp"></span>${btn('data-cn-copy=""',"Copy as text")}</div>`;
 const threads=d.threads.length?card("Threads",lines(d.threads.map(t=>({ch:t.ch,text:`${t.title}: ${t.kind}`})))):"";
 const secrets=d.secrets.length?card("Secrets",d.secrets.map(s=>`<div class="cn-item"><b>${esc(s.text)}</b>${lines(s.lines)}</div>`).join("")):"";
 const kinds={character:"Characters",place:"Places"};
 const groups=d.groups.slice(0,CAP_GROUPS),by={};for(const g of groups)(by[kinds[g.type]||"Things"]=by[kinds[g.type]||"Things"]||[]).push(g);
 const ents=Object.entries(by).map(([k,gs])=>card(k,gs.map(g=>`<div class="cn-item"><b>${esc(g.name)}</b>${lines(g.lines)}</div>`).join(""))).join("")
  +(d.groups.length>CAP_GROUPS?`<p class="note">Showing the first ${CAP_GROUPS} of ${d.groups.length}. "Copy as text" holds them all.</p>`:"");
 const empty=!ents&&!threads&&!secrets?`<div class="empty">Nothing changed between chapter ${d.a} and chapter ${d.b}.</div>`:"";
 return`${up}<div class="cn">${bar}${empty}${ents}${threads}${secrets}</div>`}
OA.view({name:"Changes",group:"Story",order:130,load:({book,n})=>{const S=st();return asked(n,OA.call("canon.changes",{book,a:S.a,b:S.b,n}))},render:changesRender,
 after(root,n,d){const S=st(),box=root.querySelector(".cn");if(!box)return;
  for(const[id,key]of[["#cn-a","a"],["#cn-b","b"]]){const i=root.querySelector(id);if(i)i.onchange=()=>{const v=parseInt(i.value,10);S[key]=isNaN(v)?null:v;OA.forget(i.id);OA.invalidate("Changes")}}
  box.onclick=async ev=>{if(!ev.target.closest("[data-cn-copy]"))return;const ok=await copy(d.text);OA.toast(ok?"Copied":"Could not copy to the clipboard",ok?"ok":"warn")}}});

/* ---------- Problems ---------- */
const PR={key:"",d:null,data:null,busy:false};
async function loadProblems(){if(PR.busy)return;PR.busy=true;const key=OA.cur(),d=D,r=await OA.call("canon.problems",{book:key});PR.busy=false;
 PR.key=key;PR.d=d;PR.data=r;if(tab==="Problems")render()}
const openLabel=t=>({chapter:"Open chapter",card:"Open card",thread:"Open thread",secret:"Open secret",plan:"Open plan",file:"Show file",view:"Open "+(t.view||"")})[t.kind]||"Open";
function problemRow(r,i){return`<div class="cn-item"><div class="cn-row"><span class="lv ${esc(r.level)}">${esc(r.level)}</span><code>${esc(r.code)}</code>${r.ch?`<span class="mute">ch ${r.ch}</span>`:""}<span class="cn-msg">${esc(r.msg)}</span></div>
 ${r.state==="ignored"?`<div class="mute">Ignored: ${esc(r.reason)}</div>`:""}<div class="cn-row">${btn(`data-cn-open="${i}"`,openLabel(r.target))}
 ${r.state==="open"?btn(`data-cn-later="${i}"`,"Later")+btn(`data-cn-ignore="${i}"`,"Ignore, because…"):btn(`data-cn-back="${i}"`,"Bring back")}${r.rework?btn(`data-cn-rework="${i}"`,"Add to rework"):""}</div></div>`}
views.Problems=function(){
 if(!D)return'<div class="empty">Open a book to see its problems.</div>';
 if(OA.clash&&OA.clash.on())return OA.clash.html(); /* the side "Facts that disagree" (27-revise.js) */
 if(PR.key!==OA.cur()||PR.d!==D){loadProblems();if(PR.key!==OA.cur()||!PR.data)return'<div class="empty oa-loading">Loading problems…</div>'}
 const d=PR.data,S=st();if(d.error)return`<div class="empty">${esc(d.error)}</div>`;
 const list=d.rows.map((r,i)=>[r,i]).filter(([r])=>r.state===S.pstate&&match(r.code,r.msg,r.ref));
 const shown=S.allProblems?list:list.slice(0,CAP_PROBLEMS);
 const none={open:"No problems found.",later:'Nothing put off. "Later" on a problem moves it here.',ignored:"Nothing ignored."};
 return`<div class="cn" id="cn-problems"><p class="note">Checks of the whole book (the chapter slider does not change these).</p>${OA.clash?OA.clash.sides():""}<div class="cn-row">${seg("data-cn-state",[["open",`Open (${d.counts.open})`],["later",`Later (${d.counts.later})`],["ignored",`Ignored (${d.counts.ignored})`]],S.pstate)}</div>
 ${shown.length?`<section class="card">${shown.map(([r,i])=>problemRow(r,i)).join("")}</section>`:`<div class="empty">${none[S.pstate]}</div>`}
 ${list.length>CAP_PROBLEMS?`<div class="cn-row">${btn('data-cn-allproblems=""',S.allProblems?"Show fewer":`Show all ${list.length}`)}</div>`:""}</div>`};
function openProblem(r){const t=r.target;
 if(t.kind==="chapter")OA.readerAt(OA.cur(),t.ch,{});
 else if(t.kind==="card"||t.kind==="thread"||t.kind==="secret"){at.value=at.max;jump({card:"e",thread:"t",secret:"s"}[t.kind]+":"+t.id)}
 else if(t.kind==="plan")OA.planAt(t.ch);
 else if(t.kind==="file")OA.modal(`<p>${esc(r.msg)}</p><p class="mute">${esc(t.id)}</p>`,{title:"This file could not be read"});
 else OA.go(t.view)}
async function setProblem(el,r,state,reason){const x=await send(el,null,"canon.problem_set",{key:r.key,state,reason:reason||""});if(!x)return false;await loadProblems();return true}
function ignoreProblem(r){const m=OA.modal(`<p class="mute">${esc(r.msg)}</p><label class="cn-lab">Why is this fine?<input type="text" id="cn-why" maxlength="200"></label><div class="oabtns">${btn('data-oaclose=""',"Cancel")}${btn('data-cn-ok=""',"Ignore","pri")}</div>`,{title:"Ignore this problem"});
 const ok=m.el.querySelector("[data-cn-ok]"),i=m.el.querySelector("#cn-why"),go=async()=>{if(await setProblem(ok,r,"ignored",i.value))m.close(null)};
 ok.onclick=go;i.onkeydown=e=>{if(e.key==="Enter")go()}}
function rework(ch,reason){const m=OA.modal(`<label class="cn-lab">Why does chapter ${+ch} need work?<input type="text" id="cn-reason" maxlength="400" value="${esc(String(reason||"").slice(0,400))}"></label><div class="oabtns">${btn('data-oaclose=""',"Cancel")}${btn('data-cn-ok=""',"Add to rework","pri")}</div>`,{title:"Rework this chapter"});
 const ok=m.el.querySelector("[data-cn-ok]"),i=m.el.querySelector("#cn-reason");
 ok.onclick=async()=>{const r=await send(ok,"Adding…","canon.revision_add",{ch:+ch,reason:i.value},"Revision");if(!r)return;m.close(null);OA.toast(r.already?`Chapter ${ch} was already on the list. Reason added`:`Chapter ${ch} added to the rework list`,"ok")};
 i.onkeydown=e=>{if(e.key==="Enter")ok.click()}}
main.addEventListener("click",ev=>{if(tab!=="Problems"||!PR.data||!PR.data.rows)return;const S=st(),t=ev.target;
 const s=t.closest("[data-cn-state]");if(s){S.pstate=s.dataset.cnState;S.allProblems=false;render();return}
 if(t.closest("[data-cn-allproblems]")){S.allProblems=!S.allProblems;render();return}
 const b=t.closest("[data-cn-open],[data-cn-later],[data-cn-ignore],[data-cn-back],[data-cn-rework]");if(!b)return;
 const x=b.dataset,r=PR.data.rows[+(x.cnOpen??x.cnLater??x.cnIgnore??x.cnBack??x.cnRework)];if(!r)return;
 if(x.cnOpen!=null)openProblem(r);else if(x.cnLater!=null)setProblem(b,r,"later");else if(x.cnIgnore!=null)ignoreProblem(r);
 else if(x.cnBack!=null)setProblem(b,r,"open");else rework(r.rework,r.msg)});
OA.rework=rework;
OA.reader.tool({title:"Rework this chapter",run:s=>rework(s.n,""),when:s=>s.kind==="chapter"});

/* ---------- Revision: chapters to rework, and fixes made after readers saw them ---------- */
function workHtml(d){
 const add=`<div class="cn-row"><input type="number" class="cn-num" id="cn-newch" min="1" placeholder="Chapter"><input type="text" id="cn-newwhy" maxlength="400" placeholder="Why it needs work" style="flex:1 1 220px">${btn('data-cn-add=""',"Add","pri")}</div>`;
 if(!d.total)return add+'<div class="empty">No chapters to rework. Add one here, from a problem, or with "Rework this chapter" in the reader.</div>';
 const rows=d.items.map((x,i)=>`<div class="cn-item"><div class="cn-row"><b>${x.written?chLink(x.ch):"ch "+x.ch}</b><span class="${x.status==="todo"||x.status==="working"?"":"cn-done"}">${esc(x.title)}</span>${x.changed?'<span class="chip">changed since ingest</span>':""}<span class="cn-sp"></span>
  <select data-cn-status="${esc(x.id)}" aria-label="Status of chapter ${x.ch}">${STATUS.map(([v,l])=>opt(v,l,x.status)).join("")}</select>${btn(`data-cn-up="${esc(x.id)}" data-to="${i-1}"${i?"":" disabled"}`,"Up")}${btn(`data-cn-up="${esc(x.id)}" data-to="${i+1}"${i<d.items.length-1?"":" disabled"}`,"Down")}${btn(`data-cn-drop="${esc(x.id)}"`,"Remove")}</div>
  <div class="cn-msg">${esc(x.reason)}</div><textarea rows="2" id="cn-note-${esc(x.id)}" data-cn-note="${esc(x.id)}" placeholder="Notes" aria-label="Notes for chapter ${x.ch}">${esc(x.note||"")}</textarea></div>`).join("");
 return`${add}<div><div class="cn-row"><span class="mute">${d.done} of ${d.total} done</span></div><div class="cn-bar"><i style="width:${Math.round(d.done/d.total*100)}%"></i></div></div><section class="card">${rows}</section>`}
function retconHtml(d){const S=st(),f=S.form,old=d.retcons.find(r=>r.id===f.id);if(f.id&&!old)f.id="";
 const v=old||{what:"",why:"",date:d.today,note:"",chapters:[]},chs=old?old.chapters.map(c=>c.n).join(", "):f.chapters;
 const form=card(old?"Change this entry":"Log a fix",`<label class="cn-lab">What changed<input type="text" id="cn-what" maxlength="400" value="${esc(v.what)}"></label><label class="cn-lab">Why<textarea rows="2" id="cn-why2">${esc(v.why)}</textarea></label>
  <div class="cn-row"><label class="cn-lab">Date<input type="text" id="cn-day" value="${esc(v.date)}" placeholder="2026-12-22"></label><label class="cn-lab" style="flex:1 1 200px">Chapters fixed (like 3, 7-9)<input type="text" id="cn-chs" value="${esc(chs)}"></label></div>
  <label class="cn-lab">Short note to readers (optional)<textarea rows="2" id="cn-rnote">${esc(v.note)}</textarea></label>
  <div class="cn-row" style="margin-top:12px">${btn('data-cn-save=""',old?"Save changes":"Log it","pri")}${old||f.chapters?btn('data-cn-cancel=""',"Cancel"):""}</div>`);
 const sug=d.suggest.length?card("Published chapters edited since",`<p class="mute">Edited after their publish date and not in this log yet: ${d.suggest.map(s=>`${chLink(s.n)} <span class="mute">(edited ${esc(s.edited)})</span>`).join(", ")}</p>${btn('data-cn-suggest=""',"Start an entry with these")}`):"";
 const list=d.retcons.length?`<section class="card">${d.retcons.map(r=>`<div class="cn-item"><div class="cn-row"><span class="mute">${esc(r.date)}</span><b class="cn-msg">${esc(r.what)}</b>${btn(`data-cn-edit="${esc(r.id)}"`,"Change")}${btn(`data-cn-rdrop="${esc(r.id)}"`,"Remove")}</div>
  ${r.why?`<div class="mute">${esc(r.why)}</div>`:""}${r.chapters.length?`<div class="cn-row">${r.chapters.map(c=>`<label class="chip"><input type="checkbox" data-cn-tick="${esc(r.id)}" data-n="${c.n}"${c.done?" checked":""}> ch ${c.n}</label>`).join("")}</div>`:""}
  ${r.note?`<div class="cn-row"><span class="cn-msg">${esc(r.note)}</span>${btn(`data-cn-copy="${esc(r.id)}"`,"Copy note")}</div>`:""}</div>`).join("")}</section>`
  :'<div class="empty">No fixes logged yet. When you change something readers have seen, note it here. Nothing is posted anywhere.</div>';
 return form+sug+list}
function revisionRender(n,d){const S=st();return`<div class="cn"><div class="cn-row">${seg("data-cn-rev",[["work","To rework"],["seen","After readers saw it"]],S.rev)}</div>${S.rev==="work"?workHtml(d):retconHtml(d)}</div>`}
const RF=["cn-what","cn-why2","cn-day","cn-chs","cn-rnote"];
OA.view({name:"Revision",group:"Plan",order:65,load:({book})=>OA.call("canon.revision",{book}),render:revisionRender,
 after(root,n,d){const S=st(),box=root.querySelector(".cn");if(!box)return;const q1=s=>root.querySelector(s),redo=()=>{RF.forEach(i=>OA.forget(i));render()};
  box.onchange=async ev=>{const t=ev.target,x=t.dataset;
   if(x.cnStatus)await send(null,null,"canon.revision_set",{id:x.cnStatus,status:t.value},"Revision");
   else if(x.cnNote){if(await send(null,null,"canon.revision_set",{id:x.cnNote,note:t.value},"Revision"))OA.forget(t.id)}
   else if(x.cnTick)await send(null,null,"canon.retcon_tick",{id:x.cnTick,ch:+x.n,done:t.checked},"Revision")};
  box.onclick=async ev=>{const t=ev.target.closest("button");if(!t)return;const x=t.dataset;
   if(x.cnRev){S.rev=x.cnRev;render()}
   else if(x.cnAdd!=null){const c=q1("#cn-newch"),w=q1("#cn-newwhy"),r=await send(t,"Adding…","canon.revision_add",{ch:parseInt(c.value,10)||0,reason:w.value},"Revision");if(r){OA.forget(c.id);OA.forget(w.id)}}
   else if(x.cnUp)await send(t,null,"canon.revision_move",{id:x.cnUp,to:+x.to},"Revision");
   else if(x.cnDrop){if(await OA.confirm("Remove this chapter from the rework list? Its notes go with it.",{ok:"Remove",danger:true}))await send(null,null,"canon.revision_remove",{id:x.cnDrop},"Revision")}
   else if(x.cnSave!=null){const r=await send(t,"Saving…","canon.retcon_save",{id:S.form.id||null,what:q1("#cn-what").value,why:q1("#cn-why2").value,day:q1("#cn-day").value,chapters:q1("#cn-chs").value,note:q1("#cn-rnote").value},"Revision");
    if(r){S.form={id:"",chapters:""};RF.forEach(i=>OA.forget(i));OA.toast("Logged","ok")}}
   else if(x.cnCancel!=null){S.form={id:"",chapters:""};redo()}
   else if(x.cnSuggest!=null){S.form={id:"",chapters:d.suggest.map(s=>s.n).join(", ")};redo()}
   else if(x.cnEdit){S.form={id:x.cnEdit,chapters:""};redo();$("scroller").scrollTop=0}
   else if(x.cnRdrop){if(await OA.confirm("Remove this entry from the log?",{ok:"Remove",danger:true}))await send(null,null,"canon.retcon_remove",{id:x.cnRdrop},"Revision")}
   else if(x.cnCopy){const r=d.retcons.find(r=>r.id===x.cnCopy),ok=r&&await copy(r.note);OA.toast(ok?"Copied":"Could not copy to the clipboard",ok?"ok":"warn")}}}});
})();
