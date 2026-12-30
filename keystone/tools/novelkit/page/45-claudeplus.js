/* More for working with Claude (features/claudeplus.py): saved prompts, keeping or putting back a job's edits one by one,
   the Brief and Findings views, and rules made from notes. Nothing here starts a job: it opens the window of
   40-workflow.js that shows the exact prompt, and the Start button there does. */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk;
const btn=(attrs,label,cls,off)=>`<button class="pbtn${cls?" "+cls:""}" ${attrs}${off?" disabled":""}>${esc(label)}</button>`;
const seg=(attr,opts,on)=>`<span class="seg2" role="group">${opts.map(([v,l])=>`<button class="${v===on?"on":""}" aria-pressed="${v===on}" ${attr}="${esc(v)}">${esc(l)}</button>`).join("")}</span>`;
const card=(title,body,extra,cls)=>`<section class="card ${cls||"span12"} m12"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`;
const fail=r=>{if(r&&r.error){OA.toast(r.error,"error");return true}return false};
/* a button that is off and says what it does while its action runs; null when that failed (the reason is shown) */
async function send(el,busy,action,args){const label=el&&el.textContent;if(el){el.disabled=true;if(busy)el.textContent=busy}
 const r=await OA.call("claudeplus."+action,args);if(el&&el.isConnected){el.disabled=false;if(busy)el.textContent=label}return fail(r)?null:r}
/* a two-way switch inside a dialog: marks the button that was clicked */
const pick=(b,box)=>box.querySelectorAll("button").forEach(x=>{const on=x===b;x.classList.toggle("on",on);x.setAttribute("aria-pressed",on)});

/* ---------- saved prompts ---------- */
let PROMPTS=[];
const BLANK={book:"Novel",chapter:"Chapter",character:"Character"};
async function loadPrompts(){const r=await OA.call("claudeplus.prompts");if(r&&r.prompts)PROMPTS=r.prompts;return r}
function promptsCard(){
 return card("Saved prompts",PROMPTS.length?`<div class="cp-list">${PROMPTS.map(p=>`<div class="cp-item"><div class="cp-main"><b>${esc(p.name)}</b><div class="mute cp-one">${esc(p.text.replace(/\s+/g," ").slice(0,200))}</div></div>
  <div class="cp-row">${btn(`data-cp-run="${esc(p.id)}"`,"Use")}${btn(`data-cp-edit="${esc(p.id)}"`,"Change")}${btn(`data-cp-del="${esc(p.id)}"`,"Delete")}</div></div>`).join("")}</div>`
  :'<div class="empty">No saved prompts yet. Save one you use often: it can leave blanks for the novel, the chapter or a character.</div>',btn('data-cp-new=""',"Add a prompt"))}
function promptsAfter(root){root.querySelectorAll("[data-cp-new],[data-cp-run],[data-cp-edit],[data-cp-del]").forEach(b=>b.onclick=async()=>{const x=b.dataset;
  if(x.cpNew!=null)editPrompt({});
  else if(x.cpRun)runPrompt(x.cpRun);
  else if(x.cpEdit)editPrompt(PROMPTS.find(p=>p.id===x.cpEdit)||{});
  else if(await OA.confirm("Delete this saved prompt?",{ok:"Delete",danger:true})){if(await send(b,null,"prompt_delete",{id:x.cpDel})){await loadPrompts();OA.invalidate("Claude")}}})}
function editPrompt(p){
 const m=OA.modal(`<label class="cp-lab">Name<input type="text" id="cp-pname" maxlength="80" value="${esc(p.name||"")}"></label>
  <label class="cp-lab">Prompt<textarea id="cp-ptext" rows="8" maxlength="8000">${esc(p.text||"")}</textarea></label>
  <div class="cp-row cp-gap"><span class="mute">Add a blank:</span>${Object.keys(BLANK).map(k=>`<button class="chip" data-cp-blank="${k}">{${k}}</button>`).join("")}</div>
  <p class="mute">Blanks are filled in each time you use the prompt. The exact text is shown before anything starts.</p>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="cp-psave">Save</button></div>`,{title:p.id?"Change this prompt":"Add a prompt"});
 const t=m.el.querySelector("#cp-ptext");
 m.el.querySelectorAll("[data-cp-blank]").forEach(b=>b.onclick=()=>{t.setRangeText(`{${b.dataset.cpBlank}}`,t.selectionStart,t.selectionEnd,"end");t.focus();t.dispatchEvent(new Event("input",{bubbles:true}))});
 m.el.querySelector("#cp-psave").onclick=async e=>{const r=await send(e.currentTarget,"Saving…","prompt_save",{id:p.id||null,name:m.el.querySelector("#cp-pname").value,text:t.value});
  if(!r)return;m.close(null);await loadPrompts();OA.toast("Prompt saved","ok");OA.invalidate("Claude")}}
async function runPrompt(id){const book=OA.cur();if(!book){OA.toast("Open a novel first","warn");return}
 const r=await OA.call("claudeplus.prompt_form",{book,id,n:OA.n()});if(fail(r))return;
 const field={book:()=>`<input type="text" id="cp-f-book" maxlength="200" value="${esc(r.book)}">`,
  chapter:()=>`<input type="number" id="cp-f-chapter" min="1" value="${+r.chapter}">`,
  character:()=>r.characters.length?`<select id="cp-f-character">${r.characters.map(c=>`<option>${esc(c)}</option>`).join("")}</select>`:'<input type="text" id="cp-f-character" maxlength="200" placeholder="Name">'};
 let mode="read";
 const m=OA.modal(`${r.blanks.map(b=>`<label class="cp-lab">${BLANK[b]}${field[b]()}</label>`).join("")}${r.blanks.length?"":'<p class="mute">This prompt has no blanks.</p>'}
  <div class="cp-row cp-gap">${seg("data-cp-mode",[["read","Read only"],["edit","May edit files"]],mode)}</div>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="cp-fgo">Show the exact prompt</button></div>`,{title:r.name});
 m.el.querySelectorAll("[data-cp-mode]").forEach(b=>b.onclick=()=>{mode=b.dataset.cpMode;pick(b,b.parentElement)});
 m.el.querySelector("#cp-fgo").onclick=async e=>{const values={};for(const b of r.blanks)values[b]=m.el.querySelector("#cp-f-"+b).value;
  const x=await send(e.currentTarget,null,"prompt_fill",{book,id,values});if(!x)return;
  m.close(null);OA.jobs.prompt({kind:"free",text:x.text,mode})}}
OA.prompts={load:loadPrompts,list:()=>PROMPTS,run:runPrompt,edit:editPrompt,card:promptsCard,after:promptsAfter};
if(document.readyState!=="loading"&&window.pywebview&&window.pywebview.api)loadPrompts();else window.addEventListener("pywebviewready",loadPrompts,{once:true});

/* ---------- a job's edits, one paragraph at a time ---------- */
async function openEdits(id,rel){const r=await OA.call("claudeplus.edits",{id,rel});if(fail(r))return;
 const word=r.unit,back=new Set(),many=n=>plural(n,word);
 if(!r.hunks.length){OA.modal(`<div class="empty">${r.same?"This file is the same as before the job.":"Only blank lines or line breaks differ. The words are the same as before the job."}</div>`,{title:r.rel});return}
 if(r.too_many){OA.modal(`<div class="empty">${fk(r.total)} differences are too many to go through one by one. Restore the whole file instead.</div>`,{title:r.rel});return}
 const gap=n=>n?`<div class="cp-same mute">${many(n)} not changed</div>`:"";
 const side=(t,none)=>t.trim()?`<div class="cp-text">${esc(t)}</div>`:`<div class="cp-text mute">${none}</div>`;
 const m=OA.modal(`<div class="cp-row cp-ehead"><span class="mute" id="cp-ecount"></span>${btn('data-cp-all="keep"',"Keep all")}${btn('data-cp-all="back"',"Put all back")}</div>
  <div class="cp-edits"><div class="cp-cols cp-colh"><span>Before the job</span><span>Now</span></div>${r.hunks.map(h=>`${gap(h.same)}<div class="cp-hunk" data-h="${h.i}"><div class="cp-cols">${side(h.old,"Nothing here before")}${side(h.new,"Taken out by the job")}</div>
   <div class="cp-row">${seg("data-cp-side",[["keep","Keep"],["back","Put back"]],"keep")}</div></div>`).join("")}${gap(r.after)}</div>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="cp-esave">Save my choices</button></div>`,{title:r.rel,wide:true,sticky:true});
 const save=m.el.querySelector("#cp-esave"),count=m.el.querySelector("#cp-ecount");
 const paint=()=>{save.disabled=!back.size;count.textContent=`${plural(r.hunks.length,"change")}, ${back.size} to put back`};
 const set=(h,b)=>{b?back.add(h):back.delete(h);const row=m.el.querySelector(`[data-h="${h}"]`);row.classList.toggle("back",b);pick(row.querySelector(`[data-cp-side="${b?"back":"keep"}"]`),row.querySelector(".seg2"))};
 m.el.querySelectorAll("[data-cp-side]").forEach(b=>b.onclick=()=>{set(+b.closest("[data-h]").dataset.h,b.dataset.cpSide==="back");paint()});
 m.el.querySelectorAll("[data-cp-all]").forEach(b=>b.onclick=()=>{r.hunks.forEach(h=>set(h.i,b.dataset.cpAll==="back"));paint()});
 save.onclick=async()=>{const x=await send(save,"Saving…","edits_save",{id,rel:r.rel,stamp:r.stamp,back:[...back]});if(!x)return;
  m.close(null);OA.toast(`Put back ${x.put_back}, kept ${x.kept}. The job's version is kept in Settings, Version history.`,"ok");OA.invalidate();if(OA.reloadSoon)OA.reloadSoon()};
 paint()}
OA.edits=openEdits;

/* ---------- Brief: what the next chapter's brief holds ---------- */
/* data fetched for another slider position (d.at is the one it was asked for): ask again, once */
const WANT={};
function stale(name,n,d){const k=name+"\u0001"+OA.cur();if(d.at===n){delete WANT[k];return""}
 if(WANT[k]!==n){if(OA.loading())setTimeout(()=>{if(OA.tab()===name)render()},300);else{WANT[k]=n;setTimeout(()=>OA.invalidate(name),0)}}
 return`<p class="note">Updating for chapter ${n}…</p>`}
const asked=async(n,p)=>Object.assign(await p,{at:n});
async function copy(text){try{await navigator.clipboard.writeText(text);return true}catch(e){}
 const t=document.createElement("textarea");t.value=text;t.style.cssText="position:fixed;left:-9999px;top:0";document.body.appendChild(t);t.select();let ok=false;try{ok=document.execCommand("copy")}catch(e){}t.remove();return ok}
function briefRender(n,d){const up=stale("Brief",n,d),cut=new Set(d.left.map(x=>x.key)),whole=new Map(d.whole.map(x=>[x.key,x.what])),top=Math.max(1,...d.parts.map(p=>p.tokens));
 const act=p=>(whole.has(p.key)?btn(`data-cp-set="${esc(p.key)}" data-how=""`,"Unpin"):cut.has(p.key)&&!p.dropped?btn(`data-cp-set="${esc(p.key)}" data-how="pin"`,"Pin"):"")
  +(p.locked?"":p.dropped?btn(`data-cp-set="${esc(p.key)}" data-how=""`,"Put back"):btn(`data-cp-set="${esc(p.key)}" data-how="drop"`,"Drop"));
 const mark=p=>p.dropped?`<span class="pill">dropped${p.stays?", what must stay is kept":""}</span>`:whole.has(p.key)?'<span class="pill">pinned, nothing cut</span>':"";
 const rows=d.parts.map((p,i)=>`<div class="cp-item cp-part${p.dropped?" off":""}"><button class="cp-open" data-cp-part="${i}" title="Read this part"><span class="cp-pname">${esc(p.title)} ${mark(p)}</span><span class="cp-bar"><i style="width:${Math.max(1,p.now/top*100).toFixed(1)}%"></i></span><span class="cp-num mute">${fk(p.now)}</span></button><div class="cp-row cp-act">${act(p)}</div></div>`).join("");
 const own=k=>d.parts.some(p=>p.key===k);
 const left=d.left.map(x=>`<li>${esc(x.what)}: <span class="mute" title="${esc(x.why)}">${esc(x.why.replace(/ \([a-z_, ]*_[a-z_, ]*\)/,"").replace(" in book.yaml",""))}.</span>${x.key.startsWith("text:")||x.key.startsWith("cast:")&&!own(x.key)?" "+btn(`data-cp-set="${esc(x.key)}" data-how="pin"`,"Pin"):""}</li>`).join("");
 const kept=d.whole.filter(x=>!own(x.key)).map(x=>`<li>Pinned, so it is in: ${esc(x.what)} ${btn(`data-cp-set="${esc(x.key)}" data-how=""`,"Unpin")}</li>`).join("");
 return`${up}<div class="ov">${card(`Brief for chapter ${d.ch}`,`<p class="mute">What Claude gets to read before it writes chapter ${d.ch}: about <b>${fk(d.tokens)}</b> tokens (an estimate, 4 characters each). Click a part to read it. Pin keeps a part whole where the size limits cut it. Drop leaves it out. Both count for this chapter only${d.made?", and from the next time the brief is built":""}.</p>
  ${d.planned?"":`<p class="note">Chapter ${d.ch} has no plan yet, so the cast and the plan part are thin.</p>`}${d.problem?`<p class="note">${esc(d.problem)}</p>`:""}<div class="cp-list">${rows}</div>`)}
  ${card("Cut or left out",left||kept?`<ul class="cp-left">${kept}${left}</ul>`:'<div class="empty">Nothing was cut. Everything fits inside the size limits.</div>')}</div>`}
function briefAfter(root,n,d){if(!d||!d.parts)return;const book=OA.cur();
 root.querySelectorAll("[data-cp-part]").forEach(b=>b.onclick=()=>{const p=d.parts[+b.dataset.cpPart];
  OA.modal(`${p.locked?`<p class="mute">Can't be dropped: ${esc(p.locked)}.</p>`:""}${p.dropped?`<p class="mute">Dropped for this chapter.${p.stays?" These lines stay in:":""}</p>${p.stays?`<div class="cp-text cp-gap">${esc(p.stays)}</div>`:""}`:""}<div class="cp-text">${esc(p.text)}</div>`,{title:p.title,wide:true})});
 root.querySelectorAll("[data-cp-set]").forEach(b=>b.onclick=async()=>{if(await send(b,null,"brief_set",{book,ch:d.ch,key:b.dataset.cpSet,how:b.dataset.how}))OA.invalidate("Brief")})}
OA.view({name:"Brief",group:"Today",order:25,load:({book,n})=>asked(n,OA.call("claudeplus.brief",{book,n})),render:briefRender,after:briefAfter});

/* ---------- Findings: tick off what the checks found ---------- */
const FS=[["all","All"],["open","To decide"],["accepted","Accepted"],["rejected","Rejected"],["done","Done"]],SHOW={},CAP=200;
const AT={},TOP=300; /* per book: the chapter picked here, while the slider stays at n */
const FOUND={}; /* what the last "Collect" said, per book and chapter */
OA.onMoved((book,one)=>{if(AT[book])AT[book]={n:one(AT[book].n),ch:one(AT[book].ch)};for(const k in FOUND)if(k.startsWith(book+"\u0001"))delete FOUND[k]});
function findRender(n,d){const up=stale("Findings",n,d);
 if(d.ch==null)return up+`<div class="empty">No chapter is written up to chapter ${n}. What the checks find in a chapter shows up here, line by line, to accept or reject.</div>`;
 const on=SHOW[OA.cur()]||"all",c=s=>d.items.filter(x=>x.state===s).length,list=d.items.filter(x=>on==="all"||x.state===on);
 const row=x=>`<div class="cp-item cp-find s-${esc(x.state)}"><div class="cp-main"><div class="cp-row"><span class="chip">${esc(d.sources[x.source]||"Finding")}</span>${x.kind?`<span class="mute">${esc(x.kind)}</span>`:""}${x.state!=="open"?`<span class="pill">${{accepted:"to fix",rejected:"rejected",done:"done"}[x.state]}</span>`:""}${x.where==="changed"?'<span class="pill">text changed</span>':""}</div>
   ${x.quote?`<button class="cp-quote" data-cp-at="${x.s==null?"":+x.s}" title="Open the chapter at this line">“${esc(x.quote)}”</button>`:'<div class="mute">The whole chapter</div>'}<div class="cp-why">${esc(x.text)}</div>
   ${x.state==="rejected"?`<input type="text" id="cp-r-${esc(x.id)}" data-cp-reason="${esc(x.id)}" maxlength="300" placeholder="Why not (optional)" aria-label="Why not" value="${esc(x.reason)}">`:""}</div>
  <div class="cp-row">${[["accepted","Accept"],["rejected","Reject"],["done","Done"]].filter(([s])=>s!==x.state).map(([s,l])=>btn(`data-cp-fs="${s}" data-id="${esc(x.id)}"`,l)).join("")}${x.state!=="open"?btn(`data-cp-fs="open" data-id="${esc(x.id)}"`,"Undo"):""}</div></div>`;
 const said=FOUND[OA.cur()+"\u0001"+d.ch],acc=c("accepted");
 const body=d.items.length?`<div class="cp-row cp-gap">${seg("data-cp-show",FS.map(([v,l])=>[v,`${l} ${v==="all"?d.items.length:c(v)}`]),on)}</div>${list.length?`<div class="cp-list">${list.slice(0,CAP).map(row).join("")}</div>${list.length>CAP?`<p class="mute">Showing the first ${CAP} of ${list.length}.</p>`:""}`:'<div class="empty">No finding fits this filter.</div>'}`
  :'<div class="empty">Nothing collected for this chapter yet. "Collect" runs the audit and reads the reports that are there; "Add a report" takes one you paste.</div>';
 const chs=d.counts.filter(x=>x.ch!==d.ch&&(x.open||x.accepted)).slice(-60).reverse();
 return`${up}<div class="ov">${card(`Findings in chapter ${d.ch}`,`<div class="cp-row">${btn('data-cp-do="collect"',"Collect","pri")}${btn('data-cp-do="paste"',"Add a report")}${btn('data-cp-do="copy"',"Copy accepted as a fix list","",!acc)}${btn('data-cp-do="rule"',"Make a rule")}${btn('data-cp-do="clear"',"Clear the done ones","",!c("done"))}</div>${said?`<p class="mute">${esc(said)}</p>`:""}${body}`,d.chapters.length>1?`<select id="cp-fch" aria-label="Chapter">${d.chapters.slice(-TOP).reverse().map(x=>`<option value="${x}"${x===d.ch?" selected":""}>Chapter ${x}</option>`).join("")}</select>`:"")}
 ${chs.length?card("Other chapters with something to do",`<div class="cp-row">${chs.map(x=>`<button class="chip" data-cp-ch="${x.ch}">Chapter ${x.ch}: ${x.open?x.open+" to decide":""}${x.open&&x.accepted?", ":""}${x.accepted?x.accepted+" to fix":""}</button>`).join("")}</div>`):""}</div>`}
function findAfter(root,n,d){if(!d||d.ch==null)return;const book=OA.cur(),again=()=>OA.invalidate("Findings"),to=ch=>{AT[book]={n,ch};again()};
 root.querySelectorAll("[data-cp-show]").forEach(b=>b.onclick=()=>{SHOW[book]=b.dataset.cpShow;render()});
 root.querySelectorAll("[data-cp-ch]").forEach(b=>b.onclick=()=>to(+b.dataset.cpCh));
 const pickCh=root.querySelector("#cp-fch");if(pickCh)pickCh.onchange=()=>to(+pickCh.value);
 root.querySelectorAll("[data-cp-at]").forEach(b=>b.onclick=async()=>{const s=b.dataset.cpAt;if(await OA.readerAt(book,d.ch,s===""?{}:{s:+s})!==false&&s==="")OA.toast("This line is no longer in the chapter as quoted. Opened at the top","warn")});
 root.querySelectorAll("[data-cp-fs]").forEach(b=>b.onclick=async()=>{const id=b.dataset.id;if(await send(b,null,"finding_set",{book,id,state:b.dataset.cpFs})){OA.forget("cp-r-"+id);again()}});
 root.querySelectorAll("[data-cp-reason]").forEach(t=>t.onchange=async()=>{const id=t.dataset.cpReason;if(await send(null,null,"finding_set",{book,id,state:"rejected",reason:t.value})){OA.forget("cp-r-"+id);again()}});
 root.querySelectorAll("[data-cp-do]").forEach(b=>b.onclick=async()=>{const what=b.dataset.cpDo;
  if(what==="collect"){const r=await send(b,"Collecting…","findings_collect",{book,ch:d.ch});if(!r)return;
   FOUND[book+"\u0001"+d.ch]=`Read ${r.seen.join(", ")}: ${r.added} new${r.gone?`, ${r.gone} no longer there`:""}.${r.notes.length?" "+r.notes.join(" "):""}`;again()}
  else if(what==="paste")pasteReport(book,d);
  else if(what==="rule")openRule(d.items.filter(x=>x.state==="accepted").map(x=>"f:"+x.id));
  else if(what==="copy"){const r=await send(b,null,"fix_list",{book,ch:d.ch});if(!r)return;
   if(await copy(r.text))OA.toast(`Copied ${plural(r.count,"finding")} as a fix list`,"ok");else OA.modal(`<div class="cp-text">${esc(r.text)}</div>`,{title:"Fix list",wide:true})}
  else if(await OA.confirm("Take the done findings of this chapter off the list?",{ok:"Clear"})){if(await send(b,null,"findings_clear",{book,ch:d.ch,states:["done"]}))again()}})}
function pasteReport(book,d){let src="judge";
 const m=OA.modal(`<div class="cp-row cp-gap">${seg("data-cp-src",Object.entries(d.sources).filter(([k])=>k!=="session"),src)}</div>
  <label class="cp-lab">The report<textarea id="cp-report" rows="12" maxlength="200000" placeholder="Paste the whole report. Each point is split off by the line it quotes."></textarea></label>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="cp-radd">Add to chapter ${d.ch}</button></div>`,{title:"Add a report",wide:true,sticky:true});
 m.el.querySelectorAll("[data-cp-src]").forEach(b=>b.onclick=()=>{src=b.dataset.cpSrc;pick(b,b.parentElement)});
 m.el.querySelector("#cp-radd").onclick=async e=>{const r=await send(e.currentTarget,"Adding…","findings_paste",{book,ch:d.ch,source:src,text:m.el.querySelector("#cp-report").value});if(!r)return;
  m.close(null);FOUND[book+"\u0001"+d.ch]=`Added ${r.added} of ${plural(r.found,"finding")}${r.found-r.added?" (the rest was on the list already)":""}.${r.missing?` ${plural(r.missing,"quote")} not in the chapter as quoted.`:""}${r.without?` ${plural(r.without,"part")} of the report had no quote and ${r.without===1?"was":"were"} left out.`:""}`;OA.invalidate("Findings")}}
OA.view({name:"Findings",group:"Today",order:35,load:({book,n})=>asked(n,OA.call("claudeplus.findings",{book,n,ch:AT[book]&&AT[book].n===n?AT[book].ch:null})),render:findRender,after:findAfter});

/* ---------- a style rule from notes and findings ---------- */
async function openRule(refs){const book=OA.cur();if(!book){OA.toast("Open a novel first","warn");return}
 const r=await OA.call("claudeplus.rule_items",{book,n:OA.n()});if(fail(r))return;
 const on=new Set((refs||[]).filter(x=>r.items.some(i=>i.ref===x)));let typed=false,seq=0,pre=null;
 const items=r.items.map(x=>`<label class="cp-pick" data-t="${esc((x.quote+" "+x.text).toLowerCase())}"><input type="checkbox" data-cp-ref="${esc(x.ref)}"${on.has(x.ref)?" checked":""}><span><span class="mute">${esc(x.label)}, chapter ${+x.ch}</span><br>${esc((x.text||"No words of its own").slice(0,220))}${x.quote?`<br><span class="mute">“${esc(x.quote.slice(0,220))}”</span>`:""}</span></label>`).join("");
 const m=OA.modal(`<p class="mute">Pick the notes and findings that complain about the same thing, then write the rule in one line. It goes into this novel's <code>style.md</code>, which every brief shows.</p>
  ${r.items.length?`<input type="text" id="cp-rfind" placeholder="Filter" aria-label="Filter the notes and findings"><div class="cp-picks">${items}</div>${r.more?`<p class="mute">${r.more} older ones are not shown.</p>`:""}`:'<div class="empty">No notes or findings yet. You can still write a rule.</div>'}
  <label class="cp-lab cp-gap">The rule<input type="text" id="cp-rule" maxlength="400" placeholder="One line, as an instruction"></label>
  <label class="cp-lab">Where in the style file<select id="cp-rsec"><option value="">${esc(r.default)}</option>${r.sections.map(s=>`<option>${esc(s)}</option>`).join("")}</select></label>
  <div id="cp-rpre"></div><div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button>${btn('id="cp-rshow"',"Preview the change")}<button class="pbtn pri oaprimary" id="cp-radd2" disabled>Add to the style file</button></div>`,{title:"Make a rule",wide:true,sticky:true});
 const q=s=>m.el.querySelector(s),rule=q("#cp-rule"),sec=q("#cp-rsec"),out=q("#cp-rpre"),add=q("#cp-radd2");
 const reset=()=>{pre=null;add.disabled=true;out.innerHTML=""};
 const draft=async()=>{reset();if(typed)return;const my=++seq,x=await OA.call("claudeplus.rule_draft",{book,refs:[...on]});if(my===seq&&!typed&&rule.isConnected&&!x.error)rule.value=x.rule};
 m.el.querySelectorAll("[data-cp-ref]").forEach(b=>b.onchange=()=>{b.checked?on.add(b.dataset.cpRef):on.delete(b.dataset.cpRef);draft()});
 rule.oninput=()=>{typed=!!rule.value.trim();reset()};sec.onchange=reset;
 const f=q("#cp-rfind");if(f)f.oninput=()=>{const t=f.value.trim().toLowerCase();m.el.querySelectorAll(".cp-pick").forEach(x=>x.hidden=!!t&&!x.dataset.t.includes(t))};
 q("#cp-rshow").onclick=async e=>{const ask={rule:rule.value,section:sec.value},x=await send(e.currentTarget,null,"rule_preview",{book,...ask,refs:[...on]});if(!x)return;
  if(rule.value!==ask.rule||sec.value!==ask.section)return;pre={...ask,stamp:x.stamp};add.disabled=false;
  out.innerHTML=`<h4>${x.exists?"The change to style.md":"style.md does not exist yet and will be made"}</h4><div class="cp-text cp-diff">${x.diff.map(l=>l[0]==="+"?`<ins>${esc(l.slice(1))||" "}</ins>`:l[0]==="-"?`<del>${esc(l.slice(1))||" "}</del>`:l[0]==="@"?"":`<span>${esc(l.slice(1))||" "}</span>`).join("")}</div>
   ${x.examples.length?`<h4>The examples it came from</h4><ul class="cp-left">${x.examples.map(y=>`<li>Chapter ${+y.ch}: ${y.quote?`“${esc(y.quote.slice(0,220))}” `:""}<span class="mute">${esc(y.text.slice(0,220))}</span></li>`).join("")}</ul>`:""}`};
 add.onclick=async()=>{if(!pre)return;const x=await send(add,"Adding…","rule_add",{book,...pre});if(!x)return;
  m.close(null);OA.toast("Rule added to the style file","ok");OA.invalidate();
  const u=OA.modal(`<p>Added to <code>style.md</code>:</p><div class="cp-text cp-gap">${esc(pre.rule)}</div><p class="mute">Every brief built from now on shows it. The old file is kept in Settings, Version history.</p><div class="oabtns">${btn('id="cp-rundo"',"Take it back")}<button class="pbtn pri oaprimary" data-oaclose="">Close</button></div>`,{title:"Rule added"});
  u.el.querySelector("#cp-rundo").onclick=async e=>{if(!await send(e.currentTarget,"Taking it back…","rule_undo",{book,stamp:x.stamp,version:x.version||null}))return;u.close(null);OA.toast("The style file is as it was before","ok");OA.invalidate()}};
 if(on.size)draft()}
OA.rule=openRule;
/* one link in Read > Notes */
const _after=after;
after=function(){_after();if(OA.tab()!=="Notes")return;const ex=main.querySelector("#rdExport");if(!ex||main.querySelector("#cp-nrule"))return;
 const b=document.createElement("button");b.className="pbtn";b.id="cp-nrule";b.textContent="Make a rule";b.title="Turn notes about the same thing into one line of the style file";b.onclick=()=>openRule([]);ex.before(b)};
})();
