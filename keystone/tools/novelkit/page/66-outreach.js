/* Readers and platforms (group H3): the follow-up of a reader comment (Stats, Feedback), the test-reader pack and sound
   files (Publish, Export), the schedule per site and the launch planner (Publish, Calendar). Actions: features/outreach.py.
   Nothing here posts, signs in or opens a site. Everything readers wrote goes through esc(). */
(function(){
"use strict";
const esc=OA.esc;
const ST={};const st=k=>{const key=(OA.cur()||"")+"|"+k;return ST[key]||(ST[key]={})};
const plural=(n,w)=>`${(+n||0).toLocaleString("en-US")} ${w}${+n===1?"":"s"}`;
function fail(r){if(r&&r.error){OA.toast(r.error,"error");return true}return false}
async function copy(text){try{await navigator.clipboard.writeText(text);return true}catch(e){}
 try{const t=document.createElement("textarea");t.value=text;t.style.cssText="position:fixed;left:-9999px";document.body.appendChild(t);t.select();const ok=document.execCommand("copy");t.remove();return ok}catch(e){return false}}
/* a button that is working ignores further clicks and says what it does */
async function busy(b,label,f){if(!b||b.disabled)return;const was=b.textContent;b.disabled=true;if(label)b.textContent=label;try{return await f()}finally{b.disabled=false;b.textContent=was}}

/* ------------------------------------------------------------------ comment follow-up (S32) */
const STATE={todo:"To answer",answered:"Answered",fixed:"Fixed",leave:"Leave it"};
const fb=()=>{const s=st("fb");if(!s.state)s.state="all";return s};
const OR=OA.outreach={
 shows:i=>fb().state==="all"||i.state===fb().state,
 states(items){return`<div class="oastbar or-states"><div class="seg2" id="orState">${["all",...Object.keys(STATE)].map(k=>`<button data-or-state="${k}" class="${fb().state===k?"on":""}">${k==="all"?"Any state":STATE[k]} <span class="mute">${k==="all"?items.length:items.filter(i=>i.state===k).length}</span></button>`).join("")}</div></div>`},
 row(i){const cut=i.draft.length>240?i.draft.slice(0,240)+"…":i.draft;
  return`${i.draft?`<div class="or-draft"><span class="mute">Your answer</span> ${esc(cut)}</div>`:""}<div class="oastbar or-row"><select class="oastsel or-set" data-or-id="${esc(i.id)}" aria-label="What to do with this comment">${Object.entries(STATE).map(([k,l])=>`<option value="${k}" ${i.state===k?"selected":""}>${l}</option>`).join("")}</select>
   <button class="pbtn" data-or-answer="${esc(i.id)}">${i.draft?"Edit answer":"Write an answer"}</button>${i.draft?`<button class="pbtn" data-or-copy="${esc(i.id)}">Copy answer</button>`:""}${i.cat==="typo"||i.noted?`<button class="pbtn" data-or-find="${esc(i.id)}">Find the line</button>`:""}
   ${i.noted?`<button class="pbtn" data-or-open="${+i.noted}">Note in chapter ${+i.noted}</button>`:""}</div>`},
 after(root,d,book){const by=id=>d.items.find(i=>i.id===id),again=()=>OA.invalidate("Feedback");
  const send=async(a,args)=>{const r=await OA.call("outreach."+a,Object.assign({book},args));return fail(r)?null:r};
  root.querySelectorAll("[data-or-state]").forEach(b=>b.onclick=()=>{fb().state=b.dataset.orState;again()});
  root.querySelectorAll(".or-set").forEach(s=>s.onchange=async()=>{await send("comment_state",{id:s.dataset.orId,state:s.value});again()});
  root.querySelectorAll("[data-or-open]").forEach(b=>b.onclick=()=>OA.readerAt(book,+b.dataset.orOpen));
  root.querySelectorAll("[data-or-copy]").forEach(b=>b.onclick=async()=>{const ok=await copy(by(b.dataset.orCopy).draft);OA.toast(ok?"Copied. Paste it on the site yourself.":"Could not copy",ok?"ok":"error")});
  root.querySelectorAll("[data-or-answer]").forEach(b=>b.onclick=()=>answer(by(b.dataset.orAnswer),send,again));
  root.querySelectorAll("[data-or-find]").forEach(b=>b.onclick=()=>findLine(by(b.dataset.orFind),send,again,book))}};
function answer(i,send,again){
 const m=OA.modal(`<div class="oastct or-quote">${esc(i.text)}</div><label class="oastlab" for="orAnsT">Your answer</label><textarea class="oastta" id="orAnsT" rows="7" maxlength="8000">${esc(i.draft)}</textarea>
  <p class="mute">The app sends nothing. Copy the answer and paste it on the site yourself.</p><div class="oabtns"><button class="pbtn" id="orAnsS">Save</button><button class="pbtn pri" id="orAnsC">Copy and mark as answered</button></div>`,{title:i.author?"Answer to "+i.author:"Answer",wide:true});
 const q=s=>m.el.querySelector(s),text=()=>q("#orAnsT").value;
 q("#orAnsS").onclick=()=>busy(q("#orAnsS"),"Saving…",async()=>{if(!await send("comment_draft",{id:i.id,text:text()}))return;m.close("ok");OA.toast("Answer saved","ok");again()});
 q("#orAnsC").onclick=()=>busy(q("#orAnsC"),"Copying…",async()=>{if(!text().trim()){OA.toast("Write an answer first","warn");return}
  const ok=await copy(text().trim());if(!await send("comment_draft",{id:i.id,text:text(),state:ok?"answered":null}))return;
  if(!ok){OA.toast("The answer is saved, but it could not be copied. Select the text and copy it yourself.","error");return}m.close("ok");OA.toast("Copied. Paste it on the site yourself.","ok");again()})}
function findLine(i,send,again,book){
 const m=OA.modal(`<div class="oastct or-quote">${esc(i.text)}</div><div class="oastbar or-find"><input type="text" class="oastin" id="orFindQ" maxlength="200" aria-label="Words to look for" placeholder="Words to look for"><button class="pbtn pri" id="orFindGo">Look</button><span id="orFindMore"></span></div><div id="orFindOut" class="or-hits"><p class="mute">Looking…</p></div>`,{title:"Find the line",wide:true,quick:true});
 const q=s=>m.el.querySelector(s);let all=false,seq=0;
 const look=async words=>{const my=++seq;q("#orFindOut").innerHTML='<p class="mute">Looking…</p>';const r=await send("comment_find",{id:i.id,q:words,all});if(my!==seq||!q("#orFindOut"))return;
  if(!r){q("#orFindOut").innerHTML="";return}if(!words)q("#orFindQ").value=r.q;
  const where=r.chapters.length&&!r.all?`chapter${r.chapters.length===1?"":"s"} ${r.chapters.join(", ")}`:`all ${plural(r.written,"written chapter")}`;
  q("#orFindMore").innerHTML=r.terms.filter(t=>t!==r.q).map(t=>`<button class="pbtn" data-or-term="${esc(t)}">${esc(t)}</button>`).join(" ")+(r.named.length&&!r.all?' <button class="pbtn" id="orFindAll">Look in all chapters</button>':"");
  q("#orFindOut").innerHTML=r.total?`<p class="mute">${plural(r.total,"place")} in ${where}${r.total>r.hits.length?`, the first ${r.hits.length} shown`:""}.</p>`+r.hits.map((h,k)=>`<div class="or-hit"><span><b>Chapter ${h.ch}</b> ${esc(h.pre)}<mark>${esc(h.hit)}</mark>${esc(h.post)}</span><button class="pbtn" data-or-put="${k}">Make a note here</button></div>`).join("")
   :`<p class="mute">${r.q?`"${esc(r.q)}" is not in ${where}.`:"The comment does not quote any words. Type a few words from the line."}</p>`;
  const a=q("#orFindAll");if(a)a.onclick=()=>{all=true;look(q("#orFindQ").value.trim())};
  m.el.querySelectorAll("[data-or-term]").forEach(b=>b.onclick=()=>{q("#orFindQ").value=b.dataset.orTerm;look(b.dataset.orTerm)});
  m.el.querySelectorAll("[data-or-put]").forEach(b=>b.onclick=()=>busy(b,"Saving…",async()=>{const h=r.hits[+b.dataset.orPut];if(!await send("comment_note",{id:i.id,chapter:h.ch,start:h.s,end:h.e,quote:h.quote}))return;
   m.close("ok");OA.toast(`Note made in chapter ${h.ch}. Find it in Read, Notes.`,"ok");OA.invalidate("Notes");again()}))};
 q("#orFindGo").onclick=()=>look(q("#orFindQ").value.trim());q("#orFindQ").onkeydown=e=>{if(e.key==="Enter")q("#orFindGo").click()};look("")}

/* ------------------------------------------------------------------ test-reader pack (S29), Publish > Export */
const card=(title,body,span)=>`<section class="card span${span||6} m12"><div class="chead"><h3>${esc(title)}</h3></div>${body}</section>`;
const note=t=>`<p class="mute pbnote">${t}</p>`;
const redraw=()=>{try{render()}catch(e){console.error(e)}};
const size=b=>b>=1048576?(b/1048576).toFixed(1)+" MB":Math.max(1,Math.round(b/1024))+" kB";
const chapters=p=>p.chapters===1?"chapter "+p.first:`${plural(p.chapters,"chapter")}, ${p.first} to ${p.last}`;
function packHtml(d){const s=st("pack"),ps=d.packs||[];
 const rows=ps.slice(0,30).map(p=>`<div class="pbitem"><div class="or-line"><span><b>${esc(p.to||"No name")}</b> <span class="mute">${chapters(p)}, made ${esc(OA.when(p.made))}, ${esc(p.file)}</span></span><button class="pbtn" data-or-forget="${esc(p.id)}">Take off the list</button></div>
  ${p.readers.map(r=>`<div class="or-back"><b>${esc(r.name)}</b> <span class="mute">${plural(r.notes,"note")}, last added ${esc(OA.when(r.at))}</span>${r.ratings.map(x=>`<div class="or-rate"><span class="pbchip">Chapter ${x.ch}${x.stars?`: ${x.stars} of 5`:""}</span> ${esc(x.text)}</div>`).join("")}</div>`).join("")||'<div class="mute pbsmall">No notes came back yet.</div>'}</div>`).join("");
 return card("For a test reader",`${note("Makes one file with the chapters ticked above. It opens in any browser, on a phone too, and works without the internet. Your reader marks lines, writes notes and rates chapters, then sends a small notes file back to you.")}
  <div class="pbrow"><input type="text" id="orPackTo" class="pbwide" maxlength="80" aria-label="Name of the reader" placeholder="Name of the reader (optional)" value="${esc(s.to||"")}"></div>
  <textarea id="orPackHi" class="pbarea" maxlength="2000" aria-label="A few words to the reader" placeholder="A few words to the reader (optional). They stand at the top of the page.">${esc(s.hi||"")}</textarea>
  <div class="pbrow"><button class="pbtn pri" id="orPackGo">Make the file</button></div><div id="orPackOut" class="pbmsg ${s.kind||""}">${s.out||""}</div>
  ${note("Only the text and titles of those chapters, the name and your words go into the file. You send it yourself.")}`,6)
 +card("Notes that came back",`<div class="pbrow"><button class="pbtn pri" id="orBackGo">Add a notes file</button><input type="file" id="orBackF" accept=".json" aria-label="Notes file from a test reader" hidden></div><div id="orBackOut" class="pbmsg ${s.bkind||""}">${s.bout||""}</div>
  ${rows?`<div class="pbscroll">${rows}</div>`:'<div class="empty">No files made for test readers yet. Each one you make is listed here with the notes and ratings that come back.</div>'}${ps.length>30?note("Showing the newest 30 of "+ps.length+"."):""}
  ${note("The notes land on their lines in Read, Notes, with the reader's name. Adding the same file again adds only what is new.")}`,6)}
function packAfter(root,d,picked){const s=st("pack"),$=q=>root.querySelector(q),book=OA.cur(),go=$("#orPackGo");if(!go)return;
 $("#orPackTo").oninput=e=>{s.to=e.target.value};$("#orPackHi").oninput=e=>{s.hi=e.target.value};
 go.onclick=()=>busy(go,"Making the file…",async()=>{const chs=picked();if(!chs.length){OA.toast("Tick at least one chapter above","warn");return}
  const f=root.querySelector("#pbExFolder"),r=await OA.call("outreach.pack_make",{book,chapters:chs,to:s.to||"",hello:s.hi||"",folder:f?f.value:"",n:OA.n()});if(fail(r))return;d.packs=r.packs;
  s.kind=r.marks_left.length?"warn":"ok";s.out=`Saved <b>${esc(r.name)}</b> (${size(r.bytes)}) to <code>${esc(r.folder)}</code>. Send it to your reader yourself.${r.marks_left.length?`<br>Chapter ${r.marks_left.join(", ")} still ${r.marks_left.length===1?"has":"have"} a note to yourself in the text (see Checklist). The reader will see it.`:""}`;if(OA.cur()===book&&OA.tab()==="Export")redraw()});
 const inp=$("#orBackF"),back=$("#orBackGo");back.onclick=()=>inp.click();
 inp.onchange=()=>busy(back,"Reading…",async()=>{const f=inp.files[0];if(!f)return;inp.value="";if(f.size>4*1048576){OA.toast("That file is too big to be a notes file","error");return}
  const r=await OA.call("outreach.pack_import",{book,text:await f.text()});if(r.error){s.bkind="bad";s.bout=esc(r.error)}else{d.packs=r.packs;OA.invalidate("Notes");
   const bits=[r.added||!r.updated?plural(r.added,"new note"):"",r.updated?plural(r.updated,"changed note"):"",r.rated?plural(r.rated,"rated chapter"):""].filter(Boolean).join(", ");
   s.bkind=r.lost||r.skipped?"warn":"ok";s.bout=`From <b>${esc(r.name)}</b>: ${bits}.${r.same?` ${plural(r.same,"note")} you already had.`:""}${r.lost?` ${plural(r.lost,"note")} could not be put on a line because the text changed; Notes shows the old words.`:""}${r.skipped?` ${plural(r.skipped,"note")} left out: the chapter is gone or the note marks no words.`:""}`}
  if(OA.cur()===book&&OA.tab()==="Export")redraw()});
 root.querySelectorAll("[data-or-forget]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Take this file off the list? Notes that already came back stay. New notes for it can no longer be added.",{ok:"Take off the list",danger:true}))return;
  const r=await OA.call("outreach.pack_forget",{book,id:b.dataset.orForget});if(fail(r))return;d.packs=r.packs;redraw()})}

/* a save was refused: the fields that cannot be right (else all of them) show the saved value again and what was typed is
   dropped. reset(ids, all) puts the saved values back into the view's own state. */
OR.back=(ids,reset)=>{const el=i=>document.getElementById(i),has=ids.filter(el);
 let bad=has.filter(i=>!el(i).validity.valid);if(!bad.length)bad=has.filter(i=>el(i).type==="number"&&el(i).value==="");
 const go=bad.length?bad:has;go.forEach(i=>OA.forget(i));reset(go,!bad.length);redraw();plain(go)};
/* a redraw with the same HTML keeps the page as it is, with what was typed: put the drawn values back */
const plain=OR.plain=ids=>ids.forEach(i=>{const e=document.getElementById(i);if(e)e.value=e.defaultValue});

/* ------------------------------------------------------------------ one schedule per site (S26), Publish > Calendar */
const HUES=["blue","orange","teal","purple","pink","green"];
const hue=(d,key)=>`style="--or-c:var(--${HUES[Math.max(0,d.sites.findIndex(x=>x.key===key))%HUES.length]})"`;
OR.sitePick=d=>`<div class="seg2 or-sites">${d.sites.map(x=>`<button data-or-site="${esc(x.key)}" class="${x.key===d.site?"on":""}"><i class="or-dot" ${hue(d,x.key)}></i>${esc(x.name)}</button>`).join("")}</div>`;
/* the line under the schedule form: which sites follow it, and the way to set one apart */
OR.siteSwitch=d=>{const ls=(d.links||[]).filter(x=>d.site?x.key===d.site:!x.apart);if(!ls.length)return"";
 return`<div class="pbrow">${ls.map(x=>`<button class="pbtn" data-or-apart="${esc(x.key)}">${x.apart?"Use the shared schedule again":`Give ${esc(x.name)} its own schedule`}</button>`).join("")}</div>`};
OR.sitesHtml=d=>{if(!d.sites||!d.sites.length)return"";
 const rows=d.sites.map(x=>`<tr><td><i class="or-dot" ${hue(d,x.key)}></i>${esc(x.name)}</td><td>${x.slots.length?`Chapter ${x.slots[0].chapters.join(", ")} on ${esc(x.slots[0].weekday)} ${esc(OA.when(x.slots[0].date+" "+x.slots[0].time))}`:'<span class="mute">'+(x.scheduled?"nothing ready":"no schedule yet")+"</span>"}</td><td>${plural(x.reserve,"chapter")}</td><td>${x.runs_out?`${esc(x.runs_out)} <span class="mute">in ${plural(x.days_left,"day")}</span>`:"-"}${x.warn?' <span class="pbchip bad">low</span>':""}</td></tr>`).join("");
 const days={};d.sites.forEach(x=>x.slots.forEach(s=>{(days[s.date]=days[s.date]||{wd:s.weekday,l:[]}).l.push([s.time,x,s])}));
 const list=Object.keys(days).sort().slice(0,14).map(k=>`<div class="or-day"><span class="or-date">${esc(days[k].wd)} ${esc(k)}</span><span>${days[k].l.sort((a,b)=>a[0]<b[0]?-1:1).map(([t,x,s])=>`<span class="or-slot" ${hue(d,x.key)} data-tip="${esc(x.name)}">${esc(OA.when(s.date+" "+t).slice(11))} Chapter ${s.chapters.join(", ")}</span>`).join("")}</span></div>`).join("");
 return card("All sites",`<div class="sheet"><table><tr><th>Site</th><th>Next release</th><th>Reserve</th><th>Runs out</th></tr>${rows}</table></div>${list?`<div class="or-days">${list}</div>`:""}
  <div class="or-pick"><span class="mute">Show below:</span>${OR.sitePick(d)}</div>`,12)};
OR.sitesAfter=(root,d,s)=>{const swap=async(a,args)=>{const r=await OA.call(a,{book:OA.cur(),n:OA.n(),...args});if(fail(r))return;
  ["pbCPer","pbCTime","pbCWarn","pbCFirst","pbCAhead","pbMUp"].forEach(i=>OA.forget(i));for(const k in d)if(k!=="launch")delete d[k];Object.assign(d,r);s.site=d.site;s.days=null;OA.invalidate("Release");redraw()};
 root.querySelectorAll("[data-or-site]").forEach(b=>b.onclick=()=>swap("pub.cal_get",{site:b.dataset.orSite}));
 root.querySelectorAll("[data-or-apart]").forEach(b=>b.onclick=()=>busy(b,"Changing…",async()=>{const x=d.links.find(l=>l.key===b.dataset.orApart);
  if(x.apart&&!await OA.confirm(`${x.name} follows the shared schedule again. Its own days and marks are not used any more, but they come back if you set it apart again.`,{ok:"Use the shared schedule"}))return;
  await swap("pub.cal_site",{site:x.key,apart:!x.apart})}))};

/* ------------------------------------------------------------------ launch planner (F25), Publish > Calendar > Launch */
OR.side=()=>st("cal").side||"plan";
OR.sideSeg=d=>{const l=d.launch&&d.launch.late,on=OR.side();return`<div class="span12"><div class="seg2" id="orSide"><button data-or-side="plan" class="${on==="plan"?"on":""}">Schedule</button><button data-or-side="launch" class="${on==="launch"?"on":""}">Launch${l?` <span class="mute">${l} late</span>`:""}</button></div></div>`};
const src=h=>`<span class="mute">${esc(h.text)} From the research report on publishing sites${h.dated?", "+esc(h.dated):""}.</span>`;
OR.launchHtml=d=>{const L=d.launch||{};if(L.error||!L.rows)return`<div class="ov pb">${OR.sideSeg(d)}${card("Launch",`<div class="pbmsg bad">${esc(L.error||"The launch plan could not be read.")}</div>`,12)}</div>`;
 const s=st("launch");if(s.date==null){s.date=L.date;s.sites=L.sites.slice();s.other=L.other;s.d1=L.day_one||"";s.pw=L.per_week||""}
 const H=k=>(L.hints[k]||[]).map(h=>`<div class="or-hint">${src(h)}</div>`).join("");
 const pick=(L.hints.day_one||[]).find(h=>h.value);
 const form=`<div class="pbrow"><label class="pblab">Launch date <input type="date" id="orLDate" value="${esc(s.date||"")}"></label>${[["webnovel","WebNovel"],["royalroad","Royal Road"]].map(([k,l])=>`<label class="pbck"><input type="checkbox" data-or-lsite="${k}" ${s.sites.includes(k)?"checked":""}> ${l}</label>`).join("")}<label class="pblab">Another site <input type="text" id="orLOther" maxlength="60" value="${esc(s.other||"")}"></label></div>
  <div class="pbrow"><label class="pblab">Chapters on the first day <input type="number" id="orLOne" min="1" max="500" value="${esc(s.d1)}"></label>${pick&&!s.d1?`<button class="pbtn" id="orLPick" data-v="${pick.value}">Use ${pick.value}</button>`:""}<label class="pblab">Chapters a week after that <input type="number" id="orLPace" min="1" max="140" value="${esc(s.pw)}"></label></div>
  ${H("day_one")}${H("per_week")}<div class="pbrow"><button class="pbtn pri" id="orLSave">${L.date?"Save":"Make the list"}</button>${L.date?'<button class="pbtn" id="orLClear">Delete the launch plan</button>':""}</div>`;
 let sum="";
 if(L.date){const w=L.days_left>0?`Launch in ${plural(L.days_left,"day")}.`:L.days_left===0?"Launch is today.":`Launched ${plural(-L.days_left,"day")} ago.`;
  sum=`<div class="pbmsg ${L.write?"warn":""}">${w} ${plural(L.written,"chapter")} written${L.need?`, ${L.need} needed for the first 30 days`:""}.${L.write?` ${plural(L.write.missing,"chapter")} missing: write ${L.write.per_week} a week until then.`:""}</div>`}
 const day=x=>x===0?"launch day":x<0?plural(-x,"day")+" before":plural(x,"day")+" after";
 const rows=L.rows.map(r=>`<div class="or-step ${r.done?"done":""}"><input type="checkbox" data-or-ldone="${esc(r.id)}" aria-label="Done: ${esc(r.text)}" ${r.done?"checked":""}><input type="date" id="orLd-${esc(r.id)}" data-or-ldate="${esc(r.id)}" aria-label="Date" value="${esc(r.date)}">
  <div class="or-what"><input type="text" id="orLt-${esc(r.id)}" data-or-ltext="${esc(r.id)}" aria-label="Step" maxlength="300" value="${esc(r.text)}"><div class="mute">${day(r.days)}${r.late?' <span class="pbchip bad">late</span>':""}${L.found[r.id]?" "+esc(L.found[r.id]):""}</div>${H(r.id)}</div><button class="pbtn" data-or-lrm="${esc(r.id)}">Remove</button></div>`).join("");
 const list=L.date?`${rows||'<div class="empty">Every step was removed.</div>'}<div class="pbrow or-new"><input type="date" id="orLNDate" aria-label="Date of your own step" value="${esc(L.date)}"><input type="text" id="orLNText" class="pbwide" maxlength="300" aria-label="Your own step" placeholder="Your own step"><button class="pbtn" id="orLAdd">Add</button></div>${L.hidden?`<div class="pbrow"><button class="pbtn" id="orLBack">Bring back ${plural(L.hidden,"removed step")}</button></div>`:""}`
  :'<div class="empty">Set the launch date and the sites, and you get a list with a date for each step, from four weeks before to 30 days after.</div>';
 return`<div class="ov pb">${OR.sideSeg(d)}${card("Launch",form+sum,12)}${card("Steps",list+note("The days are a suggestion; change any of them. Steps without a date of your own move along when you change the launch date. The app only reminds you: it posts nothing."),12)}</div>`};
OR.launchAfter=(root,d)=>{root.querySelectorAll("[data-or-side]").forEach(b=>b.onclick=()=>{st("cal").side=b.dataset.orSide;redraw()});
 if(OR.side()!=="launch")return false;const s=st("launch"),$=q=>root.querySelector(q),L=d.launch;if(!$("#orLSave"))return true;
 const put=async(a,args,ids)=>{const r=await OA.call("outreach."+a,{book:OA.cur(),...args}),bad=fail(r);(ids||[]).forEach(i=>OA.forget(i));if(!bad){d.launch=r;OA.invalidate("Today")}
  redraw();plain(ids||[]);if(bad)document.querySelectorAll("[data-or-ldone]").forEach(c=>{c.checked=c.defaultChecked});return!bad};
 const rd=()=>{s.date=$("#orLDate").value;s.other=$("#orLOther").value;s.d1=$("#orLOne").value;s.pw=$("#orLPace").value;s.sites=[...root.querySelectorAll("[data-or-lsite]")].filter(c=>c.checked).map(c=>c.dataset.orLsite)};
 root.querySelectorAll("#orLDate,#orLOther,#orLOne,#orLPace,[data-or-lsite]").forEach(e=>e.addEventListener("input",rd));
 const pk=$("#orLPick");if(pk)pk.onclick=()=>{rd();OA.forget("orLOne");s.d1=pk.dataset.v;redraw()};
 $("#orLSave").onclick=e=>busy(e.currentTarget,"Saving…",async()=>{rd();if(!s.sites.length&&!String(s.other||"").trim()){OA.toast("Pick at least one site first","warn");return}   /* what is filled in stays */
  const r=await OA.call("outreach.launch_set",{book:OA.cur(),date:s.date,sites:s.sites,other:s.other,day_one:+s.d1||0,per_week:+s.pw||0});
  if(fail(r)){const v={orLDate:["date",L.date],orLOther:["other",L.other],orLOne:["d1",L.day_one||""],orLPace:["pw",L.per_week||""]};OR.back(Object.keys(v),(ids,all)=>{ids.forEach(i=>{s[v[i][0]]=v[i][1]});if(all)s.sites=L.sites.slice()});return}
  ["orLDate","orLOther","orLOne","orLPace"].forEach(i=>OA.forget(i));d.launch=r;OA.invalidate("Today");redraw();OA.toast("Launch plan saved","ok")});
 const cl=$("#orLClear");if(cl)cl.onclick=async()=>{if(!await OA.confirm("Delete the launch plan with its ticks and your own steps?",{ok:"Delete",danger:true}))return;s.date=null;await put("launch_clear",{},["orLDate","orLOther","orLOne","orLPace"])};
 const each=(q,f)=>root.querySelectorAll(q).forEach(e=>f(e));
 each("[data-or-ldone]",e=>e.onchange=()=>put("launch_item",{id:e.dataset.orLdone,done:e.checked}));
 each("[data-or-ldate]",e=>e.onchange=()=>put("launch_item",{id:e.dataset.orLdate,date:e.value},[e.id]));
 each("[data-or-ltext]",e=>e.onchange=()=>put("launch_item",{id:e.dataset.orLtext,text:e.value},[e.id]));
 each("[data-or-lrm]",e=>e.onclick=()=>put("launch_remove",{id:e.dataset.orLrm}));
 /* a refused step of your own stays on screen to be corrected, but is not remembered after you leave */
 const ad=$("#orLAdd");if(ad)ad.onclick=()=>busy(ad,"Adding…",async()=>{const r=await OA.call("outreach.launch_add",{book:OA.cur(),text:$("#orLNText").value,date:$("#orLNDate").value});["orLNText","orLNDate"].forEach(i=>OA.forget(i));if(fail(r))return;d.launch=r;OA.invalidate("Today");redraw();plain(["orLNText","orLNDate"])});
 const ba=$("#orLBack");if(ba)ba.onclick=()=>put("launch_remove",{back:true});
 return true};

/* ------------------------------------------------------------------ sound files (F24), Publish > Export */
const SND={v:null,job:{state:"idle"},voice:"",rate:"1",t:0};
OR.soundLoad=async()=>{const r=await OA.call("outreach.sound_state",{});if(!r.error)SND.job=r};
const mins=s=>s<90?plural(Math.round(s),"second"):plural(Math.round(s/60),"minute");
const jobLine=j=>`Reading chapter ${j.chapter}, ${j.part} % (${j.done} of ${j.total} ${j.total===1?"file":"files"} done)`;
function jobHtml(){const j=SND.job;if(j.state==="idle")return"";const files=(j.files||[]).map(f=>`<div>${esc(f.name)} <span class="mute">${mins(f.seconds)}, ${size(f.bytes)}</span></div>`).join("");
 const head=j.state==="running"?"":j.state==="done"?`<div class="pbmsg ok">${plural(j.done,"sound file")} saved in <code>${esc(j.folder)}</code></div>`:j.state==="stopped"?`<div class="pbmsg warn">Stopped. ${j.done?plural(j.done,"finished file")+" kept.":"No file was made."}</div>`:`<div class="pbmsg bad">${esc(j.error)}${j.done?" "+plural(j.done,"finished file")+" kept.":""}</div>`;
 return head+(files?`<div class="or-files">${files}</div>`:"")}
function soundHtml(){const v=SND.v,run=SND.job.state==="running";
 const top=run?`<div class="pbrow"><b id="orSndP">${esc(jobLine(SND.job))}</b><button class="pbtn" id="orSndStop">Stop</button></div><div class="or-bar"><i id="orSndB" style="width:${SND.job.part}%"></i></div>`
  :!v?'<div class="pbrow"><button class="pbtn" id="orSndV">Show the voices on this PC</button></div>'
  :v.voices.length?`<div class="pbrow"><select id="orSndVoice" aria-label="Voice">${v.voices.map(x=>`<option value="${esc(x.id)}" ${x.id===SND.voice?"selected":""}>${esc(x.name)} (${esc(x.lang)})</option>`).join("")}</select>
   <select id="orSndRate" aria-label="Speed">${[["0.8","Slow"],["0.9","A little slower"],["1","Normal speed"],["1.1","A little faster"],["1.25","Fast"]].map(([k,l])=>`<option value="${k}" ${k===SND.rate?"selected":""}>${l}</option>`).join("")}</select><button class="pbtn pri" id="orSndGo">Make sound files</button></div><div class="mute pbsmall" id="orSndSize"></div>`
  :`<div class="empty">${esc(v.empty||"No voice was found on this PC.")}</div><div class="pbrow"><button class="pbtn" id="orSndV">Look again</button></div>`;
 return card("Sound files",`${note("One file for each chapter ticked above, read by a voice that Windows has. Nothing is played and nothing leaves this PC.")}${top}<div id="orSndOut">${jobHtml()}</div>`,12)}
function soundAfter(root,d,picked){const $=q=>root.querySelector(q),show=()=>{if(OA.tab()==="Export")redraw()};
 const vb=$("#orSndV");if(vb)vb.onclick=()=>busy(vb,"Looking for voices, about ten seconds…",async()=>{const r=await OA.call("outreach.sound_voices",{});if(fail(r))return;SND.v=r;if(!SND.voice&&r.voices[0])SND.voice=r.voices[0].id;show()});
 const words={};(d.chapters||[]).forEach(c=>{words[c.n]=c.words});
 const est=()=>{const e=$("#orSndSize");if(!e)return;const chs=picked(),w=chs.reduce((a,c)=>a+(words[c]||0),0),sec=w/2.6/+SND.rate,mb=sec*(SND.v.m4a?12000:32000);
  e.textContent=chs.length?`About ${mins(sec)} of sound, ${size(mb)} as ${SND.v.m4a?"M4A":"WAV (Windows cannot make the smaller M4A here)"}.`:"Tick the chapters above first."};
 OR.picked=est;est();
 const sv=$("#orSndVoice"),sr=$("#orSndRate");if(sv){sv.onchange=()=>{SND.voice=sv.value};sr.onchange=()=>{SND.rate=sr.value;est()}}
 const go=$("#orSndGo");if(go)go.onclick=()=>busy(go,"Starting…",async()=>{const chs=picked();if(!chs.length){OA.toast("Tick at least one chapter above","warn");return}
  const f=$("#pbExFolder"),r=await OA.call("outreach.sound_start",{book:OA.cur(),chapters:chs,voice:SND.voice,rate:+SND.rate,folder:f?f.value:"",n:OA.n()});if(fail(r))return;SND.job=r;show()});
 const sb=$("#orSndStop");if(sb)sb.onclick=()=>busy(sb,"Stopping…",async()=>{const r=await OA.call("outreach.sound_stop",{});if(!fail(r))SND.job=r;show()});
 if(SND.job.state==="running"&&!SND.t)SND.t=setInterval(async()=>{const r=await OA.call("outreach.sound_state",{});if(r.error)return;const was=SND.job;SND.job=r;
  if(r.state!=="running"){clearInterval(SND.t);SND.t=0;if(was.state==="running"&&r.state!=="stopped")OA.toast(r.state==="done"?"Sound files are ready":"The sound files stopped: see Export",r.state==="done"?"ok":"error");show();return}
  if(OA.tab()!=="Export")return;const p=document.getElementById("orSndP"),b=document.getElementById("orSndB"),o=document.getElementById("orSndOut");if(p){p.textContent=jobLine(r);b.style.width=r.part+"%"}if(o&&r.done!==was.done)o.innerHTML=jobHtml()},1000)}

OR.picked=()=>{}; /* the ticked chapters changed (60-publish.js calls it) */
OR.exportHtml=d=>packHtml(d)+soundHtml();
OR.exportAfter=(root,d,picked)=>{packAfter(root,d,picked);soundAfter(root,d,picked)};
})();
