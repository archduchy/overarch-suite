/* Running the work (features 31-35): Pipeline, Ask the book, Claude buttons, the live job panel with alerts, and Claude
   usage per chapter. Actions: features/workflow.py. A Claude job starts only from the Start button of a window that
   shows the exact prompt and command first. Job output is untrusted text: everything from it goes through esc(). */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk;
const STEPS=["planned","briefed","drafted","audited","checked","ingested","exported","published"];
const LABEL={planned:"Plan",briefed:"Brief",drafted:"Draft",audited:"Audit",checked:"Check",ingested:"Ingest",exported:"Export",published:"Publish"};
const MARK={done:lu("check"),old:"!",waiting:lu("dot",9,true),missing:"",unknown:"?"};
const STATE_TIP={done:"done",old:"done before the chapter's last change",waiting:"drafts waiting for a pick",missing:"not done (no file)",unknown:"unknown: files can't show this"};
let pipeAll=false;

/* ---------- Pipeline (31) ---------- */
function pipeRender(n,d){
 const rows=d.rows||[];if(!rows.length)return`<div class="empty">No chapters or plans yet. Chapters appear here once <code>outline/plan.yaml</code> or <code>chapters/</code> has one.</div>`;
 const shown=pipeAll?rows:rows.slice(-60);
 const head=`<tr><th>Ch</th><th>Title</th>${STEPS.map(s=>`<th class="wfc" title="${esc(d.rules[s])}">${LABEL[s]}</th>`).join("")}<th>Words</th></tr>`;
 const body=shown.map(r=>{const hide=r.n>n;const ttl=hide?'<span class="mute">after the slider</span>':(r.title?esc(r.title):'<span class="mute">-</span>');
  return`<tr><td><span class="chn${r.written?" clk":""}"${r.written?` data-ch="${r.n}"`:""}>${r.n}</span></td><td>${ttl}${r.drafts.length?` <span class="pill wfpill">drafts ${esc(r.drafts.join(", "))}</span>`:""}${r.cold_read?' <span class="mute wfsm">cold read</span>':""}</td>
  ${STEPS.map(s=>{const st=r.steps[s];return`<td class="wfc"><span class="wfst wf-${esc(st)}" title="${esc(LABEL[s]+": "+STATE_TIP[st]+(s==="published"&&r.published_on?" ("+r.published_on+")":""))}">${MARK[st]||""}</span></td>`}).join("")}<td class="mute">${r.words?fk(r.words):"-"}</td></tr>`}).join("");
 const at=d.at?`<div class="wfat"><span class="wfstep">Now</span> ${esc(d.at.text)}</div>`:"";
 const more=rows.length>60?`<button class="pbtn" id="wfPipeAll">${pipeAll?"Show the last 60":"Show all "+rows.length}</button>`:"";
 const legend=`<div class="wflegend">${["done","old","waiting","missing","unknown"].map(s=>`<span><span class="wfst wf-${s}">${MARK[s]}</span> ${esc(STATE_TIP[s])}</span>`).join("")}</div>`;
 const rules=`<details class="wfrules"><summary>How each step is read from the files</summary><dl>${STEPS.map(s=>`<dt>${LABEL[s]}</dt><dd>${esc(d.rules[s])}</dd>`).join("")}</dl></details>`;
 return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Pipeline</h3>${more}</div>${at}${legend}${rules}</section>
 <section class="span12 m12 sheet wfpipe"><table>${head}${body}</table></section></div>`}
function pipeAfter(root){const b=root.querySelector("#wfPipeAll");if(b)b.onclick=()=>{pipeAll=!pipeAll;OA.invalidate("Pipeline")}}

/* ---------- Ask the book (33) ---------- */
const ASKED={};  /* book -> [{q, r, n}] this session; n = the chapter on the slider when it was asked */
OA.onMoved((book,one)=>{for(const x of ASKED[book]||[])x.n=one(x.n)});
const MODE={};   /* book -> "read" or "edit" for your own prompt */
function answerHtml(r){if(r.error)return`<p class="mute">${esc(r.error)}</p>`;
 return`<p class="wfans${r.understood?"":" wfno"}">${esc(r.answer)}</p>${r.items.length?`<ul class="wfitems">${r.items.map(x=>`<li>${x.ch!=null?`<span class="chn clk" data-ch="${+x.ch}" title="Open chapter ${+x.ch}">${+x.ch}</span>`:'<span class="chn wfnoch">-</span>'}<div><div>${esc(x.text)}</div>${x.detail?`<div class="mute wfsm">${esc(x.detail)}</div>`:""}</div></li>`).join("")}</ul>`:""}`}
function askRender(n){
 const all=ASKED[OA.cur()]||[],list=all.filter(x=>x.n<=n),later=all.length-list.length;
 return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Ask the book</h3><span class="mute">as of chapter ${n}</span></div>
 <div class="wfask"><input type="text" id="wfQ" aria-label="Question about the book" maxlength="400" placeholder="Who knows about the pendant? Is Old Wu alive? Where is Lin Feng?" autocomplete="off"><button class="pbtn pri" id="wfAsk">Ask</button><button class="pbtn" id="wfAskClaude" title="Claude reads the book's files (read-only) and answers">Ask Claude</button></div>
 <p class="mute wfsm">Answers come from the story data up to the chapter on the slider, so nothing later is spoiled. Ask Claude shows its prompt first and can only read files.</p>${later?`<p class="mute wfsm">${plural(later,"answer")} from a later chapter ${later===1?"is":"are"} hidden until the slider gets there.</p>`:""}</section>
 ${list.slice().reverse().map(x=>`<section class="card span12 m12"><div class="wfq">${esc(x.q)}</div>${answerHtml(x.r)}</section>`).join("")||'<section class="span12 m12"><div class="empty">Ask about who knows what, who is alive, where someone is, what someone promised, when something happened, or which threads are open.</div></section>'}</div>`}
function askAfter(root,n){const inp=root.querySelector("#wfQ"),go=root.querySelector("#wfAsk"),cl=root.querySelector("#wfAskClaude");if(!inp)return;
 const ask=async()=>{const q=inp.value.trim();if(!q||go.disabled)return;go.disabled=true;const book=OA.cur(),r=await OA.call("workflow.ask",{path:book,question:q,n});
  (ASKED[book]=ASKED[book]||[]).push({q,r,n});if(ASKED[book].length>30)ASKED[book].shift();go.disabled=false;OA.invalidate("Ask the book")};
 go.onclick=ask;inp.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();ask()}};
 cl.onclick=()=>{const q=inp.value.trim();if(!q){OA.toast("Type a question first","warn");return}openPrompt({kind:"ask",text:q,n})}}

/* ---------- Claude buttons (32) and usage (35) ---------- */
async function claudeLoad({book}){const [cli,jobs,pipe,loop]=await Promise.all([OA.call("workflow.cli"),OA.call("workflow.jobs",{path:book}),OA.call("workflow.pipeline",{path:book}),OA.call("claudeplus.steps",{book}),OA.prompts&&OA.prompts.load()]);
 if(pipe.error)return{error:pipe.error};return{cli,jobs,pipe,loop:loop.steps||{},loopError:loop.error}}
/* a button of the chapter loop: off, with the reason beside it, while its step can't run */
const loopBtn=(d,kind,label)=>{const s=d.loop[kind]||{blocked:d.loopError||"Not available"};
 return`<div class="wfbtn"><button class="pbtn" data-wf-kind="${kind}"${s.blocked?" disabled":""}>${label}</button><span class="mute wfsm">${esc(s.blocked||s.note)}</span></div>`};
function claudeRender(n,d){
 const c=d.cli||{},p=d.pipe,j=d.jobs||{},written=p.rows.filter(r=>r.written).map(r=>r.n);
 const cli=c.found?`<p class="wfsm">Claude Code: <code>${esc(c.path)}</code> <span class="mute">(${esc(c.source)})</span>${c.version?` &middot; ${esc(c.version)}`:""}</p><button class="pbtn" id="wfVer">Check version</button> <span class="mute wfsm">${esc(c.signin||"")}</span>`
  :`<p class="wfwarn">${esc(c.fix||c.error||"Claude Code was not found.")}</p>`;
 const ni=p.not_ingested||[];
 const btns=`<div class="wfbtns">
  ${loopBtn(d,"plan","Plan a chapter")}
  <div class="wfbtn"><button class="pbtn pri" data-wf-kind="write">Write the next chapter</button><span class="mute wfsm">Chapter ${p.last+1}, through the chapter loop. Stops before ingest.${ni.length?` <b class="wfbad">Chapter ${ni[0]} isn't ingested yet, so this is blocked.</b>`:""}</span></div>
  <div class="wfbtn"><button class="pbtn" data-wf-kind="craft"${written.length?"":" disabled"}>Craft check</button><button class="pbtn" data-wf-kind="check"${written.length?"":" disabled"}>Check this chapter</button><button class="pbtn" data-wf-kind="coldread"${written.length?"":" disabled"}>Cold read</button>${written.length?`<select id="wfCheckN" aria-label="Chapter to check">${written.slice().reverse().map(x=>`<option value="${x}" ${x===Math.min(n,p.last)?"selected":""}>Chapter ${x}</option>`).join("")}</select>`:""}<span class="mute wfsm">${written.length?"Craft check: lines that hurt, read-only. Check: continuity, read-only. Cold read: a first-time reader's diary.":"No chapter is written yet."}</span></div>
  ${loopBtn(d,"ingest","Ingest")}
  ${loopBtn(d,"rollup","Rollup")}
  <div class="wfbtn"><button class="pbtn" data-wf-kind="notes">Fix my open notes</button><span class="mute wfsm">Uses the open-notes list exported from Read &gt; Notes.</span></div>
 </div>
 <div class="wffree"><textarea id="wfFree" aria-label="Your own prompt for Claude" rows="3" maxlength="8000" placeholder="Your own prompt for Claude, run in the project folder"></textarea>
  <div class="wffreebar"><div class="seg2" id="wfMode"><button data-m="read"${MODE[OA.cur()]==="edit"?"":' class="on"'}>Read only</button><button data-m="edit"${MODE[OA.cur()]==="edit"?' class="on"':""}>May edit files</button></div><span class="wfbtn"><button class="pbtn" id="wfKeep">Save as a prompt</button><button class="pbtn" data-wf-kind="free">Review and run</button></span></div></div>`;
 const pc=j.per_chapter||[],t=j.total||{};
 const usage=j.error?`<p class="wfwarn">The usage could not be read: ${esc(j.error)}</p>`:`<p class="mute wfsm">${esc(j.note||"")}</p>${t.with_usage?`<div class="wfkp"><span><b>${fk(t.with_usage)}</b> jobs with usage</span><span><b>${fk(t.output_tokens)}</b> output tokens</span><span><b>${fk(t.input_tokens+t.cache_read_input_tokens+t.cache_creation_input_tokens)}</b> input tokens (reused text counted)</span>${t.cost_usd?`<span><b>$${t.cost_usd.toFixed(2)}</b> cost the CLI reported</span>`:""}</div>`:""}
  ${OA.chart.bars(pc.map(r=>({label:"Ch "+r.ch,value:r.tokens,ch:r.ch,tip:`<b>Chapter ${r.ch}</b><span class="sep">|</span>${fk(r.tokens)} tokens<span class="sep">|</span>${r.jobs} job${r.jobs>1?"s":""}${r.cost_usd?`<span class="sep">|</span>$${r.cost_usd.toFixed(2)}`:""}`})),{empty:"No usage yet. It appears here after a Claude job for a chapter finishes in this app."})}`;
 const hist=j.error?`<p class="wfwarn">The jobs could not be read: ${esc(j.error)}</p>`:(j.jobs||[]).length?`<div class="sheet"><table><tr><th>When</th><th>Job</th><th>Ch</th><th>State</th><th>Tokens out</th><th></th></tr>${j.jobs.slice(0,40).map(x=>`<tr><td class="mute">${esc(when(x.started))}</td><td>${esc(x.title)}${x.dry?' <span class="mute">(stand-in)</span>':""}</td><td>${x.chapter!=null?+x.chapter:"-"}</td><td><span class="wfjs wf-${esc(x.state)}">${esc(x.state)}</span></td><td>${x.usage?fk(x.usage.output_tokens):"-"}</td><td class="wfjb"><button class="pbtn" data-wf-log="${esc(x.id)}">Log</button>${x.snapshot?` <button class="pbtn" data-wf-changes="${esc(x.id)}">Changes</button>`:""}</td></tr>`).join("")}</table></div>`
  :'<div class="empty">No jobs yet.</div>';
 return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Claude</h3></div>${cli}${btns}</section>
 ${OA.prompts?OA.prompts.card():""}
 <section class="card span6 m12"><div class="chead"><h3>Usage per chapter</h3></div>${usage}</section>
 <section class="card span6 m12"><div class="chead"><h3>Jobs</h3></div>${hist}</section></div>`}
function claudeAfter(root,n,d){if(!d||!d.pipe)return;if(OA.prompts)OA.prompts.after(root);
 const book=OA.cur();root.querySelectorAll("#wfMode button").forEach(b=>b.onclick=()=>{MODE[book]=b.dataset.m;root.querySelectorAll("#wfMode button").forEach(x=>x.classList.toggle("on",x===b))});
 root.querySelectorAll("[data-wf-kind]").forEach(b=>b.onclick=()=>{const kind=b.dataset.wfKind;
  if(kind==="check"||kind==="craft"||kind==="coldread"){const s=root.querySelector("#wfCheckN");if(!s||!s.value){OA.toast("No written chapter to check","warn");return}openPrompt({kind,n:+s.value});return}
  if(kind==="free"){const t=root.querySelector("#wfFree").value.trim();if(!t){OA.toast("Type a prompt first","warn");return}openPrompt({kind,text:t,mode:MODE[book]||"read"});return}
  openPrompt({kind})});
 const kp=root.querySelector("#wfKeep");if(kp)kp.onclick=()=>OA.prompts.edit({text:root.querySelector("#wfFree").value});
 const v=root.querySelector("#wfVer");if(v)v.onclick=async()=>{v.disabled=true;const r=await OA.call("workflow.cli",{check:true});d.cli=r;OA.toast(r.version?"Claude Code "+r.version:(r.fix||r.error||"No version"),r.version?"ok":"warn");v.disabled=false;const p=v.parentElement.querySelector("p");if(p&&r.version)p.innerHTML=`Claude Code: <code>${esc(r.path)}</code> <span class="mute">(${esc(r.source)})</span> &middot; ${esc(r.version)}`};
 root.querySelectorAll("[data-wf-changes]").forEach(b=>b.onclick=()=>showChanges(b.dataset.wfChanges));
 root.querySelectorAll("[data-wf-log]").forEach(b=>b.onclick=async()=>{const r=await OA.call("workflow.job_log",{id:b.dataset.wfLog});
  if(r.error){OA.toast(r.error,"error");return}OA.modal(`${r.prompt?`<h4 class="wfh">Prompt</h4><pre class="wfpre">${esc(r.prompt)}</pre>`:""}<h4 class="wfh">Output</h4><pre class="wfpre wflog">${esc(r.lines.join("\n"))}</pre>`,{title:"Job "+b.dataset.wfLog,wide:true})})}

/* ---------- the prompt window: always shown before a job starts ---------- */
/* what earlier jobs of this kind took: numbers from the saved job records only */
const mins=m=>m<1?"under a minute":plural(Math.round(m),"minute");
const span=(s,f)=>s.min===s.max?f(s.median):`${f(s.median)} (${f(s.min)} to ${f(s.max)})`;
function costHtml(c){if(!c)return"";
 const a=c.jobs?`${c.jobs===1?"The last job of this kind":`Last ${c.jobs} jobs of this kind, middle and range`}: <b>${span(c.tokens,fk)}</b> tokens (reused text counted)${c.minutes?`, <b>${span(c.minutes,mins)}</b>`:""}.`:"No earlier job of this kind.";
 const h=c.chapter;return`<h4 class="wfh">What it may cost</h4><p class="wfnote wfcost">${a}${h?` Chapter ${+h.ch} so far: ${h.jobs?`<b>${fk(h.tokens)}</b> tokens in ${plural(h.jobs,"job")}`:"no job yet"}.`:""}</p>`}
async function openPrompt(o){const book=OA.cur();if(!book){OA.toast("Open a novel first","warn");return}
 const r=await OA.call("workflow.prompt",{path:book,kind:o.kind,n:o.n??null,text:o.text||"",mode:o.mode||null});
 if(r.error){OA.toast(r.error,"error");return}
 const cliOk=r.dry||(r.cli&&r.cli.found),why=r.blocked||(!cliOk?(r.cli&&r.cli.fix)||"Claude Code was not found.":"")||(r.running?"A Claude job is already running. Stop it or wait for it first.":"");
 const cmd=["claude",...r.args].map(a=>/[\s"*()]/.test(a)?JSON.stringify(a):a).join(" ");
 const m=OA.modal(`${why?`<p class="wfwarn">${esc(why)}</p>`:""}${r.warnings.map(w=>`<p class="wfnote">${esc(w)}</p>`).join("")}
  ${costHtml(r.cost)}<h4 class="wfh">Exact prompt</h4><pre class="wfpre">${esc(r.prompt)}</pre>
  <h4 class="wfh">Command</h4><pre class="wfpre wfcmd">${esc(cmd)}</pre><p class="mute wfsm">Runs in <code>${esc(r.cwd)}</code>. ${esc(r.access||"")} One job at a time; Stop kills it, and closing the app kills it too.${r.dry?" Self-test: a harmless stand-in runs instead of Claude.":""}</p>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="wfStart"${why?" disabled":""}>Start</button></div>`,{title:r.title,wide:true});
 const s=m.el.querySelector("#wfStart");s.onclick=async()=>{s.disabled=true;
  const x=await OA.call("workflow.job_start",{path:book,kind:o.kind,token:r.token,n:o.n??null,text:o.text||"",mode:o.mode||null});
  if(x.error){OA.toast("Not started: "+x.error,"error");s.disabled=false;return}
  m.close(null);OA.toast("Claude job started","ok");panel.start(x.job)}}

/* ---------- what an edit job changed, with a one-click restore per file (the book is backed up before it starts) ---------- */
async function showChanges(id){const r=await OA.call("workflow.job_changes",{id});if(r.error){OA.toast(r.error,"error");return}
 const word={changed:"changed",added:"added by the job",removed:"removed by the job"};
 const rows=(r.files||[]).map((f,i)=>`<tr><td><code>${esc(f.rel)}</code></td><td class="mute">${esc(word[f.change]||f.change)}</td><td>${f.change==="changed"?`<button class="pbtn" data-wf-choose="${i}">Go through it</button> `:""}<button class="pbtn" data-wf-restore="${i}">${f.change==="added"?"Remove":"Restore"}</button></td></tr>`).join("");
 const m=OA.modal((rows?`<div class="sheet"><table><tr><th>File</th><th>What happened</th><th></th></tr>${rows}</table></div>`:'<div class="empty">No file of this book differs from the backup taken before the job.</div>')+`<p class="mute wfsm">${esc(r.note||"")}</p>`,{title:"Files the job changed",wide:true});
 m.el.addEventListener("click",async e=>{const c=e.target.closest("[data-wf-choose]");if(c){OA.edits(id,r.files[+c.dataset.wfChoose].rel);return}
  const b=e.target.closest("[data-wf-restore]");if(!b)return;const f=r.files[+b.dataset.wfRestore];if(!f)return;
  if(!await OA.confirm(`${f.change==="added"?"Remove":"Put back"} ${f.rel}? The job's version is kept in Settings, Version history.`,{ok:f.change==="added"?"Remove":"Restore"}))return;
  b.disabled=true;const x=await OA.call("workflow.job_restore",{id,rel:f.rel});
  if(x.error){OA.toast(x.error,"error");b.disabled=false;return}b.textContent="Done";OA.toast((x.removed?"Removed ":"Restored ")+f.rel,"ok");OA.invalidate();if(OA.reloadSoon)OA.reloadSoon()})}

/* ---------- live job panel (34): lives on <body>, so it survives tab changes ---------- */
const when=t=>{const d=new Date(t*1000),p=x=>String(x).padStart(2,"0");return isNaN(d)?"":`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${d.getHours()%12||12}:${p(d.getMinutes())} ${d.getHours()<12?"AM":"PM"}`};
const panel=(()=>{let el=null,next=0,timer=null,seq=0,miss=0,job=null,open=true,lines=[];
 const fmtT=s=>Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
 function ensure(){if(el)return el;el=document.createElement("div");el.id="oajob";el.className="wfpanel";el.hidden=true;
  el.innerHTML=`<div class="wfph"><span class="wfdot"></span><b class="wfpt"></b><span class="mute wfps"></span><span class="wfpbtns"><button class="pbtn" data-a="stop">Stop</button><button class="pbtn" data-a="changes" hidden>Changed files</button><button class="pbtn" data-a="toggle">Hide log</button><button class="pbtn" data-a="close">Close</button></span></div><pre class="wfpre wflog wfpl"></pre><div class="wfpu mute"></div>`;
  document.body.appendChild(el);
  el.addEventListener("click",async e=>{const b=e.target.closest("[data-a]");if(!b)return;const a=b.dataset.a;
   if(a==="stop"){if(!await OA.confirm("Stop the Claude job? Anything it has already changed stays changed.",{ok:"Stop",danger:true}))return;const r=await OA.call("workflow.job_stop");if(r.error)OA.toast(r.error,"warn");tick()}
   if(a==="toggle"){open=!open;paint()}
   if(a==="changes"&&job)showChanges(job.id)
   if(a==="close"){if(job&&job.state==="running"){open=false;paint();return}el.hidden=true}});return el}
 function paint(){ensure();if(!job){el.hidden=true;return}el.hidden=false;el.classList.toggle("min",!open);
  el.querySelector(".wfpt").textContent=(job.title||"Claude job")+(job.chapter?" · chapter "+job.chapter:"");
  el.querySelector(".wfps").textContent=`${job.state}${job.seconds!=null?" · "+fmtT(job.seconds):""}${job.dry?" · stand-in":""}`;
  el.className="wfpanel wf-"+job.state+(open?"":" min");
  el.querySelector('[data-a="stop"]').hidden=job.state!=="running";el.querySelector('[data-a="changes"]').hidden=!job.snapshot||job.state==="running";el.querySelector('[data-a="toggle"]').textContent=open?"Hide log":"Show log";
  const pre=el.querySelector(".wfpl");const atEnd=pre.scrollTop+pre.clientHeight>=pre.scrollHeight-8;pre.textContent=lines.slice(-300).join("\n");if(atEnd)pre.scrollTop=pre.scrollHeight;
  const u=job.usage;el.querySelector(".wfpu").textContent=job.fix||(u?`${fk(u.input_tokens+u.cache_read_input_tokens+u.cache_creation_input_tokens)} tokens in, ${fk(u.output_tokens)} out${u.cost_usd?", $"+u.cost_usd.toFixed(2):""}${u.turns?", "+plural(u.turns,"turn"):""}`:"")}
 /* one poll at a time: a newer tick (Stop, another start) replaces the one that waits. A failed status call is tried again */
 async function tick(){const my=++seq;clearTimeout(timer);timer=null;const r=await OA.call("workflow.job_status",{since:next});if(my!==seq)return;
  if(r.error){if(job&&job.state!=="running")return;if(++miss<=30)timer=setTimeout(tick,Math.min(1000*miss,10000));else{miss=0;if(job)OA.toast("The job's state can't be read: "+r.error,"error")}return}
  miss=0;if(!r.job)return;
  const was=job&&job.state;job=Object.assign({},r.job,{seconds:r.seconds});if(r.lines&&r.lines.length)lines=lines.concat(r.lines).slice(-1000);next=r.next||next;paint();
  if(r.running){timer=setTimeout(tick,1000);return}timer=null;
  if(was==="running"||was==null&&job.ended&&Date.now()/1000-job.ended<5){const ok=job.state==="done";OA.toast(`Claude job ${ok?"finished":job.state}: ${job.title}${job.chapter?" (chapter "+job.chapter+")":""}`,ok?"ok":job.state==="stopped"?"warn":"error");
   ["Claude","Pipeline","Today"].forEach(v=>OA.invalidate(v));
   if(job.edit&&OA.reloadSoon)OA.reloadSoon() /* the job may have written chapters or facts: read the book again (page/85-edit.js) */}}
 return{start(j){job=Object.assign({},j,{seconds:0});lines=[];next=0;open=true;paint();if(timer)clearTimeout(timer);tick()},
  show(){if(job){open=true;paint()}else tick()},resume(){if(!timer)tick()},state:()=>job&&{...job,lines:lines.slice()}}})();

OA.jobs={show:panel.show,state:panel.state,prompt:openPrompt};
OA.view({name:"Pipeline",group:"Today",order:10,load:({book})=>OA.call("workflow.pipeline",{path:book}),render:pipeRender,after:pipeAfter});
OA.view({name:"Ask the book",group:"Today",order:20,render:askRender,after:askAfter});
OA.view({name:"Claude",group:"Today",order:30,load:claudeLoad,render:claudeRender,after:claudeAfter});
/* a job still running from before a page reload keeps its panel */
const resume=()=>OA.call("workflow.job_status",{since:0}).then(r=>{if(r&&r.running)panel.resume()});
if(document.readyState!=="loading"&&window.pywebview&&window.pywebview.api)resume();else window.addEventListener("pywebviewready",resume,{once:true});
})();
