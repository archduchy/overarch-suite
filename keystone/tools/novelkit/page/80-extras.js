/* Extras (package G): New novel wizard, command palette (Ctrl+Shift+K), Focus timer and daily goal, reminder, Year in
   review. Actions: features/extras.py. Nothing here runs in the background after the app closes: the timer and the
   reminder check are page timers, so they live only while the window is open. */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk;
const card=(title,body,span,head)=>`<section class="card span${span||6} m12 oaex"><div class="chead"><h3>${esc(title)}</h3>${head?`<div class="oaexbar">${head}</div>`:""}</div>${body}</section>`;
const empty=t=>`<div class="empty">${esc(t)}</div>`;
const pad=n=>String(n).padStart(2,"0");
const mmss=s=>pad(Math.floor(s/60))+":"+pad(s%60);
const bookSel=()=>document.getElementById("book");

/* ======================================================= 56 New novel wizard */
const W={form:null,idea:null,file:false,touchedSlug:false,probs:[],busy:false};
async function loadWiz(){const r=await OA.call("extras.new_book_defaults",{idea:W.idea||null});
 if(r.error)return r;
 if(!W.form||W.fresh){W.form={title:r.title,slug:r.slug,genre:r.genre,pov:r.pov,tense:r.tense,words:r.words_per_chapter,tags:(r.tags||[]).join(", ")};W.touchedSlug=false;W.fresh=false}
 return r}
function wizRender(n,d){
 const f=W.form,o=(arr,v)=>arr.map(x=>`<option value="${esc(x)}" ${x===v?"selected":""}>${esc(x)}</option>`).join("");
 const row=(l,c,h)=>`<div class="oasrow"><div><div class="oaslab">${esc(l)}</div>${h?`<div class="mute oashint">${esc(h)}</div>`:""}</div><div class="oasctl">${c}</div></div>`;
 const idea=d.idea||W.idea;
 const ideaBox=idea?`<p class="note">Filled in from the idea ${idea.file?"<code>"+esc(idea.file)+"</code>":"you picked"}. The idea text is saved in the new book as <code>outline/idea.md</code>.</p>`:"";
 const form=ideaBox+row("Title",`<input type="text" class="oafield" id="oaxTitle" aria-label="Title" maxlength="120" value="${esc(f.title)}">`)
  +row("Folder name",`<input type="text" class="oafield" id="oaxSlug" aria-label="Folder name" maxlength="60" value="${esc(f.slug)}">`,"Lowercase letters, numbers and single dashes, like my-novel. It becomes books/<name> and cannot be changed later.")
  +row("Genre",`<input type="text" class="oafield" id="oaxGenre" aria-label="Genre" maxlength="60" value="${esc(f.genre)}" placeholder="for example LitRPG">`)
  +row("Tags",`<input type="text" class="oafield" id="oaxTags" aria-label="Tags, separated by commas" maxlength="200" value="${esc(f.tags)}" placeholder="comma separated">`,"Used to compare your novel with hot tags in Research.")
  +row("Point of view",`<select id="oaxPov" aria-label="Point of view" class="oafield">${o(d.povs,f.pov)}</select>`)
  +row("Tense",`<select id="oaxTense" aria-label="Tense" class="oafield">${o(d.tenses,f.tense)}</select>`)
  +row("Words per chapter",`<input type="number" class="oafield" id="oaxWords" aria-label="Words per chapter" min="300" max="5000" step="50" value="${+f.words||d.words_per_chapter}">`,d.guide);
 const probs=W.probs.length?`<div class="oaxprobs">${W.probs.map(p=>`<div>${esc(p)}</div>`).join("")}</div>`:"";
 const from=OA.bringIn&&!idea?`<div class="seg2 oaxfrom"><button data-oax-from="" class="${W.file?"":"on"}">Empty novel</button><button data-oax-from="file" class="${W.file?"on":""}">From a file</button></div>${W.file?OA.bringIn.html():""}`:"";
 return`<div class="ov oaset oaxv">${card("New novel",from+form+probs+`<div class="oaxbtns"><button class="pbtn pri" id="oaxCreate" ${W.busy?"disabled":""}>Create novel</button><button class="pbtn" id="oaxReset">Start over</button></div><p class="note">Nothing is created until you press Create novel.</p>`,12)}</div>`}
function readForm(root){const g=id=>root.querySelector(id);
 W.form={title:g("#oaxTitle").value,slug:g("#oaxSlug").value,genre:g("#oaxGenre").value,tags:g("#oaxTags").value,pov:g("#oaxPov").value,tense:g("#oaxTense").value,words:+g("#oaxWords").value||0};return W.form}
let chk=0,chkT=null;
function check(root){clearTimeout(chkT);chkT=setTimeout(async()=>{const my=++chk,f=readForm(root);
 const r=await OA.call("extras.new_book_check",{slug:f.slug,title:f.title,genre:f.genre,pov:f.pov,tense:f.tense,words_per_chapter:f.words});
 if(my!==chk||!root.isConnected)return;W.probs=r.problems||[];
 let box=root.querySelector(".oaxprobs");if(!W.probs.length){if(box)box.remove();return}
 if(!box){box=document.createElement("div");box.className="oaxprobs";root.querySelector(".oaxbtns").before(box)}
 box.innerHTML=W.probs.map(p=>`<div>${esc(p)}</div>`).join("")},250)}
const slugify=t=>String(t||"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,40).replace(/-+$/,"");
/* a fresh form on purpose: what was typed goes, also when the redraw has the same HTML and keeps the page */
function wipe(){if(OA.tab()!=="New novel")return;clearTimeout(chkT);chk++;OA.forget();document.querySelectorAll("#main input,#main select").forEach(e=>{if(e.tagName==="SELECT")e.selectedIndex=Math.max(0,[...e.options].findIndex(o=>o.defaultSelected));else e.value=e.defaultValue})}
function wizAfter(root){
 const t=root.querySelector("#oaxTitle"),s=root.querySelector("#oaxSlug");
 t.oninput=()=>{if(!W.touchedSlug){const v=slugify(t.value);s.value=v.length>=3?v:""}check(root)};
 s.oninput=()=>{W.touchedSlug=true;check(root)};
 root.querySelectorAll("input,select").forEach(e=>{if(e!==t&&e!==s){e.oninput=()=>check(root);e.onchange=()=>check(root)}});
 const file=W.file&&!!root.querySelector("#boIn");
 root.querySelectorAll("[data-oax-from]").forEach(b=>b.onclick=()=>{readForm(root);W.file=!!b.dataset.oaxFrom;OA.invalidate("New novel")});
 if(file)OA.bringIn.after(root);
 OA.q(root,"#oaxReset").onclick=()=>{if(OA.bringIn)OA.bringIn.clear();W.fresh=true;W.idea=null;W.probs=[];wipe();OA.invalidate("New novel")};
 OA.q(root,"#oaxCreate").onclick=async()=>{if(W.asking)return;W.asking=true;try{await create()}finally{W.asking=false}};
 const create=async()=>{const f=readForm(root);
  if(file&&!OA.bringIn.ready()){OA.toast("Read a file or a pasted text first","warn");return}
  const c=await OA.call("extras.new_book_check",{slug:f.slug,title:f.title,genre:f.genre,pov:f.pov,tense:f.tense,words_per_chapter:f.words});
  if(!c.ok){W.probs=c.problems||[];OA.invalidate("New novel");return}
  if(!await OA.confirm(file?OA.bringIn.sure(f):`Create "${f.title}" as the folder books/${f.slug}?`,{ok:"Create novel",title:"Create novel"}))return;
  const a={slug:f.slug,title:f.title,genre:f.genre,pov:f.pov,tense:f.tense,words_per_chapter:f.words,tags:f.tags.split(",").map(x=>x.trim()).filter(Boolean)},btn=root.querySelector("#oaxCreate");
  W.busy=true;btn.disabled=true;if(file)btn.textContent="Bringing it in…";
  const r=await(file?OA.bringIn.make(a):OA.call("extras.new_book",{...a,idea:W.idea||null}));W.busy=false;btn.disabled=false;btn.textContent="Create novel";
  if(r.error){W.probs=r.problems||[r.error];OA.toast(r.error,"error");OA.invalidate("New novel");return}
  OA.toast("Created "+f.title,"ok");if(file){OA.bringIn.clear();W.file=false}W.idea=null;W.fresh=true;W.probs=[];wipe();await openCreated(r.path,f.title)}}
async function openCreated(path,title){const rb=document.getElementById("refresh"),sel=bookSel();
 if(OA.reload)await OA.reload();else if(rb&&rb.onclick)await rb.onclick();
 if(sel&&[...sel.options].some(o=>o.value===path)){sel.value=path;sel.dispatchEvent(new Event("change"));OA.go("Overview");return}
 OA.toast(`"${title}" was made but is not in the book list yet. Press Refresh, then pick it at the top.`,"warn");OA.invalidate("New novel")}
OA.view({name:"New novel",group:"Plan",global:true,order:90,load:loadWiz,render:wizRender,after:wizAfter});
/* the Ideas view (or any module) calls OA.newBook({title, file, text, tags}) to open the wizard prefilled */
OA.newBook=function(idea){W.idea=idea&&typeof idea==="object"?{title:String(idea.title||""),file:String(idea.file||""),text:String(idea.text||""),tags:Array.isArray(idea.tags)?idea.tags:[]}:null;
 W.fresh=true;W.probs=[];if(W.idea)W.file=false;OA.invalidate("New novel");OA.go("New novel");wipe()};
try{OA.command({title:"New novel",keys:"",run:()=>OA.newBook(null)})}catch(e){console.error(e)}

/* ======================================================= 58 Command palette (Ctrl+Shift+K) */
/* The Ctrl+K explore bar is for story entities and has no hook for commands, so the palette is a separate window. */
/* a book is changed only once the open chapter may close (unsaved edits ask first) */
const leave=f=>Promise.resolve(OA.reader.leave?OA.reader.leave():true).then(ok=>{if(ok!==false)f()});
function palItems(){
 const out=[],seen=new Set();const add=(title,hint,run,kind)=>{const k=kind+"|"+title;if(seen.has(k))return;seen.add(k);out.push({title,hint,run,kind})};
 for(const c of OA.commands())add(c.title,c.keys||"",()=>{if(c.view)OA.go(c.view);else c.run()},"Command");
 for(const p of OA.prompts?OA.prompts.list():[])add("Prompt: "+p.name,"saved prompt",()=>OA.prompts.run(p.id),"Prompt");
 const sel=bookSel();if(sel)for(const o of sel.options)if(o.value&&o.value!=="__all__"&&o.value!==OA.cur())add("Open book: "+o.textContent,"book",()=>leave(()=>{sel.value=o.value;sel.dispatchEvent(new Event("change"))}),"Book");
 const b=OA.book();if(b&&b.chapters){const view=OA.views().some(v=>v.name==="Chapters")?"Chapters":OA.tab();
  const n=OA.n(),end=n>=+at.max; /* titles after the slider stay hidden, as in Search */
  for(const c of b.chapters)if((end||c.n<=n)&&(c.words||PL(c.n)))add("Chapter "+c.n+(c.title?": "+c.title:""),c.words?fk(c.words)+" words":"planned",()=>OA.go(view,{ch:c.n}),"Chapter")}
 return out}
function palMatch(items,q){q=q.trim().toLowerCase();if(!q)return items.slice(0,40);
 const m=/^(?:ch(?:apter)?\s*)?(\d{1,5})$/.exec(q);const words=q.split(/\s+/);
 const sc=it=>{const t=it.title.toLowerCase();if(m&&it.kind==="Chapter"&&new RegExp("^chapter "+m[1]+"\\b").test(t))return 0;
  if(!words.every(w=>t.includes(w)))return -1;return(t.startsWith(q)?1:t.includes(" "+q)?2:3)+(it.kind==="Chapter"?.5:0)};
 return items.map(it=>[sc(it),it]).filter(x=>x[0]>=0).sort((a,b)=>a[0]-b[0]).map(x=>x[1]).slice(0,40)}
function openPalette(){
 const items=palItems();let list=[],sel=0;
 const m=OA.modal(`<input type="text" class="oafield oapalq" id="oapalq" aria-label="Command or place to go to" placeholder="Go to a view, book or chapter, or run a command" autocomplete="off"><div class="oapall" id="oapall"></div><p class="mute oapalh">Up and down to choose, Enter to run, Escape to close.</p>`,{title:"Command palette",quick:true});
 const q=m.el.querySelector("#oapalq"),box=m.el.querySelector("#oapall");
 function paint(){list=palMatch(items,q.value);sel=Math.min(sel,Math.max(list.length-1,0));
  box.innerHTML=list.length?list.map((it,i)=>`<div class="oapali ${i===sel?"on":""}" data-i="${i}"><span class="oapalk">${esc(it.kind)}</span><span class="oapalt">${esc(it.title)}</span><span class="mute">${esc(it.hint)}</span></div>`).join(""):'<div class="empty">Nothing matches.</div>';
  const on=box.querySelector(".on");if(on&&on.scrollIntoView)on.scrollIntoView({block:"nearest"})}
 function run(i){const it=list[i];if(!it)return;m.close(null);setTimeout(()=>{try{it.run()}catch(e){OA.toast(it.title+": "+(e&&e.message||e),"error")}},0)}
 q.oninput=()=>{sel=0;paint()};
 q.onkeydown=e=>{if(e.key==="ArrowDown"){e.preventDefault();sel=Math.min(sel+1,list.length-1);paint()}else if(e.key==="ArrowUp"){e.preventDefault();sel=Math.max(sel-1,0);paint()}else if(e.key==="Enter"){e.preventDefault();run(sel)}};
 box.onclick=e=>{const r=e.target.closest("[data-i]");if(r)run(+r.dataset.i)};
 box.onmousemove=e=>{const r=e.target.closest("[data-i]");if(r&&+r.dataset.i!==sel){sel=+r.dataset.i;box.querySelectorAll(".oapali").forEach((x,i)=>x.classList.toggle("on",i===sel))}};
 paint();q.focus()}
OA.palette=openPalette;
try{OA.command({title:"Command palette",keys:"Ctrl+Shift+K",run:openPalette})}catch(e){console.error(e)}

/* ======================================================= 60 Focus: timer, goal, reminder */
const T={len:25,left:0,run:false,end:0,sound:true,label:"",tickId:0,total:0,book:""};
function beep(){try{const A=new(window.AudioContext||window.webkitAudioContext)(),t=A.currentTime;
 [660,880,660].forEach((f,i)=>{const o=A.createOscillator(),g=A.createGain();o.frequency.value=f;o.connect(g);g.connect(A.destination);
  g.gain.setValueAtTime(.0001,t+i*.25);g.gain.exponentialRampToValueAtTime(.18,t+i*.25+.03);g.gain.exponentialRampToValueAtTime(.0001,t+i*.25+.22);o.start(t+i*.25);o.stop(t+i*.25+.24)});setTimeout(()=>A.close(),1200)}catch(e){console.error(e)}}
function chip(){let c=document.getElementById("oafchip");
 if(!T.run){if(c)c.remove();return}
 if(!c){c=document.createElement("button");c.id="oafchip";c.className="pbtn oafchip";c.title="Open the focus timer";c.onclick=()=>OA.go("Focus");document.body.appendChild(c)}
 c.textContent="Focus "+mmss(T.left)}
function paintTimer(){const e=document.getElementById("oafTime");if(e){e.textContent=mmss(T.run||T.left?T.left:T.len*60);}
 const b=document.getElementById("oafStart");if(b)b.textContent=T.run?"Stop":"Start";
 document.querySelectorAll("#oafLens button").forEach(x=>{if(x.disabled!==T.run)x.disabled=T.run});chip()}
function tick(){const left=Math.max(0,Math.round((T.end-Date.now())/1000));T.left=left;paintTimer();if(left<=0)finish(true)}
function startTimer(){if(T.run)return;T.book=OA.cur()||"";T.total=T.len*60;T.left=T.total;T.end=Date.now()+T.left*1000;T.run=true;T.tickId=setInterval(tick,500);paintTimer()}
async function finish(done){clearInterval(T.tickId);T.run=false;const elapsed=done?T.total:T.total-T.left;T.left=0;paintTimer();
 if(done){if(T.sound)beep();OA.toast("Focus session done: "+T.len+" minutes","ok")}
 if(elapsed>=30&&T.book){const r=await OA.call("extras.focus_save",{book:T.book,seconds:Math.round(elapsed),note:T.label||""});if(r.error)OA.toast("Session not saved: "+r.error,"error");else{OA.forget("oafNote");OA.invalidate("Focus")}}
 else OA.invalidate("Focus")}
async function loadFocus({book}){return OA.call("extras.focus_state",{book})}
function focusRender(n,d){
 const goal=d.goal?`<div class="oafbar" title="${d.pct}%"><span style="width:${d.pct}%"></span></div><p class="note"><b>${fk(d.words_today)}</b> of ${fk(d.goal)} words today${d.pct>=100?". Goal reached.":""}</p>`
  :`<p class="note">No daily goal set. Set one in Settings, under Writing.</p>`;
 const st=d.streak||{};
 const goalCard=card("Daily word goal",goal+(d.note?`<p class="note">${esc(d.note)}</p>`:"")+`<div class="oafk"><span>Streak <b>${st.current||0}</b> day${(st.current||0)===1?"":"s"}</span><span>Best <b>${st.best||0}</b></span></div>`,6);
 const lens=[15,25,45,60].map(m=>`<button data-len="${m}" class="${T.len===m?"on":""}"${T.run?" disabled":""}>${m} min</button>`).join("");
 const timer=`<div class="oaftime" id="oafTime">${mmss(T.run?T.left:T.len*60)}</div><div class="oafrow"><div class="seg2" id="oafLens">${lens}</div><label class="oaflab"><input type="checkbox" id="oafSound" ${T.sound?"checked":""}> Play a sound at the end</label></div>
  <div class="oafrow"><input type="text" class="oafield" id="oafNote" aria-label="What are you working on? (optional)" maxlength="100" placeholder="What are you working on? (optional)" value="${esc(T.label)}"><button class="pbtn pri" id="oafStart">${T.run?"Stop":"Start"}</button></div>
  <p class="note">The timer runs only while this window is open. Sessions of 30 seconds or more are saved with the novel.</p>`;
 const recent=(d.recent||[]).length?d.recent.map(s=>`<div class="oamkrow"><span>${esc(OA.when(s.at))}</span><span>${Math.round(s.seconds/60)} min${s.note?" &middot; "+esc(s.note):""}</span></div>`).join(""):empty("No sessions yet.");
 return`<div class="ov oafv">${card("Writing timer",timer,6)}${goalCard}${card("Time at the desk",`<div class="oafk"><span>Today <b>${d.minutes_today}</b> min in ${d.sessions_today} session${d.sessions_today===1?"":"s"}</span><span>Last 7 days <b>${d.minutes_week}</b> min</span></div>${recent}`,12)}${reminderCard()}</div>`}
function reminderCard(){const r=(OA.settings&&OA.settings.reminder)||{};
 return card("Reminder",`<p class="note">${r.on&&!(r.days||[]).length?"On, but no day is chosen, so it never shows.":r.on?`On: "${esc(r.text||"Time to write")}" at ${esc(OA.when("2000-01-01 "+(r.time||"20:00")).slice(11))} on the days you chose.`:"Off."} It shows only while the app is open. Change it in Settings, under Reminder.</p><button class="pbtn" data-oafgo="Settings">Open Settings</button>`,12)}
function focusAfter(root){
 root.querySelectorAll("#oafLens button").forEach(b=>b.onclick=()=>{if(T.run)return;T.len=+b.dataset.len;root.querySelectorAll("#oafLens button").forEach(x=>x.classList.toggle("on",x===b));paintTimer()});
 const snd=root.querySelector("#oafSound");if(snd)snd.onchange=()=>{T.sound=snd.checked;if(T.sound)beep()};
 const note=root.querySelector("#oafNote");if(note)note.oninput=()=>{T.label=note.value};
 const st=root.querySelector("#oafStart");if(st)st.onclick=()=>{if(T.run)finish(false);else startTimer()};
 root.querySelectorAll("[data-oafgo]").forEach(b=>b.onclick=()=>OA.go(b.dataset.oafgo))}
OA.view({name:"Focus",group:"Today",order:60,load:loadFocus,render:focusRender,after:focusAfter});

/* reminder: checked every 20 s, only while the window is open; fires once per day, also up to 30 minutes late (the PC slept,
   the window was hidden). A time that had already passed when the app opened, or when it was set, waits for the next day */
let lastFire="",RSIG=null;
function reminderTick(){const r=OA.settings&&OA.settings.reminder;if(!r)return;if(!r.on){RSIG="off";return}const hm=/^(\d\d):(\d\d)$/.exec(r.time||"20:00");if(!hm)return;
 const sig=r.time+"|"+(r.days||[]).join(),changed=RSIG!==sig;RSIG=sig;
 for(const back of[0,1]){const now=new Date(),t=new Date(now);t.setDate(t.getDate()-back);t.setHours(+hm[1],+hm[2],0,0);const late=(now-t)/6e4;
  if(late<0||late>=30||!(r.days||[]).includes((t.getDay()+6)%7))continue;
  const key=t.toDateString()+r.time;if(key===lastFire)return;lastFire=key;if(!(changed&&late>=1))showReminder(r.text||"Time to write");return}}
function showReminder(text){let b=document.getElementById("oareminder");if(b)b.remove();
 b=document.createElement("div");b.id="oareminder";b.className="oareminder";b.innerHTML=`<span>${esc(text)}</span><button class="pbtn" data-a="focus">Start a timer</button><button class="pbtn" data-a="x">Dismiss</button>`;
 b.onclick=e=>{const a=e.target.closest("[data-a]");if(!a)return;b.remove();if(a.dataset.a==="focus")OA.go("Focus")};document.body.appendChild(b);if(T.sound)beep()}
setInterval(reminderTick,20000);
OA.reminderTest=()=>showReminder((OA.settings&&OA.settings.reminder&&OA.settings.reminder.text)||"Time to write");

/* ======================================================= 61 Year in review */
const Y={year:new Date().getFullYear()};
async function loadYear({book}){return OA.call("extras.year_review",{book,year:Y.year})}
function yearRender(n,d){
 const years=(d.years&&d.years.length?d.years:[Y.year]);if(!years.includes(Y.year))years.push(Y.year);years.sort();
 const head=`<select class="oafield" id="oayYear" aria-label="Year">${years.map(y=>`<option ${y===Y.year?"selected":""}>${y}</option>`).join("")}</select>`
  +(d.empty?"":`<button class="pbtn" data-oay="html">Save as web page</button><button class="pbtn" data-oay="png">Save as image</button>`);
 if(d.empty)return`<div class="ov">${card("Year in review",empty(d.empty),12,head)}</div>`;
 const kp=d.facts.map(f=>`<div class="kpi oayk"><span>${esc(f.label)}</span><b>${esc(f.text)}</b>${f.estimate?"<i>estimate</i>":""}</div>`).join("");
 return`<div class="ov oayv">${card(d.book+" in "+d.year,`<div class="kpis oayg">${kp}</div><p class="note">${esc(d.estimate)} Days with a recorded word count come from the app's own daily log, which only counts days the app was open.</p>`,12,head)}</div>`}
function yearAfter(root,n,d){
 const s=root.querySelector("#oayYear");if(s)s.onchange=()=>{Y.year=+s.value;OA.invalidate("Year in review")};
 root.querySelectorAll("[data-oay]").forEach(b=>b.onclick=async()=>{b.disabled=true;const r=await OA.call("extras.year_export",{book:OA.cur(),year:Y.year,format:b.dataset.oay});b.disabled=false;
  if(r.error){OA.toast(r.error,"error");return}OA.toast("Saved "+r.name+" in appdata/year-in-review","ok")})}
OA.view({name:"Year in review",group:"Stats",order:80,load:loadYear,render:yearRender,after:yearAfter});
})();
