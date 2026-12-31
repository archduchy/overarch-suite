/* Reading and reviewing (package B): notes and highlights in the reader, chapter reactions, reader settings, listen,
   clickable names, version compare, blind draft picker, cold reader diary, find everywhere. Actions: features/reading.py.
   Chapter text is escaped before any markup is added; reading never changes a chapter file. */
(function(){
"use strict";
const esc=OA.esc;
const KIND={fix:"Fix",love:"Love it",question:"Question",typo:"Typo"};
const REACT=[["loved","Loved it"],["good","Good"],["boring","Boring"],["confusing","Confusing"]];
const FONTS={serif:'"New York","Iowan Old Style",Georgia,serif',sans:"var(--sans)",book:'"Palatino Linotype","Book Antiqua",Palatino,serif',mono:'ui-monospace,"Cascadia Mono",Consolas,monospace'};
const DEF={font:"serif",size:18,width:760,theme:"auto",voice:"",rate:1,phone:false,leading:"normal",spacing:"normal"};
const LEAD={tight:1.5,normal:1.72,loose:2.1},SPACE={normal:"0em",wide:".045em"};
let P=null,RD=null,PENDING=null,JUMP=null,POP=null,posT=0,prefT=0;
const NOTESF={status:"open",kind:""},SR={q:"",r:null,busy:0,seq:0},CONT={},CARDS={};
OA.onMoved(book=>{delete CONT[book];SR.r=null;SR.seq++});   /* chapters got other numbers: ask again */
const rb=()=>$("rbody"),rdr=()=>$("reader");
const words=t=>(String(t).match(/[\w'’]+/g)||[]).length;
const chTitle=n=>{const c=D&&D.chapters.find(c=>c.n===n);return c&&c.title?`Chapter ${n}: ${c.title}`:`Chapter ${n}`};
const maxN=()=>+at.max;

/* ---------- reader settings ---------- */
async function prefs(){if(!P){const r=await OA.call("reading.prefs");P=Object.assign({},DEF,r&&r.prefs||{})}return P}
function applyPrefs(){const r=rdr();if(!P||!r.classList.contains("rd-on"))return;
 r.classList.remove("rt-dark","rt-light","rt-sepia");if(P.theme!=="auto")r.classList.add("rt-"+P.theme);r.classList.toggle("rd-phone",!!P.phone);
 r.style.setProperty("--rd-size",P.size+"px");r.style.setProperty("--rd-width",P.width+"px");r.style.setProperty("--rd-font",FONTS[P.font]||FONTS.serif);
 r.style.setProperty("--rd-lh",LEAD[P.leading]||LEAD.normal);r.style.setProperty("--rd-ls",SPACE[P.spacing]||SPACE.normal)}
function setPrefs(v){Object.assign(P,v);applyPrefs();clearTimeout(prefT);prefT=setTimeout(async()=>{const r=await OA.call("reading.prefs",{values:P});if(r.error)OA.toast("Reader settings not saved: "+r.error,"error")},400)}
function clearReaderLook(){const r=rdr();r.classList.remove("rd-on","rt-dark","rt-light","rt-sepia","rd-phone")}

/* ---------- building the chapter text: escaped segments, then highlights and names ---------- */
function prose(body,notes,names){
 const cuts=new Set([0,body.length]);for(const x of notes)if(x.s!=null){cuts.add(x.s);cuts.add(x.e)}for(const m of names){cuts.add(m[0]);cuts.add(m[1])}
 const lines=[];let p=0;for(const l of body.split("\n")){lines.push([p,p+l.length]);cuts.add(p);cuts.add(p+l.length);p+=l.length+1}
 const pts=[...cuts].filter(x=>x>=0&&x<=body.length).sort((a,b)=>a-b);
 const live=notes.filter(x=>x.s!=null);let out="",pi=0;
 lines.forEach(([a,b],li)=>{if(li)out+="\n";if(a===b)return;let h="";
  while(pi<pts.length&&pts[pi]<a)pi++;
  for(let k=pi;k<pts.length&&pts[k]<b;k++){const s=pts[k],e=Math.min(pts[k+1]??b,b);if(e<=s)continue;let t=esc(body.slice(s,e));
   const nm=names.find(m=>m[0]<=s&&m[1]>=e);if(nm)t=`<span class="rd-name" data-oakey data-rd-e="${esc(nm[2].join(" "))}">${t}</span>`;
   const cov=live.filter(x=>x.s<=s&&x.e>=e);if(cov.length){const top=cov.find(x=>x.status!=="done")||cov[0];
    t=`<mark data-oakey class="rd-hl k-${esc(top.kind)}${cov.every(x=>x.status==="done")?" rd-done":""}" data-rd-n="${esc(cov.map(x=>x.id).join(" "))}">${t}</mark>`}
   h+=t}
  out+=`<span class="rd-p" data-p="${li}">${h}</span>`});
 return out}
function endBlock(){const r=RD.reaction||{};
 return`<div class="rd-end"><div class="rd-endh">How was this chapter?</div><div class="seg2 rd-react">${REACT.map(([k,l])=>`<button data-rd-react="${k}" class="${r.r===k?"on":""}">${l}</button>`).join("")}</div>
 <div class="rd-rrow"><input type="text" id="rdRText" maxlength="1000" placeholder="One line about it (optional)" value="${esc(r.text||"")}"><button class="pbtn" id="rdRSave">Save</button></div><div class="mute rd-rmsg" id="rdRMsg">${r.at?"Saved "+esc(OA.when(r.at)):""}</div></div>`}
function paint(keep){if(!RD)return;const b=rb(),tgt=b.querySelector(".rprose")||b,top=b.scrollTop,lt=keep&&$("rdRText"),typed=lt&&lt.value!==lt.defaultValue?lt.value:null;
 const lost=RD.notes.filter(x=>x.s==null);
 tgt.innerHTML=(lost.length?`<div class="rd-warn">${lost.length===1?"1 note no longer matches":lost.length+" notes no longer match"} the text (the chapter changed). They are kept in <a href="#" data-rd-gonotes="1">Notes</a>.</div>`:"")
  +`<div class="rd-prose">${prose(RD.body,RD.notes,RD.names)}</div>`+endBlock();
 if(typed!=null&&$("rdRText"))$("rdRText").value=typed;if(keep)b.scrollTop=top;if(keep&&OA.pane)OA.pane.notes();if(SP.on){const p=paras()[SP.i];if(p)p.classList.add("rd-speak")}}
const proseEl=()=>rb().querySelector(".rd-prose");

/* ---------- opening and closing the reader ---------- */
OA.reader.on("open",st=>{savePos(true);keepLine();stopSpeak();closePop();if(st.kind!=="chapter"){clearReaderLook();RD=null;hideListen();return}
 rdr().classList.add("rd-on");prefs().then(applyPrefs);openText(st)});
OA.reader.on("close",st=>{savePos(true);keepLine();if(st&&st.book)setTimeout(()=>{if(OA.tab()==="Overview")OA.invalidate("Overview");OA.invalidate("Notes")},0);stopSpeak();hideListen();closePop();clearReaderLook();RD=null;if(st&&st.book)delete CONT[st.book]});
async function openText(st){const book=OA.cur(),n=st.n;if(KEEPING)await KEEPING;const r=await OA.call("reading.open",{book,n});
 const s=OA.reader.state();if(!s||s.kind!=="chapter"||s.n!==n||OA.cur()!==book||!OA.reader.isOpen()||rb().classList.contains("oaediting"))return;  /* the editor may already be open (85-edit.js) */
 if(r.error){RD=null;if(D&&D.chapters.some(c=>c.n===n&&c.words))OA.toast("Notes and names for this chapter could not be loaded: "+r.error,"error");return}  /* a planned chapter with no file: the plan stays as it is */
 RD=Object.assign(r,{book});paint(false);
 const b=rb();if(JUMP&&JUMP.n===n){const j=JUMP;JUMP=null;PENDING=null;requestAnimationFrame(()=>{if(j.scroll!=null){b.scrollTop=j.scroll;return}if(j.at){toPlace(j.at);return}
   if(j.s==null)return;const el=paras().find(p=>+p.dataset.p===RD.body.slice(0,j.s).split("\n").length-1);if(el){el.scrollIntoView({block:"center"});el.classList.add("rd-flash");setTimeout(()=>el.classList.remove("rd-flash"),1600)}});return}if(PENDING){const id=PENDING;PENDING=null;if(showNote(id))return}
 const f=+RD.pos||0;if(f>0.02&&f<0.98)requestAnimationFrame(()=>{b.scrollTop=f*(b.scrollHeight-b.clientHeight)})}
/* the place at the top of the screen as {line, text, off}: the line's number and words, and how far into it. null at the
   very top or without a text. The editor (85-edit.js) opens there and hands the same back */
function place(){const b=rb(),pr=proseEl();if(!pr||b.scrollTop<4)return null;const p=paras()[firstVisible()];if(!p)return null;
 const text=p.textContent,off=OA.firstAt(text.length,b.getBoundingClientRect().top+2,i=>charRect(p,i));return{line:+p.dataset.p,text,off}}
function charRect(p,i){const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),r=document.createRange();let n;while((n=w.nextNode())){if(i<n.length){r.setStart(n,i);r.setEnd(n,i+1);return r.getBoundingClientRect()}i-=n.length}return p.getBoundingClientRect()}
function toPlace(at){const b=rb(),ps=paras(),i=OA.sameLine(ps.map(p=>+p.dataset.p),ps.map(p=>p.textContent),at);if(i<0)return;const t=ps[i].textContent;
 b.scrollTop+=charRect(ps[i],Math.min(at.off,Math.max(0,t.length-1))).top-b.getBoundingClientRect().top}
/* the first of n letters whose line ends below y; lines only ever go down */
OA.firstAt=(n,y,rect)=>{let a=0,b=Math.max(0,n-1);while(a<b){const m=(a+b)>>1;if(rect(m).bottom>y)b=m;else a=m+1}return a};
/* which of these lines is the one meant: the same words, the nearest of them; without any, the line nearest by number */
OA.sameLine=(nums,texts,at)=>{let best=-1,d=Infinity;for(const same of[true,false]){nums.forEach((n,i)=>{if(same&&texts[i]!==at.text)return;const x=Math.abs(n-at.line);if(x<d){d=x;best=i}});if(best>=0)break}return best};
function frac(){const b=rb(),h=b.scrollHeight-b.clientHeight;return h>0?b.scrollTop/h:1}
/* the position is measured while the reader is open (a closed reader has no height) and sent when scrolling stops */
function savePos(now){if(!RD||RD.frac==null)return;const a={book:RD.book,n:RD.n,frac:RD.frac};if(now){if(posT){clearTimeout(posT);posT=0;OA.call("reading.pos",a)}return}
 clearTimeout(posT);posT=setTimeout(()=>{posT=0;OA.call("reading.pos",a)},1200)}
rb().addEventListener("scroll",()=>{const s=OA.reader.state();if(RD&&OA.reader.isOpen()&&rch===RD.n&&s&&s.n===RD.n&&!$("oaedTa")){RD.frac=frac();savePos(false);if(POP&&POP.kind==="name")closePop()}},{passive:true});

/* ---------- popovers (new note, edit note, name card, reader settings) ---------- */
function closePop(){if(POP){POP.el.remove();POP=null}}
/* a note being typed is asked about before anything but Save or Cancel closes it */
const dirtyPop=()=>{const t=POP&&POP.el.querySelector("textarea");return t&&t.value!==t.defaultValue&&(t.value.trim()||t.defaultValue)?t:null};
let POPQ=null;
function leavePop(){const t=dirtyPop();if(!t){closePop();return null}if(POPQ)return POPQ;const p=POP;
 return POPQ=OA.confirm("Close this and lose what you typed?",{ok:"Close it",cancel:"Keep writing",danger:true}).then(y=>{POPQ=null;if(y){if(POP===p)closePop()}else if(t.isConnected)t.focus();return y})}
OA.reader.guard(()=>dirtyPop()?leavePop():null);
function placePop(el,rect){const w=el.offsetWidth,h=el.offsetHeight;let x=Math.max(8,Math.min(innerWidth-w-8,rect.left+(rect.width||0)/2-w/2)),y=rect.bottom+8;
 if(y+h>innerHeight-8)y=Math.max(8,rect.top-h-8);el.style.left=x+"px";el.style.top=y+"px"}
function pop(kind,html,rect){closePop();const el=document.createElement("div");el.className="rd-pop card";el.innerHTML=html;document.body.appendChild(el);placePop(el,rect);POP={kind,el};
 el.addEventListener("mousedown",e=>e.stopPropagation());return el}
window.addEventListener("keydown",e=>{if(e.key==="Escape"&&POP&&!DD.sel&&!DP.inp){e.preventDefault();e.stopImmediatePropagation();leavePop()}},true);
document.addEventListener("mousedown",e=>{if(POP&&!POP.el.contains(e.target)&&!(e.target.closest&&e.target.closest(".oamodal")))leavePop()});
function kindSeg(sel){return`<div class="seg2 rd-kinds">${Object.entries(KIND).map(([k,l])=>`<button data-rd-kind="${k}" class="${k===sel?"on":""}">${l}</button>`).join("")}</div>`}
function bindKinds(el,st,then){el.querySelectorAll("[data-rd-kind]").forEach(b=>b.onclick=()=>{st.kind=b.dataset.rdKind;if(then)then();el.querySelectorAll("[data-rd-kind]").forEach(x=>x.classList.toggle("on",x===b))})}
function offsetIn(root,node,off){const r=document.createRange();r.setStart(root,0);r.setEnd(node,off);return r.toString().length}

/* the text selected in the chapter, without the blanks at its ends; null when there is none */
function picked(){const sel=getSelection(),pr=proseEl();if(!RD||!sel||sel.isCollapsed||!sel.rangeCount||!pr)return null;const r=sel.getRangeAt(0);
 if(!pr.contains(r.startContainer)||!pr.contains(r.endContainer))return null;
 let s=offsetIn(pr,r.startContainer,r.startOffset),e=offsetIn(pr,r.endContainer,r.endOffset);
 while(s<e&&/\s/.test(RD.body[s]))s++;while(e>s&&/\s/.test(RD.body[e-1]))e--;return e>s?{s,e,rect:r.getBoundingClientRect()}:null}
/* the small popover that adds a note to it */
function newNote(p,kind){const quote=RD.body.slice(p.s,p.e),st={kind};
  const el=pop("new",`<div class="rd-q">${esc(quote.length>160?quote.slice(0,157)+"…":quote)}</div>${kindSeg(kind)}<textarea id="rdNText" rows="3"></textarea>
   <div class="oabtns"><button class="pbtn" data-rd-x="cancel">Cancel</button><button class="pbtn pri" data-rd-x="save">Save note</button></div>`,p.rect);
  const ta=el.querySelector("textarea"),hint=()=>{ta.placeholder=st.kind==="love"?"Your note (optional). Enter saves it, Shift+Enter starts a new line":"Your note (optional)"};
  bindKinds(el,st,hint);hint();ta.focus();
  el.querySelector('[data-rd-x="cancel"]').onclick=closePop;
  let busy=false;const save=async()=>{if(busy||!RD)return;busy=true;const book=RD.book,n=RD.n;const x=await OA.call("reading.note_add",{book,n,start:p.s,end:p.e,kind:st.kind,text:ta.value,quote});
   if(x.error){OA.toast("Note not saved: "+x.error,"error");busy=false;return}closePop();getSelection().removeAllRanges();
   if(RD&&RD.book===book&&RD.n===n){RD.notes.push(x.note);paint(true)}OA.invalidate("Notes");OA.toast("Note saved","ok")};
  el.querySelector('[data-rd-x="save"]').onclick=save;
  /* "Love it" mostly needs no words: Enter alone saves it */
  ta.addEventListener("keydown",k=>{if(k.key==="Enter"&&!k.isComposing&&(k.ctrlKey||k.metaKey||st.kind==="love"&&!k.shiftKey&&!k.altKey)){k.preventDefault();save()}})}
document.addEventListener("mouseup",e=>{if(e.button||!RD||!OA.reader.isOpen()||POPQ||(POP&&POP.el.contains(e.target)))return;
 if(e.target.closest&&e.target.closest(".rbar,.fd-bar"))return;
 setTimeout(()=>{const p=picked();if(p)newNote(p,"fix")},0)});

/* ---------- keys while a chapter is open to read ---------- */
const reading=()=>{const s=OA.reader.state();return!!(OA.reader.isOpen()&&s&&s.kind==="chapter"&&!$("oaedTa")&&!DD.sel&&!DP.inp)};
const first=()=>OA.toast("Open a chapter first","warn");
/* a note being written is asked about by the reader's guard, the line about the chapter is saved by keepLine */
for(const[title,keys,d]of[["Previous chapter","Left",-1],["Next chapter","Right",1]])OA.command({title,keys,when:e=>!e.defaultPrevented&&reading(),run:()=>reading()?rstep(d):first()});
/* a note's kind: of the note being written, or of a new one on the selected text */
const noteBox=()=>POP&&(POP.kind==="new"||POP.kind==="edit")?POP.el:null;
[["fix","Fix"],["love","Love it"],["question","Question"],["typo","Typo"]].forEach(([k,l],i)=>OA.command({title:"Note: "+l,keys:"Alt+"+(i+1),when:()=>!!noteBox()||reading()&&!POP&&!!picked(),run:()=>{
 const el=noteBox();if(el){el.querySelector(`[data-rd-kind="${k}"]`).click();return}
 const p=reading()&&!POP&&picked();if(p)newNote(p,k);else OA.toast("Select some text in a chapter first","warn")}}));
/* N and Shift+N: the open notes of the novel one after the other, from the one shown last while it is on screen, else from
   the place being read; past the chapter's last one into the next chapter that has any */
let NV=null,stepping=false;
const openNotes=l=>l.filter(x=>x.status!=="done"&&x.s!=null);
function onScreen(id){const el=rb().querySelector(`[data-rd-n~="${CSS.escape(id)}"]`);if(!el)return false;const r=el.getBoundingClientRect(),b=rb().getBoundingClientRect();return r.bottom>b.top&&r.top<b.bottom}
async function stepNote(d){if(stepping)return;if(!reading()||!RD){first();return}if(RD.n!==OA.reader.state().n)return;if(dirtyPop())return;closePop();stepping=true;
 try{const rd=RD,l=openNotes(rd.notes).sort((a,b)=>a.s-b.s||a.e-b.e);let i=NV&&NV.rd===rd&&onScreen(NV.id)?l.findIndex(x=>x.id===NV.id):-1;
  if(i>=0)i+=d;else{const p=paras()[firstVisible()],s=p?RD.body.split("\n").slice(0,+p.dataset.p).join("\n").length:0;i=l.findIndex(x=>x.s>=s);if(i<0)i=l.length;if(d<0)i--}
  if(l[i]){showNote(l[i].id);return}
  const r=await OA.call("reading.notes",{book:rd.book});if(RD!==rd||!reading())return;if(r.error){OA.toast(r.error,"error");return}
  const upto=OA.n()>=maxN()?Infinity:OA.n(),far=openNotes(r.notes).filter(x=>x.ch<=upto&&(d>0?x.ch>rd.n:x.ch<rd.n)).sort((a,b)=>d*(a.ch-b.ch||a.s-b.s))[0];
  if(!far){OA.toast(d>0?"No open note after this one":"No open note before this one","");return}
  await openAt(rd.book,far.ch,far.id)}finally{stepping=false}}
function showNote(id){const el=rb().querySelector(`[data-rd-n~="${CSS.escape(id)}"]`);if(!el)return false;el.scrollIntoView({block:"center"});el.classList.add("rd-flash");setTimeout(()=>el.classList.remove("rd-flash"),1600);NV={rd:RD,id};return true}
OA.command({title:"Next note",keys:"N",when:e=>!e.defaultPrevented&&reading()&&!dirtyPop(),run:()=>stepNote(1)});
OA.command({title:"Previous note",keys:"Shift+N",when:e=>!e.defaultPrevented&&reading()&&!dirtyPop(),run:()=>stepNote(-1)});

/* click a highlight: edit the note; click a name: what is known so far */
rb().addEventListener("click",async e=>{if(!RD)return;const sel=getSelection();if(sel&&!sel.isCollapsed)return;
 if(e.target.closest("[data-rd-gonotes]")){e.preventDefault();rdr().classList.remove("on");OA.go("Notes");return}
 const nm=e.target.closest(".rd-name");
 if(nm){const ids=nm.dataset.rdE.split(" "),k=RD.book+"|"+RD.n+"|"+ids.join(","),rect=nm.getBoundingClientRect();
  let c=CARDS[k];if(!c){c=await OA.call("reading.name_card",{book:RD.book,n:RD.n,ids});if(!c.error)CARDS[k]=c}
  if(c.error){OA.toast(c.error,"error");return}nameCard(c,rect);return}
 const hl=e.target.closest(".rd-hl");if(hl){const ids=hl.dataset.rdN.split(" ");editNote(RD.notes.find(x=>x.id===ids[0]),hl.getBoundingClientRect(),ids.length)}});
function nameCard(c,rect){
 const one=x=>{const f=Object.entries(x.fields);
  return`<div class="rd-card"><div class="rd-ch"><b>${esc(x.name)}</b> <span class="pill">${esc(x.type)}</span>${x.dead?' <span class="st dead">dead</span>':""}</div>
  ${x.aliases.length?`<div class="mute">Also: ${esc(x.aliases.join(", "))}</div>`:""}
  <div class="mute">${x.first?`First seen in chapter ${x.first}`+(x.seen>1?`, in ${x.seen} chapters so far`:""):"First seen in this chapter"}</div>
  ${f.length?`<div class="rd-fields">${f.map(([k,v])=>`<span><i>${esc(k.replace(/_/g," "))}</i> ${esc(v)}</span>`).join("")}</div>`:""}
  ${x.rels.length?`<div class="rd-sub">${x.rels.map(r=>`<div>${esc(r.name)}: ${esc(r.value)} <span class="mute">ch ${r.ch}</span></div>`).join("")}</div>`:""}
  ${x.facts.length?`<ul class="rd-facts">${x.facts.map(f=>`<li>${esc(f.text)} <span class="mute">ch ${f.ch}</span></li>`).join("")}</ul>`:""}
  <button class="pbtn" data-rd-ent="${esc(x.id)}">Open card</button></div>`};
 const el=pop("name",(c.cards.length?c.cards.map(one).join(""):'<p class="mute">No card for this name.</p>')+`<div class="mute rd-asof">Known before chapter ${c.upto+1}. Nothing later is shown.</div>`,rect);
 el.querySelectorAll("[data-rd-ent]").forEach(b=>b.onclick=()=>{closePop();rdr().classList.remove("on");jump("e:"+b.dataset.rdEnt)})}
function editNote(x,rect,count){if(!x)return;const st={kind:x.kind},rd=RD;/* the chapter this note belongs to: another may be open when the answer comes */
 const el=pop("edit",`<div class="rd-q">${esc(x.quote.length>160?x.quote.slice(0,157)+"…":x.quote)}</div>${count>1?`<div class="mute">${count} notes overlap here; this is the first.</div>`:""}${kindSeg(x.kind)}
  <textarea rows="3" placeholder="Your note">${esc(x.text||"")}</textarea><div class="mute">${esc(OA.when(x.created))}${x.status==="done"?" &middot; done":""}</div>
  <div class="oabtns"><button class="pbtn" data-rd-x="del">Delete</button><button class="pbtn" data-rd-x="done">${x.status==="done"?"Reopen":"Mark done"}</button><button class="pbtn pri" data-rd-x="save">Save</button></div>`,rect);
 bindKinds(el,st);
 const put=async args=>{const r=await OA.call("reading.note_set",Object.assign({book:rd.book,id:x.id},args));if(r.error){OA.toast(r.error,"error");return}
  const i=rd.notes.findIndex(y=>y.id===x.id);if(i>=0)rd.notes[i]=r.note;if(POP&&POP.el===el)closePop();if(RD===rd)paint(true);OA.invalidate("Notes")};
 el.querySelector('[data-rd-x="save"]').onclick=()=>put({text:el.querySelector("textarea").value,kind:st.kind});
 el.querySelector('[data-rd-x="done"]').onclick=()=>put({status:x.status==="done"?"open":"done"});
 el.querySelector('[data-rd-x="del"]').onclick=async()=>{closePop();if(!await OA.confirm("Delete this note?",{ok:"Delete",danger:true}))return;
  const r=await OA.call("reading.note_del",{book:rd.book,id:x.id});if(r.error){OA.toast(r.error,"error");return}rd.notes=rd.notes.filter(y=>y.id!==x.id);if(RD===rd)paint(true);OA.invalidate("Notes")}}

/* reactions at the end of the chapter */
/* the line about the chapter is saved by itself when the chapter is left: a key press may not cost what was typed */
rb().addEventListener("input",e=>{if(e.target.id==="rdRText"&&RD)RD.line=e.target.value});
let KEEPING=null;   /* the chapter's own reading waits for this, so it never shows the line from before */
function keepLine(){const rd=RD;if(!rd||rd.line==null)return;const text=rd.line,was=rd.reaction||{};rd.line=null;if(text===(was.text||""))return;
 const put=async()=>{const job=OA.call("reading.react",{book:rd.book,n:rd.n,r:was.r||"",text});KEEPING=job;const x=await job;if(KEEPING===job)KEEPING=null;
  if(!x.error){rd.reaction=x.reaction;OA.invalidate("Notes");OA.toast(`Your line about chapter ${rd.n} is saved`,"ok");return}
  if(await OA.confirm(`Your line about chapter ${rd.n} could not be saved: ${x.error}. It says: ${text}`,{title:"Not saved yet",ok:"Try again",cancel:"Drop it"}))return put()};put()}
rb().addEventListener("click",async e=>{const b=e.target.closest("[data-rd-react]"),sv=e.target.closest("#rdRSave");if(!RD||(!b&&!sv))return;
 const rd=RD,cur=rd.reaction||{},r=b?(cur.r===b.dataset.rdReact?"":b.dataset.rdReact):(cur.r||""),text=($("rdRText")||{}).value||"";
 const x=await OA.call("reading.react",{book:rd.book,n:rd.n,r,text});if(x.error){OA.toast(x.error,"error");return}rd.reaction=x.reaction;if(rd.line===text)rd.line=null;OA.invalidate("Notes");if(RD!==rd)return;
 {const i=$("rdRText");if(i)i.defaultValue=(x.reaction||{}).text||""}
 rb().querySelectorAll("[data-rd-react]").forEach(y=>y.classList.toggle("on",!!x.reaction&&y.dataset.rdReact===x.reaction.r));
 const m=$("rdRMsg");if(m)m.textContent=x.reaction?"Saved "+OA.when(x.reaction.at):"Cleared"});
rb().addEventListener("keydown",e=>{if(e.target.id==="rdRText"&&e.key==="Enter"){e.preventDefault();$("rdRSave").click()}});

/* ---------- reader tools: settings, listen, versions ---------- */
OA.reader.tool({title:"Reader settings",icon:"Aa",run:async()=>{await prefs();const btn=document.querySelector('.rbar .oatool[title="Reader settings"]');
 const seg=(k,opts)=>`<div class="seg2">${opts.map(([v,l])=>`<button data-rd-p="${k}" data-v="${v}" class="${String(P[k])===String(v)?"on":""}">${l}</button>`).join("")}</div>`;
 const el=pop("prefs",`<div class="rd-prefs"><label>Font</label>${seg("font",[["serif","Serif"],["sans","Sans"],["book","Book"],["mono","Mono"]])}
  <label>Size <b id="rdSzV">${P.size}px</b></label><input type="range" id="rdSz" min="13" max="30" value="${P.size}">
  <label>Line width <b id="rdWdV">${P.width}px</b></label><input type="range" id="rdWd" min="420" max="1200" step="20" value="${P.width}">
  <label>Line spacing</label>${seg("leading",[["tight","Tight"],["normal","Normal"],["loose","Loose"]])}
  <label>Letter spacing</label>${seg("spacing",[["normal","Normal"],["wide","Wider"]])}
  <label>Theme</label>${seg("theme",[["auto","App"],["dark","Dark"],["light","Light"],["sepia","Sepia"]])}
  <label>Preview</label>${seg("phone",[["false","Full width"],["true","Phone width"]])}</div>`,btn?btn.getBoundingClientRect():{left:innerWidth-300,top:60,bottom:60});
 el.querySelectorAll("[data-rd-p]").forEach(b=>b.onclick=()=>{const k=b.dataset.rdP,v=k==="phone"?b.dataset.v==="true":b.dataset.v;setPrefs({[k]:v});
  el.querySelectorAll(`[data-rd-p="${k}"]`).forEach(x=>x.classList.toggle("on",x===b))});
 const sz=el.querySelector("#rdSz"),wd=el.querySelector("#rdWd");[sz,wd].forEach(x=>{if(typeof pf==="function")pf(x)});
 sz.oninput=()=>{if(typeof pf==="function")pf(sz);el.querySelector("#rdSzV").textContent=sz.value+"px";setPrefs({size:+sz.value})};
 wd.oninput=()=>{if(typeof pf==="function")pf(wd);el.querySelector("#rdWdV").textContent=wd.value+"px";setPrefs({width:+wd.value})}},when:s=>s.kind==="chapter"});
OA.reader.tool({title:"Listen",icon:"Listen",run:()=>showListen(),when:s=>s.kind==="chapter"});
OA.reader.tool({title:"Versions",icon:"Versions",run:s=>compareModal(s.n),when:s=>s.kind==="chapter"});

/* ---------- listen (the WebView's speechSynthesis and the voices installed on this PC) ---------- */
const SP={on:false,paused:false,i:0,run:0};let LBAR=null;
const synth=()=>window.speechSynthesis||null;
function voices(){const s=synth();if(!s)return Promise.resolve([]);const v=s.getVoices();if(v.length)return Promise.resolve(v);
 return new Promise(res=>{let done=false;const fin=()=>{if(done)return;done=true;res(s.getVoices())};s.addEventListener("voiceschanged",fin,{once:true});setTimeout(fin,1500)})}
async function showListen(){if(!RD)return;await prefs();hideListen();const panel=rdr().querySelector(".rpanel");
 LBAR=document.createElement("div");LBAR.className="rd-listen";panel.appendChild(LBAR);
 if(!synth()){LBAR.innerHTML=`<span class="mute">This window can't read aloud.</span><button class="pbtn" data-rd-l="close">Close</button>`;bindListen();return}
 LBAR.innerHTML='<span class="mute">Looking for voices…</span>';const vs=await voices();if(!LBAR)return;
 if(!vs.length){LBAR.innerHTML=`<span class="mute">No voice is installed on this PC. Add one in Windows Settings, Time &amp; language, Speech, then open the reader again.</span><button class="pbtn" data-rd-l="close">Close</button>`;bindListen();return}
 const want=vs.find(v=>v.name===P.voice)||vs.find(v=>v.default)||vs[0];
 LBAR.innerHTML=`<select id="rdVoice" title="Voice">${vs.map(v=>`<option value="${esc(v.name)}" ${v===want?"selected":""}>${esc(v.name)}${v.lang?" ("+esc(v.lang)+")":""}</option>`).join("")}</select>
  <select id="rdRate" title="Speed">${[0.75,1,1.25,1.5,1.75,2].map(r=>`<option value="${r}" ${+P.rate===r?"selected":""}>${r}x</option>`).join("")}</select>
  <button class="pbtn pri" data-rd-l="play">Play</button><button class="pbtn" data-rd-l="stop">Stop</button><span class="mute" id="rdLMsg">From the first paragraph on screen.</span><button class="pbtn" data-rd-l="close">Close</button>`;
 bindListen();
 LBAR.querySelector("#rdVoice").onchange=e=>{setPrefs({voice:e.target.value});if(SP.on&&!SP.paused)speakFrom(SP.i)};
 LBAR.querySelector("#rdRate").onchange=e=>{setPrefs({rate:+e.target.value});if(SP.on&&!SP.paused)speakFrom(SP.i)}}
function bindListen(){LBAR.querySelectorAll("[data-rd-l]").forEach(b=>b.onclick=()=>{const a=b.dataset.rdL;
 if(a==="close"){stopSpeak();hideListen()}else if(a==="stop")stopSpeak();
 else if(a==="play"){if(SP.on&&!SP.paused){synth().pause();SP.paused=true}else if(SP.on&&SP.paused){synth().resume();SP.paused=false}else speakFrom(firstVisible());paintListen()}})}
function paintListen(){if(!LBAR)return;const p=LBAR.querySelector('[data-rd-l="play"]');if(p)p.textContent=SP.on&&!SP.paused?"Pause":SP.on?"Resume":"Play";
 const m=LBAR.querySelector("#rdLMsg");if(m)m.textContent=SP.on?(SP.paused?"Paused":"Reading paragraph "+(SP.i+1)+" of "+paras().length):"From the first paragraph on screen."}
function hideListen(){if(LBAR){LBAR.remove();LBAR=null}}
const paras=()=>[...rb().querySelectorAll(".rd-p")];
function firstVisible(){const top=rb().getBoundingClientRect().top;const ps=paras();const i=ps.findIndex(p=>p.getBoundingClientRect().bottom>top+4);return Math.max(0,i)}
function speakFrom(i){const s=synth();if(!s||!RD)return;s.cancel();s.resume();/* cancel() leaves a paused voice paused */const run=++SP.run,ps=paras();SP.on=true;SP.paused=false;
 const next=k=>{if(run!==SP.run)return;paras().forEach(p=>p.classList.remove("rd-speak"));if(k>=ps.length){stopSpeak();return}
  SP.i=k;const p=ps[k];p.classList.add("rd-speak");const r=p.getBoundingClientRect(),b=rb().getBoundingClientRect();if(r.top<b.top||r.bottom>b.bottom)p.scrollIntoView({block:"center",behavior:"smooth"});
  const u=new SpeechSynthesisUtterance(p.textContent);const vs=s.getVoices(),v=vs.find(x=>x.name===P.voice);if(v)u.voice=v;u.rate=+P.rate||1;
  u.onend=()=>next(k+1);u.onerror=e=>{if(run===SP.run&&e.error!=="interrupted"&&e.error!=="canceled"){OA.toast("Listen stopped: "+e.error,"error");stopSpeak()}};
  s.speak(u);paintListen()};
 next(i)}
function stopSpeak(){SP.run++;SP.on=false;SP.paused=false;const s=synth();if(s){try{s.cancel();s.resume()}catch(e){}}document.querySelectorAll(".rd-speak").forEach(p=>p.classList.remove("rd-speak"));paintListen()}
window.addEventListener("beforeunload",stopSpeak);

/* ---------- version compare ---------- */
function diffHtml(r,only){if(r.error)return`<p class="mute">${esc(r.error)}</p>`;if(r.same)return'<div class="empty">These two versions have the same words.</div>';
 const out=r.ops.map(([o,t])=>{if(o==="+")return`<ins>${esc(t)}</ins>`;if(o==="-")return`<del>${esc(t)}</del>`;
  if(only&&t.length>240){const w=words(t);return esc(t.slice(0,100))+`<span class="rd-skip"> … ${w===1?"1 word":w+" words"} the same … </span>`+esc(t.slice(-100))}return esc(t)}).join("");
 return`<p class="mute rd-dsum">${plural(r.removed,"word")} taken out, ${r.added} put in. Left version ${plural(r.words_a,"word")}, right ${r.words_b}.</p><div class="rd-diff">${out}</div>`}
async function compareModal(n){const book=OA.cur();const v=await OA.call("reading.versions",{book,n});if(v.error){OA.toast(v.error,"error");return}
 const vs=v.versions,note=v.note?`<p class="mute">${esc(v.note)}</p>`:"";if(vs.length<2){OA.modal(`${note}<div class="empty">Only one version of chapter ${n} exists. Saved versions, drafts in briefs/ and backups show up here when there are some.</div>`,{title:"Versions of chapter "+n});return}
 const opt=sel=>vs.map(x=>`<option value="${esc(x.id)}" ${x.id===sel?"selected":""}>${esc(x.label)} (${esc(OA.when(x.at))})</option>`).join("");
 const a0=(vs.find(x=>x.kind!=="current")||vs[1]).id,b0=vs[0].id;
 const m=OA.modal(`${note}<div class="rd-cmp"><select id="rdCA">${opt(a0)}</select><span class="mute">against</span><select id="rdCB">${opt(b0)}</select><label class="rd-only"><input type="checkbox" id="rdCO" checked> Only changes</label></div><div id="rdCOut"><div class="empty">Comparing…</div></div>`,{title:"Compare versions of chapter "+n,wide:true});
 let seq=0;const run=async()=>{const my=++seq,a=m.el.querySelector("#rdCA").value,b=m.el.querySelector("#rdCB").value,out=m.el.querySelector("#rdCOut");
  if(a===b){out.innerHTML='<div class="empty">Pick two different versions.</div>';return}out.innerHTML='<div class="empty">Comparing…</div>';
  const r=await OA.call("reading.compare",{book,n,a,b});if(my===seq&&out.isConnected)out.innerHTML=diffHtml(r,m.el.querySelector("#rdCO").checked)};
 m.el.querySelectorAll("select,input").forEach(x=>x.onchange=run);run()}

/* ---------- clipboard ---------- */
async function copy(text){try{await navigator.clipboard.writeText(text);return true}catch(e){}
 const t=document.createElement("textarea");t.value=text;t.style.cssText="position:fixed;left:-9999px;top:0";document.body.appendChild(t);t.select();let ok=false;try{ok=document.execCommand("copy")}catch(e){}t.remove();return ok}

/* ---------- opening chapters from views ---------- */
async function openAt(book,n,noteId){if(book&&book!==cur){await loadBook(book,false);if(cur!==book)return}if(!D||!D.chapters.some(c=>c.n===n&&c.words)){OA.toast(`Chapter ${n} has no text to open`,"warn");return}
 PENDING=noteId||null;openChapter(n)}
async function continueReading(){const book=OA.cur();if(!book)return;const r=await OA.call("reading.continue",{book});if(r.error||!r.n){OA.toast(r.error||r.why||"Nothing to read yet","warn");return}openAt(book,r.n)}
OA.command({title:"Continue reading",run:continueReading});
/* for 25-finding.js: the reader's popover, and opening a chapter at a place (an offset in the text, or a scroll) */
OA.readerPop={open:pop,close:closePop,offsetIn,firstVisible,place,keepLine,data:()=>RD};
OA.readerAt=(book,n,where)=>{JUMP=Object.assign({n},where);return openAt(book,n)};
OA.command({title:"Export notes for Claude",run:()=>exportNotes()});
async function exportNotes(){const book=OA.cur();const r=await OA.call("reading.notes_export",{book});if(r.error){OA.toast("Export failed: "+r.error,"error");return}
 const ok=await copy(r.text);OA.toast((ok?`Copied ${r.count===1?"1 open note":r.count+" open notes"}. `:"Could not copy to the clipboard. ")+"Saved to "+r.rel,ok?"ok":"warn")}

/* ---------- Overview card: continue reading and open notes ---------- */
OA.overviewCard({order:5,span:4,render(n){const b=OA.cur();if(!b||!D||!D.chapters.some(c=>c.words))return"";const c=CONT[b];
 if(c===undefined){CONT[b]=null;Promise.all([OA.call("reading.continue",{book:b}),OA.call("reading.notes",{book:b})]).then(([x,y])=>{
  CONT[b]={x,open:y.notes?y.notes.filter(z=>z.status!=="done").length:0};if(OA.tab()==="Overview"&&OA.cur()===b)OA.invalidate("Overview")});}
 const x=c&&c.x;const where=x&&x.n?`${esc(chTitle(x.n))}${x.frac>0.02?` <span class="mute">(${Math.round(x.frac*100)}% read)</span>`:x.fresh?' <span class="mute">(start)</span>':""}`:'<span class="mute">…</span>';
 return`<div class="chead"><h3>Reading</h3></div><p style="margin:0 0 10px">${where}</p><div class="rd-btnrow"><button class="pbtn pri" data-rd-cont="1">Continue reading</button><button class="pbtn" data-rd-notes="1">${c?c.open+(c.open===1?" open note":" open notes"):"Notes"}</button></div>`}});
document.addEventListener("click",e=>{if(e.target.closest("[data-rd-cont]"))continueReading();else if(e.target.closest("[data-rd-notes]"))OA.go("Notes")});

/* ---------- Notes view ---------- */
async function loadNotes({book}){const [a,c]=await Promise.all([OA.call("reading.notes",{book}),OA.call("reading.continue",{book})]);if(a.error)return a;a.cont=c;return a}
function renderNotes(n,d){const all=d.notes,full=n>=maxN(),shown=all.filter(x=>full||x.ch<=n),hid=all.length-shown.length;
 const f=shown.filter(x=>(NOTESF.status==="all"||(NOTESF.status==="done")===(x.status==="done"))&&(!NOTESF.kind||x.kind===NOTESF.kind));
 const open=shown.filter(x=>x.status!=="done").length,changed=shown.filter(x=>x.where==="changed"||x.where==="missing").length;
 const rx=Object.entries(d.reactions||{}).map(([k,v])=>[+k,v]).filter(([k])=>full||k<=n);
 const by={};for(const x of f)(by[x.ch]=by[x.ch]||[]).push(x);
 const cont=d.cont&&d.cont.n?`Continue ${esc(chTitle(d.cont.n))}${d.cont.frac>0.02?" ("+Math.round(d.cont.frac*100)+"%)":""}`:"Continue reading";
 const seg=(k,opts)=>`<div class="seg2">${opts.map(([v,l])=>`<button data-rd-f="${k}" data-v="${v}" class="${NOTESF[k]===v?"on":""}">${l}</button>`).join("")}</div>`;
 const head=`<section class="card span12 m12"><div class="chead"><h3>Notes</h3><div class="rd-btnrow"><button class="pbtn" data-rd-cont="1">${cont}</button><button class="pbtn pri" id="rdExport" ${open?"":"disabled"}>Export for Claude</button></div></div>
  <div class="kpis rd-kpis"><div class="kpi"><b>${open}</b><i>open</i></div><div class="kpi"><b>${shown.length-open}</b><i>done</i></div><div class="kpi"><b>${changed}</b><i class="${changed?"bad":""}">text changed</i></div><div class="kpi"><b>${rx.length}</b><i>chapter reactions</i></div></div>
  <div class="rd-filt">${seg("status",[["open","Open"],["done","Done"],["all","All"]])}${seg("kind",[["","Every kind"],...Object.entries(KIND)])}</div>
  <p class="mute" style="margin:10px 0 0">Select text in the reader to add a note. Export for Claude writes the open notes as a fix list to <code>app/notes-open.md</code> and copies it.${hid?` ${hid===1?"1 note":hid+" notes"} after chapter ${n} ${hid===1?"is":"are"} hidden by the slider.`:""}</p></section>`;
 if(!all.length&&!rx.length)return`<div class="ov">${head}<section class="card span12 m12"><div class="empty">No notes yet. Open a chapter, select some text and pick Fix, Love it, Question or Typo. Reactions at the end of each chapter show here too.</div></section></div>`;
 const chs=[...new Set([...Object.keys(by).map(Number),...(NOTESF.status!=="done"&&!NOTESF.kind?rx.map(([k])=>k):[])])].sort((a,b)=>a-b);
 const body=chs.map(c=>{const r=(d.reactions||{})[c];
  return`<section class="card span12 m12 rd-chnotes"><div class="chead"><h3><a href="#" data-rd-open="${c}">${esc(chTitle(c))}</a></h3>${r&&r.r?`<span class="pill rd-r-${esc(r.r)}">${esc((REACT.find(x=>x[0]===r.r)||[0,r.r])[1])}</span>`:""}</div>
  ${r&&r.text?`<p class="rd-rline">${esc(r.text)}</p>`:""}
  ${(by[c]||[]).sort((a,b)=>(a.s??1e9)-(b.s??1e9)).map(x=>`<div class="rd-note${x.status==="done"?" done":""}"><span class="rd-kind k-${esc(x.kind)}">${esc(KIND[x.kind]||x.kind)}</span>
   <div class="rd-nbody"><div class="rd-nq">“${esc(x.quote.length>300?x.quote.slice(0,297)+"…":x.quote)}”</div>${x.text?`<div>${esc(x.text)}</div>`:""}
   ${x.where==="changed"||x.where==="missing"?`<div class="rd-changed">Text changed: this quote is no longer in the chapter${x.where==="missing"?" (the chapter file is gone)":""}. The note is kept.</div>`:""}</div>
   <div class="rd-nact"><button class="pbtn" data-rd-go="${esc(x.id)}" data-c="${c}" ${x.s==null?"disabled":""}>Show</button><button class="pbtn" data-rd-tog="${esc(x.id)}">${x.status==="done"?"Reopen":"Done"}</button><button class="pbtn" data-rd-del="${esc(x.id)}">Delete</button></div></div>`).join("")}</section>`}).join("");
 return`<div class="ov">${head}${body||'<section class="card span12 m12"><div class="empty">No notes match this filter.</div></section>'}</div>`}
function afterNotes(root,n,d){if(!d||!d.notes)return;const book=OA.cur();
 root.querySelectorAll("[data-rd-f]").forEach(b=>b.onclick=()=>{NOTESF[b.dataset.rdF]=b.dataset.v;render()});
 const ex=root.querySelector("#rdExport");if(ex)ex.onclick=exportNotes;
 root.querySelectorAll("[data-rd-open]").forEach(a=>a.onclick=e=>{e.preventDefault();openAt(book,+a.dataset.rdOpen)});
 root.querySelectorAll("[data-rd-go]").forEach(b=>b.onclick=()=>openAt(book,+b.dataset.c,b.dataset.rdGo));
 root.querySelectorAll("[data-rd-tog]").forEach(b=>b.onclick=async()=>{const x=d.notes.find(y=>y.id===b.dataset.rdTog);
  const r=await OA.call("reading.note_set",{book,id:x.id,status:x.status==="done"?"open":"done"});if(r.error){OA.toast(r.error,"error");return}OA.invalidate("Notes")});
 root.querySelectorAll("[data-rd-del]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Delete this note?",{ok:"Delete",danger:true}))return;
  const r=await OA.call("reading.note_del",{book,id:b.dataset.rdDel});if(r.error){OA.toast(r.error,"error");return}OA.invalidate("Notes")})}
OA.view({name:"Notes",group:"Read",order:20,load:loadNotes,render:renderNotes,after:afterNotes});

/* ---------- Drafts view: blind picker and version compare ---------- */
function reveal(p){return`<div class="rd-reveal"><div><b>You picked draft ${esc(p.chose.letter)}</b>: ${esc(p.chose.writer)} <span class="mute">${esc(p.chose.file)}</span></div>
 <div class="mute">The other was draft ${esc(p.other.letter)}: ${esc(p.other.writer)} <span class="mute">${esc(p.other.file)}</span></div>
 ${p.why?`<div>Why: ${esc(p.why)}</div>`:""}<div class="mute">${p.in_chapter?`The chapter file now has the text of draft ${esc(p.in_chapter)}.`:"Neither draft matches the chapter file word for word."} Picking never changes the chapter.</div>
 ${p.judge&&p.judge.length?`<div class="rd-judge"><div class="mute">In feedback/draft-picks.md:</div>${p.judge.map(l=>`<div>${esc(l)}</div>`).join("")}</div>`:""}</div>`}
function renderDrafts(n,d){const full=n>=maxN(),pairs=d.pairs.filter(p=>full||p.ch<=n);const chs=(D.chapters||[]).filter(c=>c.words&&(full||c.n<=n));
 const blind=pairs.length?pairs.map(p=>`<div class="rd-pair"><div class="rd-ph"><b>${esc(p.label)}</b>${p.picked?`<span class="pill">picked ${esc(OA.when(p.picked.at||""))}</span>`:'<span class="pill">not picked</span>'}<button class="pbtn ${p.picked?"":"pri"}" data-rd-blind="${esc(p.pair)}">${p.picked?"Pick again":"Pick blind"}</button></div>${p.picked?reveal(p.picked):""}</div>`).join("")
  :`<div class="empty">No draft pairs${full?"":" up to chapter "+n}. Key chapters get two drafts, <code>briefs/draft-NNNN-a.md</code> and <code>-b.md</code>; they appear here to pick from without knowing who wrote which.</div>`;
 const cmp=chs.length?`<div class="rd-cmp"><select id="rdCmpCh">${chs.map(c=>`<option value="${c.n}">${esc(chTitle(c.n))}</option>`).join("")}</select><button class="pbtn" id="rdCmpGo">Compare versions</button></div><p class="mute">Word by word, between the chapter file, its saved versions, its drafts in briefs/ and its backups.</p>`
  :'<div class="empty">No written chapters yet.</div>';
 return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Blind draft picker</h3></div><p class="mute" style="margin:0 0 10px">Two drafts side by side in random order. Who wrote which is shown only after you pick. Your pick is saved in the app and never replaces a chapter.</p>${blind}</section>
 <section class="card span12 m12"><div class="chead"><h3>Compare versions</h3></div>${cmp}</section></div>`}
function afterDrafts(root,n,d){if(!d||!d.pairs)return;const book=OA.cur();
 root.querySelectorAll("[data-rd-blind]").forEach(b=>b.onclick=()=>blindModal(book,b.dataset.rdBlind));
 const go=root.querySelector("#rdCmpGo");if(go)go.onclick=()=>compareModal(+root.querySelector("#rdCmpCh").value)}
async function blindModal(book,pair){const r=await OA.call("reading.blind",{book,pair});if(r.error){OA.toast(r.error,"error");return}
 const col=(s,x,i)=>`<div class="rd-bcol"><div class="rd-bh"><b>Draft ${i}</b><span class="mute">${x.words} words</span><button class="pbtn pri" data-rd-pick="${s}">Pick draft ${i}</button></div><div class="rd-btext">${esc(x.text)}</div></div>`;
 const m=OA.modal(`<div class="rd-blind">${col("L",r.left,1)}${col("R",r.right,2)}</div><input type="text" id="rdWhy" maxlength="1000" placeholder="Why this one? (optional)" class="rd-why">`,{title:"Chapter "+r.ch+": pick the draft you like more",wide:true,sticky:true});
 m.root.querySelector(".oampanel").classList.add("rd-bpanel");
 m.el.querySelectorAll("[data-rd-pick]").forEach(b=>b.onclick=async()=>{const x=await OA.call("reading.pick",{book,token:r.token,side:b.dataset.rdPick,why:m.el.querySelector("#rdWhy").value});
  if(x.error){OA.toast(x.error,"error");return}m.el.innerHTML=reveal(x.picked);OA.invalidate("Drafts")})}
OA.view({name:"Drafts",group:"Read",order:30,load:({book})=>OA.call("reading.drafts",{book}),render:renderDrafts,after:afterDrafts});

/* ---------- Reader diary view ---------- */
function renderDiary(n,d){const full=n>=maxN(),rows=d.rows.filter(r=>full||r.n<=n);
 const bad=d.bad.length?`<section class="card span12 m12"><b style="color:var(--badfg)">Diaries that could not be read</b>${d.bad.map(([k,m])=>`<div class="mute">${k}: ${esc(m)}</div>`).join("")}</section>`:"";
 if(!rows.length)return`<div class="ov">${bad}<section class="card span12 m12"><div class="empty">No reading diary yet${full?"":" up to chapter "+n}. The cold reader writes one per chapter in <code>reader/NNNN.yaml</code> (run <code>novel.py readpack N</code>, then the cold-reader agent); what it hoped, feared and guessed shows here next to the plan.</div></section></div>`;
 const PL={goal:"Goal",dread:"Dread",clash:"Clash",payoff_type:"Payoff",hook_type:"Hook"};
 return`<div class="ov">${bad}${rows.slice().reverse().map(r=>`<section class="card span12 m12 rd-diary"><div class="chead"><h3><a href="#" data-rd-open="${r.n}">${esc(chTitle(r.n))}</a></h3></div>
  ${r.felt?`<p class="rd-felt">${esc(r.felt)}</p>`:""}<div class="rd-dgrid"><div>${d.labels.filter(([k])=>r.lists[k]&&r.lists[k].length).map(([k,l])=>`<div class="rd-dl"><div class="rd-dk">${esc(l)}</div><ul>${r.lists[k].map(t=>`<li>${esc(t)}</li>`).join("")}</ul></div>`).join("")||'<div class="mute">Nothing listed.</div>'}</div>
  <div class="rd-plan"><div class="rd-dk">The plan</div>${Object.keys(r.plan).length?Object.entries(r.plan).map(([k,v])=>`<div><i>${esc(PL[k]||k)}</i> ${esc(v)}</div>`).join(""):'<div class="mute">No plan entry for this chapter.</div>'}</div></div></section>`).join("")}</div>`}
OA.view({name:"Reader diary",group:"Read",order:40,load:({book})=>OA.call("reading.diary",{book}),render:renderDiary,
 after:(root)=>root.querySelectorAll("[data-rd-open]").forEach(a=>a.onclick=e=>{e.preventDefault();openAt(OA.cur(),+a.dataset.rdOpen)})});

/* ---------- Search view: find everywhere ---------- */
const KL={chapter:"Chapter",note:"Note",fact:"Fact",card:"Card"};
function results(){const r=SR.r;if(!SR.q.trim())return'<div class="empty">Search chapters, notes, facts and cards in every novel.</div>';
 if(!r)return'<div class="empty">Searching…</div>';if(r.error)return`<div class="empty">${esc(r.error)}</div>`;if(r.why)return`<div class="empty">${esc(r.why)}</div>`;
 const note=r.note?`<p class="mute">${esc(r.note)}</p>`:"";
 if(!r.results.length)return note+`<div class="empty">Nothing found for “${esc(SR.q)}”.${r.hidden?` ${r.hidden===1?"1 match after the slider's chapter is":r.hidden+" matches after the slider's chapter are"} hidden.`:""}</div>`;
 const by={};for(const x of r.results)(by[x.book]=by[x.book]||{label:x.label,xs:[]}).xs.push(x);
 return note+`<p class="mute">${r.total===1?"1 match":r.total+" matches"}${r.total>r.results.length?`, first ${r.results.length} shown`:""}${r.hidden?`; ${r.hidden} after the slider's chapter hidden`:""}.</p>`+Object.entries(by).map(([b,g])=>`<div class="rd-sbook"><div class="rd-dk">${esc(g.label)}</div>${g.xs.map(x=>{const i=r.results.indexOf(x);
  return`<div class="rd-hit" data-oakey data-rd-hit="${i}"><span class="pill">${esc(KL[x.kind]||x.kind)}</span><b>${esc(x.title)}</b><span class="rd-snip">${esc(x.pre)}<mark>${esc(x.hit)}</mark>${esc(x.post)}</span></div>`}).join("")}</div>`).join("")}
async function runSearch(){const my=++SR.seq,q=SR.q.trim();const box=$("rdSRes");if(q.length<2){SR.r=q?{why:"Type at least 2 letters."}:null;if(box)box.innerHTML=results();return}
 SR.r=null;if(box)box.innerHTML=results();const r=await OA.call("reading.search",{q,book:OA.cur(),n:OA.n()>=maxN()?null:OA.n()});if(my!==SR.seq)return;SR.r=r;const b2=$("rdSRes");if(b2)b2.innerHTML=results()}
function renderSearch(n){const at_=OA.cur()+"|"+n;if(SR.at!==at_){SR.at=at_;SR.r=null;SR.seq++}return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Find everywhere</h3></div><input type="search" id="rdSQ" class="rd-sq" placeholder="Words to find in every novel" value="${esc(SR.q)}" autocomplete="off">${OA.searchExtra?OA.searchExtra.html():""}<div id="rdSRes">${results()}</div></section></div>`}
let sT=0;
function afterSearch(root,n){const i=root.querySelector("#rdSQ");if(!i)return;if(document.activeElement===document.body||!document.activeElement)i.focus({preventScroll:true});
 i.oninput=()=>{SR.q=i.value;clearTimeout(sT);sT=setTimeout(runSearch,220)};
 if(OA.searchExtra)OA.searchExtra.after(root,i);
 OA.q(root,"#rdSRes").onclick=async e=>{const h=e.target.closest("[data-rd-hit]");if(!h||!SR.r)return;const x=SR.r.results[+h.dataset.rdHit];
  if(x.kind==="card"){if(x.book!==cur){await loadBook(x.book,false);if(cur!==x.book)return}jump("e:"+x.id);return}
  if(x.ch!=null)openAt(x.book,x.ch,x.kind==="note"?x.id:null)};
 if(SR.q&&!SR.r)runSearch()}
OA.view({name:"Search",group:"Read",order:50,render:renderSearch,after:afterSearch});
{const run=()=>{OA.go("Search");setTimeout(()=>{const i=$("rdSQ");if(i)i.focus()},30)};
 try{OA.command({title:"Find everywhere",keys:"Ctrl+Shift+F",run})}catch(e){OA.command({title:"Find everywhere",run})}}
})();
