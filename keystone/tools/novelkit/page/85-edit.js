/* In-app editing (package H, feature 55): "Edit" in the reader for a chapter's prose, "Edit card" on a character,
   place or thing card. Only an explicit Save writes (features/editing.py: safe_write, history, stale check); Undo puts
   the previous version back. Unsaved edits are guarded when the reader or the app closes. Live word count and an
   em dash warning (this project's rule: no em dashes). */
(function(){
"use strict";
const esc=OA.esc,EM="—",WORD=/[\p{L}\p{N}_'’-]+/gu;
const $id=id=>document.getElementById(id);
const words=t=>{const m=String(t).match(WORD);return m?m.length:0};
const count=(t,s)=>{let c=0,i=-1;while((i=t.indexOf(s,i+1))>=0)c++;return c};
let ED=null,CE=null,WAS=false,OPENING=false;
const FL={};   /* book -> {of, list}: changed-since-ingest list, and the book data it was read for */

const isDirty=()=>!!((ED&&ED.ta&&ED.ta.value!==ED.base)||(CE&&CE.ta&&CE.ta.value!==CE.base));
/* typed text outside the two editors: a dialog, a note beside the reader, the reaction line, or a field on a page (drafts, page/00-core.js).
   Search boxes don't count */
const changed=e=>!!e&&!e.readOnly&&/^(text|textarea)$/.test(e.type)&&e.value!==e.defaultValue&&e.value.trim()!==""&&!/^(oapalq|oamkQ|oaceTa)$/.test(e.id);
const isTyped=()=>[...document.querySelectorAll(".oamodal textarea,.oamodal input,.rd-pop textarea,.rd-pop input")].some(changed)||(OA.reader.isOpen()&&changed($id("rdRText")))||!!(OA.unsaved&&OA.unsaved());
function syncDirty(){const e=isDirty(),d=e||isTyped();if(d!==WAS){WAS=d;OA.call("edit.dirty",{on:d,what:!d?"":!e?"what you typed":ED?"chapter "+ED.n:CE?"card "+CE.id:""})}}
/* only while it can change something: typing may raise the flag, a click or a saved field may lower it. Closing asks the page again anyway */
let syT=0;const later=ms=>{clearTimeout(syT);syT=setTimeout(syncDirty,ms)};
document.addEventListener("input",()=>{if(!WAS)later(0)},true);
for(const k of["click","change"])document.addEventListener(k,()=>{if(WAS)later(500)},true);
window.__oaEditClose=async()=>{const e=isDirty();if(!e&&!isTyped()){WAS=false;OA.call("edit.dirty",{on:false}).then(()=>pywebview.api.win_close());return}
 if(await OA.confirm(e?"You have unsaved edits. Close Keystone and lose them?":"What you typed is not saved yet. Close Keystone and lose it?",{ok:"Close without saving",cancel:"Keep editing",danger:true,title:"Unsaved edits"})){
  if(e){await dropRescue("chapter");await dropRescue("card")}ED=null;CE=null;WAS=false;await OA.call("edit.dirty",{on:false});pywebview.api.win_close()}};
const discard=what=>OA.confirm(`Your changes to ${what} are not saved. Discard them?`,{ok:"Discard",cancel:"Keep editing",danger:true,title:"Unsaved edits"})
 .then(ok=>{if(ok)dropRescue(/^chapter/.test(what)?"chapter":"card");return ok});
/* the rescue copy of unsaved text (91-safety.js keeps it on disk) */
function keepRescue(kind){const s=kind==="chapter"?ED:CE;if(s&&s.ta&&OA.rescue)OA.rescue.note(kind,s.book,kind==="chapter"?s.n:s.id,s.ta.value,s.base)}
function dropRescue(kind){const s=kind==="chapter"?ED:CE;if(s&&OA.rescue)return OA.rescue.drop(kind,s.book,kind==="chapter"?s.n:s.id)}

function emPill(t,id){const c=count(t,EM);return`<button class="pbtn oaedem" id="${id}" ${c?"":"hidden"} title="Em dashes are against this project's rules. Click to find the next one.">${c} em dash${c===1?"":"es"}</button>`}
function findNext(ta){const from=ta.selectionEnd||0;let i=ta.value.indexOf(EM,from);if(i<0)i=ta.value.indexOf(EM);if(i<0)return;
 ta.focus();ta.setSelectionRange(i,i+1);const before=ta.value.slice(0,i).split("\n").length;ta.scrollTop=Math.max(0,(before-4)*parseFloat(getComputedStyle(ta).lineHeight||"24"))}

/* ---------- spelling marks ----------
   Words that are not in the English word list (spell.wrong) get a red wavy line. The text lies once more over the textarea,
   see-through, in the same type and at the same scroll place, and carries the lines; the textarea itself is not touched.
   The novel's own words (its spelling list, the names on its cards) count as right, so the answers belong to one novel. */
const SP={ok:new Set(),bad:new Set(),asked:new Set(),on:new Set(),t:0,book:null,seq:0},SPW=/\p{L}[\p{L}\p{M}'’-]*/gu;
const spWord=w=>w.replace(/['’-]+$/,"");
function spellOn(ta){if(!window.Highlight||!CSS.highlights||ta._sp)return;
 const m=document.createElement("div"),t=document.createTextNode("");m.className="oaspell";m.setAttribute("aria-hidden","true");m.append(t);ta.after(m);
 const place=()=>{const c=getComputedStyle(ta);for(const k of["font","letterSpacing","wordSpacing","tabSize","textIndent","padding"])m.style[k]=c[k];const lh=parseFloat(c.lineHeight)/parseFloat(c.fontSize);
  if(lh)m.style.lineHeight=lh.toFixed(4);   /* as a factor, like the textarea's own: in px each line came out 1/64 px higher */
  m.style.left=ta.offsetLeft+ta.clientLeft+"px";m.style.top=ta.offsetTop+ta.clientTop+"px";m.style.width=ta.clientWidth+"px";m.style.height=ta.clientHeight+"px";m.scrollTop=ta.scrollTop};
 SP.seq++;SP.asked.clear();SP.bad.clear();const bk=spBook(ta);if(SP.book!==bk){SP.book=bk;SP.ok.clear()}   /* a name can have come since the last time */
 ta._sp={m,t,place};ta.addEventListener("scroll",()=>{m.scrollTop=ta.scrollTop},{passive:true});
 for(const k of["keyup","click","blur"])ta.addEventListener(k,()=>{if(ta._sp.at!=null&&spAt(ta)!==ta._sp.at)spell(ta)});
 new ResizeObserver(place).observe(ta);spell(ta)}
const spBook=ta=>CE&&CE.ta===ta?CE.book:ED?ED.book:null;
/* the word being typed is left alone until the caret leaves it */
const spAt=ta=>document.activeElement===ta&&ta.selectionStart===ta.selectionEnd?ta.selectionEnd:-1;
function spell(ta){const s=ta._sp;if(!s||!ta.isConnected)return;const v=ta.value,at=spAt(ta),ask=new Set();s.at=null;s.r=[];SP.on.add(ta);
 if(s.t.data!==v+"\n"){s.t.data=v+"\n";s.place()}
 for(const x of v.matchAll(SPW)){const w=spWord(x[0]);if(w.length<2||SP.ok.has(w))continue;
  if(!SP.bad.has(w)){if(!SP.asked.has(w)&&w.length<=60)ask.add(w);continue}
  const e=x.index+w.length;if(ta._typed&&at===x.index+x[0].length){s.at=at;continue}
  const r=new Range();r.setStart(s.t,x.index);r.setEnd(s.t,e);s.r.push(r)}
 const h=new Highlight();for(const x of SP.on)if(x.isConnected)for(const r of x._sp.r)h.add(r);else SP.on.delete(x);   /* a card can be open over a chapter */
 CSS.highlights.set("oa-spell",h);
 if(ask.size){clearTimeout(SP.t);SP.t=setTimeout(()=>spAsk(ta),250)}}
async function spAsk(ta){const l=[],seq=SP.seq;for(const x of ta.value.matchAll(SPW)){const w=spWord(x[0]);if(w.length>1&&w.length<=60&&!SP.ok.has(w)&&!SP.bad.has(w)&&!SP.asked.has(w)){SP.asked.add(w);l.push(w)}}
 for(let i=0;i<l.length;i+=4000){const part=l.slice(i,i+4000),r=await OA.call("spell.wrong",{words:part,book:SP.book});if(seq!==SP.seq)return;for(const w of part)SP.asked.delete(w);
  if(r.error)return;const bad=new Set(r.wrong);for(const w of part)(bad.has(w)?SP.bad:SP.ok).add(w)}
 spell(ta)}
/* the novel's words changed: every word known so far is asked about again, and the marks stay until the answer is there */
async function spFresh(){const seq=++SP.seq,l=[...SP.ok,...SP.bad],bad=new Set();SP.asked.clear();
 for(let i=0;i<l.length;i+=4000){const r=await OA.call("spell.wrong",{words:l.slice(i,i+4000),book:SP.book});if(seq!==SP.seq)return;if(r.error)return;for(const w of r.wrong)bad.add(w)}
 SP.bad=bad;SP.ok=new Set(l.filter(w=>!bad.has(w)));for(const ta of[...SP.on])if(ta.isConnected)spell(ta)}
/* for the text menu (94-textmenu.js): the word at the caret of an editor, and the same marks after a word was added */
OA.spelling={fresh:spFresh,at(ta){if(!ta._sp||ta.selectionStart!==ta.selectionEnd)return null;const v=ta.value,at=ta.selectionStart,from=Math.max(v.lastIndexOf("\n",at-1)+1,at-200);
 for(const x of v.slice(from,at+200).matchAll(SPW)){const w=spWord(x[0]),s=from+x.index;if(s<=at&&at<=s+w.length&&w.length>1&&w.length<=60)return{word:w,s,e:s+w.length,book:spBook(ta)}}return null}};

/* where the text of an editor is on screen: how far down a letter's line lies, by the copy that carries the marks */
function edY(ta,i){const{m,t}=ta._sp,r=new Range(),up=m.scrollTop-m.getBoundingClientRect().top;
 for(let n=Math.min(i,t.data.length-1);n>=0;n--){r.setStart(t,n);r.setEnd(t,n+1);const q=r.getClientRects(),b=q[q.length-1];if(b)return{top:b.top+up,bottom:b.bottom+up}}return{top:0,bottom:0}}
/* open at the place that was read, the caret there; and the other way round when the editor is left */
function edGo(ta,at){if(!at||!ta._sp)return;const l=ta.value.split("\n"),i=OA.sameLine(l.map((_,k)=>k),l,at);if(i<0)return;
 let p=0;for(let k=0;k<i;k++)p+=l[k].length+1;p+=Math.min(at.off,l[i].length);ta.setSelectionRange(p,p);ta.scrollTop=Math.max(0,edY(ta,p).top-2)}
function edPlace(ta){if(!ta._sp||ta.scrollTop<4)return null;const v=ta.value,p=OA.firstAt(v.length,ta.scrollTop+4,i=>edY(ta,i)),b=v.lastIndexOf("\n",p-1)+1,e=v.indexOf("\n",p);
 return{line:v.slice(0,b).split("\n").length-1,text:v.slice(b,e<0?v.length:e),off:p-b}}

/* both versions side by side when the file changed on disk; resolves "mine", "disk" or null */
function staleChoice(mine,disk,label,old){const m=OA.modal(`<p class="oaq">${esc(label)} ${old?"changed on disk since that text was typed. Nothing was written":"changed on disk while you were editing (another program, or Claude). Nothing was saved"}. Pick which text to keep.</p>
 <div class="oaedcmp"><div><h4>Your version</h4><textarea readonly class="oaedro" data-k="m"></textarea></div><div><h4>On disk now</h4><textarea readonly class="oaedro" data-k="d"></textarea></div></div>
 <div class="oabtns"><button class="pbtn" data-oaclose="">Decide later</button><button class="pbtn" data-oaclose="disk">Use the disk version</button><button class="pbtn pri oaprimary" data-oaclose="mine">${old?"Open my text":"Save mine over it"}</button></div>`,{title:"File changed on disk",wide:true,sticky:true});
 m.el.querySelector('[data-k="m"]').value=mine;m.el.querySelector('[data-k="d"]').value=disk;return m.done}

/* ---------- reading the book again after a write ---------- */
/* OA.reload(): the Refresh button's own routine, waited for. OA.reloadSoon(): the same once the reader is closed, so word
   counts, the chart and the book totals follow a saved chapter or a finished Claude job */
let NEED=false,soon=0;
OA.reload=async()=>{while(refreshing)await new Promise(r=>setTimeout(r,100));const rb=$id("refresh");if(rb&&rb.onclick)await rb.onclick()};
OA.reloadSoon=()=>{if(OA.reader.isOpen()){NEED=true;return}clearTimeout(soon);soon=setTimeout(()=>{if(OA.reader.isOpen())NEED=true;else OA.reload()},600)};
OA.reader.on("close",()=>{if(NEED){NEED=false;OA.reloadSoon()}}); /* after the closing animation */

/* ---------- chapters ---------- */
function chapterWritten(n){const c=D&&D.chapters&&D.chapters.find(x=>x.n===n);return!!(c&&c.words)}
async function openEditor(st,quiet){if(OPENING||ED&&ED.n===st.n)return;OPENING=true;const at=OA.readerPop?OA.readerPop.place():null;let r;try{r=await OA.call("edit.chapter_open",{book:st.book,n:st.n})}finally{OPENING=false}
 if(r.error){OA.toast("Can't edit: "+r.error,"error");return}
 if(!OA.reader.isOpen()||!OA.reader.state()||OA.reader.state().n!==st.n)return;
 ED={book:st.book,n:st.n,stamp:r.stamp,base:r.body,version:null,ingested:r.ingested,flag:r.changed_since_ingest};
 if(OA.readerPop)OA.readerPop.keepLine();const b=$id("rbody");b.className="oaediting";
 b.innerHTML=`<div class="oaed"><div class="oaedbar"><span class="pill" id="oaedW">${OA.fk(r.words)} words</span>${emPill(r.body,"oaedEm")}
  <span class="pill oaedflag" id="oaedFlag" ${r.changed_since_ingest?"":"hidden"} title="The facts for this chapter were made from the old text. Re-ingest it to bring them up to date.">Changed since ingest</span>
  <span class="oaedsp"></span><button class="pbtn" id="oaedUndo" hidden>Undo save</button><button class="pbtn" id="oaedDone">Done</button><button class="pbtn pri" id="oaedSave">Save</button></div>
  ${r.ingested?`<p class="mute oaednote">This chapter is already ingested. Saving keeps its facts exactly as they are and marks it "changed since ingest", so you know to ingest it again.</p>`:""}
  <div class="oaedrow"><textarea id="oaedTa" class="oaedta" spellcheck="true" aria-label="Chapter ${r.n} text"></textarea></div>
  <p class="mute oaednote">Saves only when you press Save (Ctrl+S). The front matter (title and other fields) is kept as it is. Every save keeps the old version in Settings, version history.</p></div>`;
 const ta=$id("oaedTa");ta.value=r.body;ED.ta=ta;b.scrollTop=0;
 let raf=0;ta.addEventListener("input",()=>{if(raf)return;raf=requestAnimationFrame(()=>{raf=0;ta._typed=true;paintCh();syncDirty();keepRescue("chapter")})});
 ta.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();saveCh()}});
 $id("oaedSave").onclick=saveCh;$id("oaedDone").onclick=doneCh;$id("oaedUndo").onclick=undoCh;
 b.addEventListener("click",e=>{if(e.target.closest("#oaedEm"))findNext(ta)});
 spellOn(ta);paintCh();ta.setSelectionRange(0,0);ta.focus({preventScroll:true});b.scrollTop=0;edGo(ta,at);if(OA.rests)OA.rests.open(ED);
 if(!quiet&&OA.rescue)OA.rescue.offer("chapter",st.book,st.n)}
function paintCh(){if(!ED)return;spell(ED.ta);const t=ED.ta.value,c=count(t,EM),w=$id("oaedW"),em=$id("oaedEm"),f=$id("oaedFlag"),s=$id("oaedSave");
 if(w)w.textContent=OA.fk(words(t))+" words";if(em){em.hidden=!c;em.textContent=c+" em dash"+(c===1?"":"es")}
 if(f)f.hidden=!ED.flag;if(s)s.textContent=ED.ta.value!==ED.base?"Save":"Saved"}
const rests=ed=>{if(OA.rests)OA.rests.typed(ed)};   /* the text was saved or replaced: "Rests on this" (27-revise.js) looks again */
/* one save at a time: a second Ctrl+S while one runs would still carry the old stamp and look like a change on disk.
   It is remembered instead, and whatever was typed meanwhile is saved once the first save is through */
async function saveCh(){const ed=ED;if(!ed)return;if(ed.busy){ed.again=true;return}const btn=$id("oaedSave");ed.busy=true;ed.again=false;if(btn)btn.disabled=true;let ok=false;
 try{ok=await saveRun(ed)}finally{ed.busy=false;if(btn)btn.disabled=false}
 if(ok&&ed.again&&ED===ed&&isDirty())saveCh()}
async function saveRun(ed,stamp){const body=ed.ta.value;
 const r=await OA.call("edit.chapter_save",{book:ed.book,n:ed.n,body,stamp:stamp||ed.stamp});
 if(ED!==ed)return;
 if(r.stale){const pick=await staleChoice(body,r.disk,"Chapter "+ed.n);if(ED!==ed)return;
  if(pick==="mine")return saveRun(ed,r.stamp);
  if(pick==="disk"){ed.ta.value=r.disk;ed.base=r.disk;ed.stamp=r.stamp;ed.version=null;$id("oaedUndo").hidden=true;paintCh();syncDirty();keepRescue("chapter");rests(ed);OA.toast("Loaded the version on disk","ok")}
  return}
 if(r.error){OA.toast("Not saved: "+r.error,"error");return}
 ed.base=body;ed.stamp=r.stamp;ed.flag=r.changed_since_ingest;if(r.version){ed.version=r.version;$id("oaedUndo").hidden=false}
 paintCh();syncDirty();keepRescue("chapter");rests(ed);delete FL[ed.book];OA.invalidate();if(!r.unchanged)OA.reloadSoon();
 if(r.unchanged)OA.toast("No changes to save","");
 else OA.undoToast(r.changed_since_ingest?"Saved. Marked changed since ingest.":"Saved",{book:ed.book,files:[{chapter:ed.n,version:r.version,stamp:r.stamp}],
  run:()=>ED===ed&&ed.version?undoCh():null,after:()=>{delete FL[ed.book];const s=OA.reader.state();if(!ED&&OA.reader.isOpen()&&s&&s.kind==="chapter"&&s.n===ed.n)openChapter(ed.n)}});
 if(r.note)OA.toast(r.note,"warn");return true}
async function undoCh(){if(!ED||!ED.version||ED.busy)return;const ed=ED;
 if(isDirty()&&!(await discard("chapter "+ed.n)))return;
 const r=await OA.call("edit.undo",{book:ed.book,n:ed.n,version:ed.version,stamp:ed.stamp});if(ED!==ed)return;
 if(r.stale||r.error){OA.toast(r.error_text||r.error,"error");return}
 ed.ta.value=r.body;ed.base=r.body;ed.stamp=r.stamp;ed.version=null;ed.flag=r.changed_since_ingest;$id("oaedUndo").hidden=true;
 paintCh();syncDirty();keepRescue("chapter");rests(ed);delete FL[ed.book];OA.invalidate();OA.reloadSoon();OA.undoToast("Undone. The text you undid is kept in version history.");if(r.note)OA.toast(r.note,"warn")}
async function doneCh(){if(!ED)return;if(isDirty()&&!(await discard("chapter "+ED.n)))return;const{n,book,ta}=ED,at=edPlace(ta);ED=null;syncDirty();if(OA.readerAt&&chapterWritten(n))OA.readerAt(book,n,at?{at}:{scroll:0});else openChapter(n)}

OA.reader.tool({title:"Edit",icon:"Edit",when:s=>s.kind==="chapter"&&chapterWritten(s.n),run:s=>openEditor(s)});
/* Ctrl+Shift+K "Chapter N", "Continue reading" and anything else that opens the reader over the editor ask first */
OA.reader.guard(()=>{if(!ED||!isDirty())return null;const what="chapter "+ED.n;
 return discard(what).then(ok=>{if(ok){ED=null;syncDirty()}return ok})});
/* E: a single letter, so only while the chapter is read and nothing is being written */
OA.command({title:"Edit this chapter",keys:"E",when:e=>{const s=OA.reader.state();return!e.defaultPrevented&&!ED&&OA.reader.isOpen()&&!!s&&s.kind==="chapter"&&chapterWritten(s.n)&&!document.querySelector(".rd-pop")&&!DD.sel&&!DP.inp},
 run:()=>{const s=OA.reader.state();if(OA.reader.isOpen()&&s&&s.kind==="chapter"&&chapterWritten(s.n))openEditor(s);else OA.toast("Open a chapter first","warn")}});
OA.reader.on("open",()=>{if(ED){ED=null;syncDirty()}else if(WAS)later(300)});
OA.reader.on("close",()=>{if(WAS)later(300)});
OA.reader.on("close",()=>{if(ED){ED=null;syncDirty()}});

/* closing or leaving the reader with unsaved edits asks first */
document.addEventListener("click",async e=>{if(!ED||!isDirty())return;const t=e.target;
 const hit=t&&t.closest?(t.closest("#rclose,#rprev,#rnext")||(t.id==="reader"?t:null)):null;if(!hit)return;
 e.preventDefault();e.stopImmediatePropagation();
 if(await discard("chapter "+ED.n)){ED=null;syncDirty();if(hit.id==="reader")$id("reader").classList.remove("on");else hit.click()}},true);
window.addEventListener("keydown",async e=>{if(e.key!=="Escape"||!ED||!isDirty()||document.querySelector(".oamodal")||!OA.reader.isOpen())return;
 e.preventDefault();e.stopImmediatePropagation();if(await discard("chapter "+ED.n)){ED=null;syncDirty();$id("reader").classList.remove("on")}},true);

/* ---------- cards ---------- */
OA.entityCard(e=>e&&e.id?`<div class="oaedcard"><button class="pbtn" data-oaedit-card="${esc(e.id)}">Edit card</button></div>`:"");
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-oaedit-card]");if(!b)return;e.preventDefault();openCard(b.dataset.oaeditCard)});

async function openCard(id,quiet){if(OPENING)return;if(CE){OA.toast("Finish the card you are editing first","warn");return}
 const book=OA.cur();OPENING=true;let r;try{r=await OA.call("edit.card_open",{book,id})}finally{OPENING=false}if(r.error){OA.toast("Can't edit: "+r.error,"error");return}
 CE={book,id,name:r.name,rel:r.rel,stamp:r.stamp,base:r.text,text:r.text,version:null,saved:false};cardModal(CE);
 if(!quiet&&OA.rescue)OA.rescue.offer("card",book,id)}
function cardModal(st){
 const m=OA.modal(`<div class="oaedbar"><span class="pill" title="${esc(st.rel)}">Story card</span>${emPill(st.text,"oaceEm")}<span class="oaedsp"></span><button class="pbtn" id="oaceUndo" ${st.version?"":"hidden"}>Undo save</button></div>
  <div class="oaceprob" id="oaceProb" role="status"></div><div class="oaedbox"><textarea id="oaceTa" class="oaedta oacard" spellcheck="true" aria-label="Card text"></textarea></div>
  <p class="mute oaednote">The part between the --- lines is YAML. The id can't change. Saves only when you press Save (Ctrl+S), and the old version is kept in version history.</p>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Close</button><button class="pbtn pri oaprimary" id="oaceSave">Save</button></div>`,
  {title:"Edit card: "+st.name,wide:true,sticky:true,quick:true,onClose:()=>closed(st)});
 const ta=m.el.querySelector("#oaceTa");ta.value=st.text;st.ta=ta;st.m=m;st.closing=false;
 let tm=0;const prob=m.el.querySelector("#oaceProb"),save=m.el.querySelector("#oaceSave"),em=m.el.querySelector("#oaceEm");
 const paint=()=>{spell(ta);const c=count(ta.value,EM);em.hidden=!c;em.textContent=c+" em dash"+(c===1?"":"es");save.textContent=ta.value!==st.base?"Save":"Saved"};
 const check=async()=>{const t=ta.value,r=await OA.call("edit.card_check",{book:st.book,id:st.id,text:t});if(ta.value!==t||CE!==st)return;showProbs(r.problems||(r.error?[r.error]:[]))};
 const showProbs=ps=>{prob.innerHTML=ps.length?ps.map(p=>`<div>${esc(p)}</div>`).join(""):"";prob.classList.toggle("on",!!ps.length);save.disabled=!!ps.length};
 ta.addEventListener("input",()=>{ta._typed=true;paint();syncDirty();keepRescue("card");clearTimeout(tm);tm=setTimeout(check,350)});
 ta.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();if(!save.disabled)doSave()}});
 em.onclick=()=>findNext(ta);
 const doSave=async()=>{if(st.busy)return;st.busy=true;try{await cardRun()}finally{st.busy=false}};
 const cardRun=async stamp=>{const t=ta.value;save.disabled=true;
  const r=await OA.call("edit.card_save",{book:st.book,id:st.id,text:t,stamp:stamp||st.stamp});save.disabled=false;
  if(CE!==st)return;
  if(r.problems&&r.problems.length){showProbs(r.problems);return}
  if(r.stale){const pick=await staleChoice(t,r.disk,"This card");if(CE!==st)return;
   if(pick==="mine")return cardRun(r.stamp);if(pick==="disk"){ta.value=r.disk;st.base=r.disk;st.stamp=r.stamp;st.version=null;m.el.querySelector("#oaceUndo").hidden=true;paint();syncDirty();keepRescue("card")}return}
  if(r.error){OA.toast("Not saved: "+r.error,"error");return}
  st.base=t;st.stamp=r.stamp;st.saved=st.saved||!r.unchanged;if(r.version){st.version=r.version;m.el.querySelector("#oaceUndo").hidden=false}
  paint();syncDirty();keepRescue("card");if(!r.unchanged)spFresh();
  if(r.unchanged)OA.toast("No changes to save","");
  else OA.undoToast("Card saved",{book:st.book,files:[{card:st.id,version:r.version,stamp:r.stamp}],run:()=>CE===st&&st.version?st.m.el.querySelector("#oaceUndo").onclick():null})};
 save.onclick=()=>doSave();
 m.el.querySelector("#oaceUndo").onclick=async()=>{if(!st.version||st.busy)return;if(ta.value!==st.base&&!(await discard("this card")))return;
  const r=await OA.call("edit.undo",{book:st.book,id:st.id,version:st.version,stamp:st.stamp});if(CE!==st)return;
  if(r.stale||r.error){OA.toast(r.error_text||r.error,"error");return}
  ta.value=r.text;st.base=r.text;st.stamp=r.stamp;st.version=null;st.saved=true;m.el.querySelector("#oaceUndo").hidden=true;paint();syncDirty();keepRescue("card");check();OA.undoToast("Undone. The text you undid is kept in version history.")};
 spellOn(ta);paint();check();requestAnimationFrame(()=>ta.focus())}
function closed(st){if(CE!==st)return;const txt=st.ta.value;
 if(txt===st.base){CE=null;syncDirty();if(st.saved){OA.invalidate();const rf=$id("refresh");if(rf)rf.click()}return}
 /* closed with unsaved changes (Close, Escape): ask, and reopen with the text kept if the user wants to keep editing */
 setTimeout(async()=>{if(await discard("this card")){CE=null;syncDirty();if(st.saved){OA.invalidate();const rf=$id("refresh");if(rf)rf.click()}}
  else{st.text=txt;cardModal(st)}},0)}

/* ---------- opening an editor for rescued text (91-safety.js) ---------- */
OA.editor={choose:staleChoice,
 /* what stands in the editors now goes to the rescue copy, also text from the last frame; never drops a copy */
 keep(){for(const [k,s] of [["chapter",ED],["card",CE]])if(s&&s.ta&&s.ta.value!==s.base)keepRescue(k)},
 /* the editor of this chapter or card, opened if needed; false when it can't be */
 async show(kind,book,ref){const same=s=>s&&s.book===book&&(kind==="chapter"?s.n===ref:s.id===ref);
  if(same(kind==="chapter"?ED:CE))return true;
  if(isDirty()){OA.toast("Save or discard the text you are editing first","warn");return false}
  if(book!==OA.cur()&&!(await loadBook(book,false)))return false;
  if(kind==="chapter"){await openChapter(ref);const st=OA.reader.state();if(!st||st.n!==ref)return false;await openEditor(st,true)}
  else await openCard(ref,true);
  return!!same(kind==="chapter"?ED:CE)},
 /* put text in the open editor as unsaved text: nothing is written */
 put(kind,text){const s=kind==="chapter"?ED:CE;if(!s||!s.ta)return;s.ta.value=text;s.ta.dispatchEvent(new Event("input"))},
 /* close an editor nothing was typed in */
 close(kind){const s=kind==="chapter"?ED:CE;if(!s||!s.ta||s.ta.value!==s.base)return;if(kind==="chapter")doneCh();else s.m.close(null)}};

/* ---------- "changed since ingest" on the Overview ---------- */
OA.overviewCard({order:85,span:6,render(){const b=OA.cur();if(!b)return"";
 let f=FL[b];
 /* asked again when the book was read again (Refresh, an ingest, a restore); an error is not kept */
 if(!f||f.of!==D){const was=f&&f.list,g=f=FL[b]={of:D,list:was||null};OA.call("edit.flags",{book:b}).then(r=>{if(FL[b]!==g)return;if(r.error){g.of=null;return}
  g.list=r.changed||[];if(JSON.stringify(g.list)!==JSON.stringify(was||[])&&OA.tab()==="Overview"&&OA.cur()===b)render()})}
 const l=f.list;if(!l||!l.length)return"";
 return`<div class="chead"><h3>Changed since ingest</h3></div><p class="mute" style="margin:0 0 8px">These chapters were edited in the app after they were ingested. Their facts still match the old text, so ingest them again.</p>
  <div class="oaedflags">${l.map(x=>`<a href="#" class="pill" data-oaed-ch="${+x.n}">Chapter ${+x.n}<span class="mute">${esc(OA.when(x.at))}</span></a>`).join("")}</div>`}});
document.addEventListener("click",e=>{const a=e.target.closest&&e.target.closest(".oaedflags [data-oaed-ch]");if(!a)return;e.preventDefault();openChapter(+a.dataset.oaedCh)});
})();
