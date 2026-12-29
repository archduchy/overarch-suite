/* Today (feature 30): the opening screen for writing. Per novel: last chapter, the step the chapter loop is at, what
   needs you, the next release and words against the goal. All of it is worked out from files by workflow.today
   (features/workflow.py); notes, calendar and goals come from other packages' files when they exist. */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk;
const STEP={plan:"Plan",brief:"Brief",write:"Write",pick:"Pick a draft",audit:"Audit",check:"Check",ingest:"Ingest"};

function goal(b){const g=b.goal||{},w=b.words||{};
 const bar=(have,want,label)=>{const pct=want?Math.min(100,Math.round(have/want*100)):0;
  return`<div class="wfgoal"><div class="wfgl"><span>${esc(label)}</span><b>${fk(have)}</b><span class="mute"> / ${fk(want)} words</span></div><div class="wfbar"><span style="width:${pct}%"></span></div></div>`};
 let h="";if(g.daily)h+=bar(w.today||0,g.daily,"Today");if(g.weekly)h+=bar(w.week||0,g.weekly,"This week");
 for(const m of (g.items||[]))h+=`<div class="wfgoal"><div class="wfgl"><span>${esc(m.label)}</span><b>${fk(m.have)}</b><span class="mute"> / ${fk(m.want)} ${m.metric==="chapters"?"chapters":"words"}</span></div><div class="wfbar"><span style="width:${m.want?Math.min(100,Math.round(m.have/m.want*100)):0}%"></span></div>${m.per_day?`<p class="mute wfsmall">About ${fk(m.per_day)} ${m.metric==="chapters"?"chapters":"words"} a day for the ${+m.days_left===1?"day":+m.days_left+" days"} left.</p>`:""}</div>`;
 if(!h)h=`<p class="mute wfsmall">No word goal yet. Set a daily goal in Settings${OA.views().some(v=>v.name==="Stats")?" or Stats":""}. Words so far today: <b>${fk(w.today||0)}</b>, this week: <b>${fk(w.week||0)}</b>.</p>`;
 return h+`<p class="mute wfsmall">Estimate: words in chapter files saved on that day.</p>`}

function release(b){const r=b.release;
 if(r)return`<div class="wfrel"><b>${esc(r.date)}</b>${r.time?esc(OA.when(r.date+" "+r.time).slice(10)):""} ${r.ch!=null?(r.chapters&&r.chapters.length>1?"Chapters "+r.chapters.map(Number).join(", "):"Chapter "+(+r.ch)):""}${r.title?" &middot; "+esc(r.title):""}${r.platform?` <span class="mute">${esc(r.platform)}</span>`:""}</div>`;
 return`<p class="mute wfsmall">${b.has_calendar?"No release planned ahead.":"No release calendar yet. Plan releases in Publish."}</p>`}

function card(b){
 const last=b.last?`<div class="wflast"><span class="mute">Last chapter</span> <b class="clkb" data-wf-book="${esc(b.path)}" data-wf-ch="${+b.last.n}">${+b.last.n}${b.last.title?" &middot; "+esc(b.last.title):""}</b> <span class="mute">${fk(b.last.words)} words</span></div>`:'<div class="wflast mute">No chapters yet.</div>';
 const at=b.at?`<div class="wfat"><span class="wfstep">${esc(STEP[b.at.step]||b.at.step)}</span> ${esc(b.at.text)}</div>`:"";
 const needs=b.needs.length?`<div class="wfneeds">${b.needs.map(x=>`<button class="pbtn wfneed wf-${esc(x.kind)}" data-wf-book="${esc(b.path)}" data-wf-view="${esc(x.view)}"${x.ch!=null?` data-wf-ch="${+x.ch}"`:""}>${esc(x.text)}</button>`).join("")}</div>`
  :'<p class="mute wfsmall">Nothing waiting on you here.</p>';
 return`<section class="card span6 m12 wfbook"><div class="chead"><h3>${esc(b.title)}</h3><button class="pbtn" data-wf-book="${esc(b.path)}" data-wf-view="Pipeline">Pipeline</button></div>
 ${last}${at}<h4 class="wfh">Needs you</h4>${needs}<div class="wfcols"><div><h4 class="wfh">Next release</h4>${release(b)}</div><div><h4 class="wfh">Words</h4>${goal(b)}</div></div></section>`}

function render(n,d){
 const books=d.books||[];
 const job=d.job&&d.job.state==="running"?`<section class="card span12 m12 wfjobline"><b>Claude is working:</b> ${esc(d.job.title||"")} <span class="mute">${esc(d.job.slug||"")}${d.job.chapter?" &middot; chapter "+(+d.job.chapter):""}</span> <button class="pbtn" data-wf-open-job="1">Show</button></section>`:"";
 const probs=(d.problems||[]).map(p=>`<section class="card span12 m12 wfprob"><b>Could not read ${esc(p.label||p.path)}</b><p class="mute">${esc(p.error)}</p></section>`).join("");
 if(!books.length&&!probs)return`<div class="empty">No novels yet. A novel appears here once it has a folder in <code>books/</code>.</div>`;
 return`<div class="ov wftoday"><section class="card span12 m12 wfhead"><h2>Today</h2><span class="mute">${esc(d.today||"")} &middot; ${books.length} novel${books.length===1?"":"s"}</span></section>${job}${books.map(card).join("")}${probs}</div>`}

function after(root){
 root.querySelectorAll("[data-wf-book]").forEach(el=>el.onclick=()=>{const book=el.dataset.wfBook,ch=el.dataset.wfCh!=null?+el.dataset.wfCh:null;
  let v=el.dataset.wfView||"Chapters";if(!OA.views().some(x=>x.name===v))v=OA.views().some(x=>x.name==="Pipeline")?"Pipeline":"Overview";
  OA.go(v,{book,ch:el.classList.contains("clkb")||v==="Chapters"?ch:null})});
 const j=root.querySelector("[data-wf-open-job]");if(j)j.onclick=()=>{if(OA.jobs)OA.jobs.show()}}

OA.view({name:"Today",group:"Today",global:true,order:0,load:()=>OA.call("workflow.today"),render,after});
})();
