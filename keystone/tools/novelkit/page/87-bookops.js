/* Big operations on a novel (batch H5): split a chapter, join two chapters, bring in a finished text, the list of terms for a
   translation. Actions: features/bookops.py. Nothing here changes a file before the last button of its dialog. */
(function(){
"use strict";
const esc=OA.esc,say=(n,w)=>`${(+n).toLocaleString("en-US")} ${w}${+n===1?"":"s"}`;
const list=(rows,cls)=>rows.length?`<ul class="${cls||""}">${rows.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:"";
const $q=(r,s)=>OA.q(r,s);
let BUSY=false;                 /* a split, join, undo or import is being made */

/* ---------- split and join, from the reader ---------- */
function lineHere(){
 const s=window.getSelection(),a=s&&s.rangeCount&&!s.isCollapsed?s.getRangeAt(0).startContainer:null;
 const p=a&&(a.nodeType===1?a:a.parentElement)&&(a.nodeType===1?a:a.parentElement).closest("#rbody .rd-p");
 const el=p||document.querySelectorAll("#rbody .rd-p")[OA.readerPop.firstVisible()];return el&&el.dataset.p!=null?+el.dataset.p:-1}
async function menu(st){
 const book=st.book||OA.cur(),n=st.n,line=lineHere(),btn=document.querySelector('.rbar .oatool[title="Split or join"]');
 const last=(await OA.call("bookops.last",{book})).last;if(!OA.reader.isOpen())return;
 const el=OA.readerPop.open("split",`<div class="bo-menu"><button class="pbtn" id="boSplit">Split here…</button><button class="pbtn" id="boJoin">Join with the next…</button>
  <p class="mute">Both show what will move before anything changes.</p>${lastHtml(last)}</div>`,btn?btn.getBoundingClientRect():{left:innerWidth-300,top:60,bottom:60});
 $q(el,"#boSplit").onclick=()=>{OA.readerPop.close();splitDialog(book,n,line)};
 $q(el,"#boJoin").onclick=()=>{OA.readerPop.close();joinDialog(book,n)};
 $q(el,"#boUndo").onclick=()=>{OA.readerPop.close();undo(book)}}
const lastWords=l=>l.op==="split"?`Chapter ${l.n} was split`:`Chapters ${l.n} and ${l.n+1} were joined`;
const lastHtml=l=>!l?"":`<div class="bo-last"><span class="mute">${esc(lastWords(l))}, ${esc(OA.when(l.at))}.</span> ${l.why?`<span class="mute">${esc(l.why)}</span>`:'<button class="pbtn" id="boUndo">Undo it</button>'}</div>`;
OA.reader.tool({title:"Split or join",icon:"Split",run:menu,when:s=>s.kind==="chapter"});

/* the reading place goes out first: later it would arrive with the old number */
async function settle(){const rd=OA.readerPop.data();if(rd&&rd.frac!=null){const a={book:rd.book,n:rd.n,frac:rd.frac};rd.frac=null;await OA.call("reading.pos",a)}}
function shutReader(){const rd=OA.readerPop.data();if(rd)rd.frac=null;if(OA.reader.isOpen()){const c=document.getElementById("rclose");if(c)c.click()}}
/* old number -> new one after a split or join at n; an undo is the other one of the two */
const shift=(op,n)=>ch=>ch>n?ch+(op==="split"?1:-1):ch;
OA.onMoved((book,one)=>{if(OA.cur()!==book)return;if(T.chapter)T.chapter=one(T.chapter);T.result=null});
async function after(book,n,op,at){shutReader();OA.moved(book,shift(op,at));if(OA.reload)await OA.reload();else OA.invalidate();if(n&&OA.cur()===book)OA.readerAt(book,n)}
async function undo(book){if(BUSY)return;BUSY=true;await settle();const r=await OA.call("bookops.undo",{book});BUSY=false;
 if(r.error){OA.toast(r.error,"error");return}
 OA.undoClear();await after(book,r.n,r.op==="split"?"join":"split",r.n);OA.toast(r.op==="split"?`Chapter ${r.n} is whole again. Everything is back as it was.`:`Chapters ${r.n} and ${r.n+1} are apart again. Everything is back as it was.`,"ok")}
OA.command({title:"Undo the last split or join",run:async()=>{const book=OA.cur();if(!book){OA.toast("Open a novel first","warn");return}
 const got=await OA.call("bookops.last",{book}),l=got.last;if(!l){OA.toast(got.why||got.error||"There is no split or join to undo","warn");return}
 if(l.why){OA.toast(l.why,"warn");return}
 if(await OA.confirm(`${lastWords(l)}, ${OA.when(l.at)}. Put everything back as it was before?`,{ok:"Undo it",title:"Undo the last split or join"}))undo(book)}});

function lookHtml(r){const j=r.op==="join",w=r.words;
 const sum=j?`Chapter ${r.n+1} goes into chapter ${r.n}, which then has ${say(w[0],"word")}.`:`Chapter ${r.n} keeps ${say(w[0],"word")}. Chapter ${r.n+1} gets ${say(w[1],"word")}.`;
 const rest=j?r.last-r.n-1:r.last-r.n;
 return`<p>${sum} ${rest>0?`${say(rest,"later chapter")} ${rest===1?"moves":"move"} ${j?"down":"up"} by one number.`:"No later chapter moves."}</p>
 ${r.warn.length?`<div class="bo-warn" role="note">${list(r.warn)}</div>`:""}
 <h4>What moves</h4>${r.rows.length?`<div class="bo-rows">${r.rows.map(x=>`<div><span>${esc(x.what)}${x.text?` <span class="mute">${esc(x.text)}</span>`:""}</span><b>${(+x.count).toLocaleString("en-US")}</b></div>`).join("")}</div>`:'<p class="mute">Only the text itself.</p>'}
 <h4>What does not move</h4>${list(r.left,"bo-left")}
 <p class="mute">A checkpoint of the whole novel is made first. If anything goes wrong on the way, everything is put back. You can undo it as long as nothing else in the novel changed.</p>`}
function lookStep(m,r,back,go,label,doing){
 m.el.innerHTML=lookHtml(r)+`<div class="bo-foot">${r.type!=null?`<div class="bo-type"><label for="boType">Readers already have these chapters. Type <b>${r.type}</b>, the chapter's number, to go on.</label><input type="text" class="oafield" id="boType" inputmode="numeric" maxlength="6" autocomplete="off"></div>`:""}<p class="bo-err" role="alert" hidden></p><div class="oabtns">${back?'<button class="pbtn" id="boBack">Back</button>':""}<button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri${r.type!=null?" danger":""}" id="boGo"${r.type!=null?" disabled":""}>${label}</button></div></div>`;
 m.el.scrollTop=0;const t=$q(m.el,"#boType"),b=$q(m.el,"#boGo");
 t.oninput=()=>{b.disabled=t.value.trim()!==String(r.type)};
 t.onkeydown=e=>{if(e.key==="Enter"&&!b.disabled)b.onclick()};
 if(back)$q(m.el,"#boBack").onclick=()=>{if(!BUSY)back()};
 b.onclick=async()=>{if(BUSY||b.disabled)return;BUSY=true;b.disabled=true;b.textContent=doing;await settle();
  const x=await go(r.key,t.value);BUSY=false;
  if(x.error){const e=$q(m.el,".bo-err");e.textContent=x.error;e.hidden=false;b.textContent=label;b.disabled=false;return}
  m.close("done")};
 (r.type!=null?t:b).focus({preventScroll:true})}
function made(book,text,n,op,at){return after(book,n,op,at).then(()=>OA.undoToast(text,{files:[{stamp:"1",created:true}],run:()=>undo(book)}))}

async function splitDialog(book,n,line){
 const d=await OA.call("bookops.start",{book,n,line});if(d.error){OA.toast(d.error,"error");return}
 const S={line:d.line,title:"",moves:new Set()},m=OA.modal("",{title:`Split chapter ${n}`,wide:true,sticky:true});
 function first(){
  m.el.innerHTML=`<p>Pick the line that starts chapter ${n+1}. Everything from there on goes into the new chapter.</p>
  <div class="bo-lines" role="listbox" aria-label="First line of the new chapter">${d.rows.map(r=>`<button type="button" role="option" class="bo-line" data-line="${r.line}"><span>${esc(r.text)}</span><span class="mute">${say(r.before,"word")} above, ${say(r.after,"word")} from here on</span></button>`).join("")}</div>
  <div class="bo-field"><label for="boTitle">Title of the new chapter <span class="mute">(can stay empty)</span></label><input type="text" class="oafield" id="boTitle" maxlength="200" value="${esc(S.title)}"></div>
  ${d.facts.length?`<details class="bo-facts"${S.moves.size?" open":""}><summary>Facts that belong to the second half (${S.moves.size} of ${d.facts.length})</summary><p class="mute">They all stay with chapter ${n} unless you tick them.</p>${d.facts.map(f=>`<label class="bo-fact"><input type="checkbox" data-fact="${esc(f.id)}"${S.moves.has(f.id)?" checked":""}><span><span class="mute">${esc(f.kind)}</span> ${esc(f.text)}</span></label>`).join("")}</details>`:""}
  <p class="bo-err" role="alert" hidden></p><div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri" id="boNext">See what moves</button></div>`;
  const box=$q(m.el,".bo-lines");
  const paint=()=>box.querySelectorAll(".bo-line").forEach(b=>{const on=+b.dataset.line===S.line;b.classList.toggle("on",on);b.setAttribute("aria-selected",on?"true":"false")});
  box.querySelectorAll(".bo-line").forEach(b=>b.onclick=()=>{S.line=+b.dataset.line;paint()});paint();
  const on=box.querySelector(".bo-line.on");if(on)box.scrollTop=on.offsetTop-box.offsetTop-box.clientHeight/2+on.offsetHeight/2;
  $q(m.el,"#boTitle").oninput=e=>{S.title=e.target.value};
  m.el.querySelectorAll("[data-fact]").forEach(c=>c.onchange=()=>{if(c.checked)S.moves.add(c.dataset.fact);else S.moves.delete(c.dataset.fact);const s=m.el.querySelector(".bo-facts summary");s.textContent=`Facts that belong to the second half (${S.moves.size} of ${d.facts.length})`});
  const nx=$q(m.el,"#boNext");nx.onclick=async()=>{nx.disabled=true;nx.textContent="Looking…";
   const how={line:S.line,title:S.title.trim(),moves:[...S.moves]},r=await OA.call("bookops.split_look",{book,n,...how});
   if(!m.root.isConnected)return;
   if(r.error){const e=$q(m.el,".bo-err");e.textContent=r.error;e.hidden=false;nx.disabled=false;nx.textContent="See what moves";return}
   lookStep(m,r,first,async(key,typed)=>{const x=await OA.call("bookops.split",{book,n,...how,key,typed});if(!x.error)made(book,`Chapter ${n} is now chapters ${n} and ${n+1}`,n+1,"split",n);return x},`Split chapter ${n}`,"Splitting…")}}
 first()}
async function joinDialog(book,n){
 if(OA.planDirty&&OA.planDirty(book,n+1)){OA.toast(`The plan of chapter ${n+1} has changes you did not save. Save or discard them first (Plan, Chapter plan).`,"warn");return}
 const m=OA.modal('<p class="mute">Looking at what moves…</p>',{title:`Join chapters ${n} and ${n+1}`,wide:true,sticky:true});
 const r=await OA.call("bookops.join_look",{book,n});if(!m.root.isConnected)return;
 if(r.error){m.el.innerHTML=`<p>${esc(r.error)}</p>`;return}
 lookStep(m,r,null,async(key,typed)=>{const x=await OA.call("bookops.join",{book,n,key,typed});if(!x.error)made(book,`Chapter ${n+1} is now part of chapter ${n}`,n,"join",n);return x},"Join them","Joining…")}

/* a split or join that was cut off (the app was closed, the PC stopped) is put back before anything else happens */
async function atStart(){const r=await OA.call("bookops.recover");if(r&&(r.message||r.error)){OA.modal(`<p>${esc(r.message||r.error)}</p>`,{title:r.ok?"Everything was put back":"Not everything could be put back"});if(OA.reload)OA.reload()}}
if(document.readyState!=="loading"&&window.pywebview&&window.pywebview.api)atStart();else window.addEventListener("pywebviewready",atStart,{once:true});

/* ---------- bring in an existing novel: the top of the New novel screen (page/80-extras.js) when "From a file" is on ---------- */
const PER=50,B={doc:null,path:"",text:"",begin:"",err:"",at:0,busy:false,auto:""};
const num=x=>(+x).toLocaleString("en-US");
const rowName=r=>r.n?`chapter ${r.n}`:"this part";
function rowHtml(r,i){
 const own=r.own&&r.n&&/^\d+$/.test(r.own)&&+r.own!==r.n?`<span class="mute">${esc(r.own)} in the file</span>`:"";
 return`<div class="bo-ch${r.keep?"":" off"}" data-i="${i}"><b class="bo-no">${r.keep?r.n:"Left out"}${own}</b>
  <div class="bo-mid"><input type="text" class="oafield" id="boT${r.at}" data-bo="title" maxlength="200" aria-label="Title of ${rowName(r)}" placeholder="No title" value="${esc(r.title)}"><span class="mute">${say(r.words,"word")}${r.first?": "+esc(r.first):""}</span>${r.long?`<span class="bo-long">One long line in this part looks like the start of another chapter: “${esc(r.long)}”. If it is, press Split and pick that line.</span>`:""}</div>
  <span class="bo-acts"><button class="pbtn" data-bo="keep">${r.keep?"Leave out":"Bring in"}</button><button class="pbtn" data-bo="split"${r.words?"":" disabled"}>Split…</button><button class="pbtn" data-bo="join"${i?"":" disabled"}>Join with the one above</button></span></div>`}
function pickHtml(){
 return`<p>Pick the file of a novel that is already written: DOCX, EPUB, TXT or MD. The file is only read, never changed. Pictures and links stay out.</p>
 <div class="bo-field"><label for="boPath">File</label><input type="text" class="oafield" id="boPath" value="${esc(B.path)}" placeholder="Pick a file, or type where it is"><button class="pbtn" id="boPick">Pick a file…</button><button class="pbtn pri" id="boRead">Read it</button></div>
 <div class="bo-field"><label for="boPaste">Or paste the text</label><textarea class="oafield" id="boPaste" rows="4">${esc(B.text)}</textarea><button class="pbtn" id="boReadText">Read the pasted text</button></div>
 <p class="bo-err" role="alert"${B.err?"":" hidden"}>${esc(B.err)}</p>`}
function listHtml(){
 const d=B.doc,rows=d.rows,a=Math.min(B.at,Math.max(0,Math.floor((rows.length-1)/PER)*PER)),end=Math.min(rows.length,a+PER);B.at=a;
 const pages=rows.length>PER?`<div class="bo-field bo-pages"><button class="pbtn" id="boPrev"${a?"":" disabled"}>Earlier</button><span class="mute">${num(a+1)} to ${num(end)} of ${num(rows.length)}</span><button class="pbtn" id="boMore"${end<rows.length?"":" disabled"}>Later</button></div>`:"";
 return`<div class="bo-field"><span><b>${esc(d.name||"The pasted text")}</b>: ${say(d.chapters,"chapter")}, ${say(d.words,"word")}${d.out?`. ${say(d.out,"part")} left out (${say(d.outWords,"word")})`:""}</span><button class="pbtn" id="boOther">Take another file</button></div>
 ${d.notes.length?`<div class="bo-warn" role="note">${list(d.notes)}</div>`:""}
 <div class="bo-field"><label for="boMode">A chapter starts at</label><select class="oafield" id="boMode">${d.mode?"":'<option value="" selected>Lines you named</option>'}${d.modes.map(m=>`<option value="${esc(m.id)}"${m.id===d.mode?" selected":""}>${esc(m.label)} (${num(m.count)})</option>`).join("")}</select>
  <span class="bo-pair"><label for="boBegin">or lines that begin with</label><input type="text" class="oafield bo-short" id="boBegin" maxlength="60" placeholder="for example Night" value="${esc(B.begin)}"><button class="pbtn" id="boBeginGo">Use that</button></span></div>
 ${d.canPara?`<div class="bo-field"><span>A new paragraph starts</span><div class="seg2"><button data-bo-para="line" class="${d.para==="line"?"on":""}">On every new line</button><button data-bo-para="blank" class="${d.para==="blank"?"on":""}">After an empty line</button></div></div>`:""}
 <p class="bo-err" role="alert"${B.err?"":" hidden"}>${esc(B.err)}</p>
 <div class="bo-chs">${rows.slice(a,end).map((r,i)=>rowHtml(r,a+i)).join("")}</div>${pages}
 <p class="mute">The words are brought in exactly as they are. Bold and italic are kept. When you join two parts, the title line of the second one stays in the text.</p>`}
function boBind(root){
 const box=$q(root,"#boIn"),q=s=>$q(box,s);
 const paint=()=>{if(!box.isConnected){OA.invalidate("New novel");return}box.innerHTML=B.doc?listHtml():pickHtml();boBind(root)};
 const run=async(btn,word,f)=>{if(B.busy)return;B.busy=true;B.err="";const was=btn&&btn.textContent;if(btn){btn.disabled=true;btn.textContent=word}
  try{await f()}finally{B.busy=false;if(btn&&btn.isConnected){btn.disabled=false;btn.textContent=was}}paint()};
 const take=r=>{if(r.error){B.err=r.error;return false}Object.assign(B.doc,{rows:r.rows,chapters:r.chapters,words:r.words,out:r.out,outWords:r.outWords});return true};
 if(!B.doc){
  const path=q("#boPath"),paste=q("#boPaste");path.oninput=()=>{B.path=path.value};paste.oninput=()=>{B.text=paste.value};
  const read=(btn,args)=>run(btn,"Reading…",async()=>{const r=await OA.call("bringin.read",args);if(r.error){B.err=r.error;return}
   B.doc=r;B.at=0;B.begin="";const t=$q(root,"#oaxTitle");if(t&&t.oninput&&(!t.value.trim()||t.value===B.auto)){t.value=B.auto=r.title||"";t.oninput()}});
  q("#boRead").onclick=e=>read(e.currentTarget,{path:path.value});
  path.onkeydown=e=>{if(e.key==="Enter")read(q("#boRead"),{path:path.value})};
  q("#boReadText").onclick=e=>{if(!paste.value.trim()){B.err="Paste the text first.";paint();return}read(e.currentTarget,{text:paste.value})};
  q("#boPick").onclick=async e=>{const b=e.currentTarget;b.disabled=true;const r=await OA.call("bringin.pick");b.disabled=false;if(r.error){OA.toast(r.error,"warn");return}
   if(r.file){B.path=path.value=r.file;read(q("#boRead"),{path:r.file})}};
  return}
 const d=B.doc,ask=marks=>OA.call("bringin.rows",{token:d.token,marks});
 q("#boOther").onclick=()=>{B.doc=null;B.err="";paint()};
 q("#boPrev").onclick=()=>{B.at-=PER;paint()};q("#boMore").onclick=()=>{B.at+=PER;paint()};
 const own=()=>d.touched?OA.confirm("Your own joins, splits and titles in this list go away. Split it again?",{ok:"Split again"}):Promise.resolve(true);
 q("#boMode").onchange=async e=>{const v=e.target.value;if(!v)return;if(!await own()){paint();return}run(null,"",async()=>{if(take(await OA.call("bringin.split",{token:d.token,mode:v}))){d.mode=v;d.touched=false;B.at=0}})};
 q("#boBegin").oninput=e=>{B.begin=e.target.value};
 q("#boBeginGo").onclick=async e=>{const b=e.currentTarget;if(!B.begin.trim()){B.err="Type the word that every chapter line begins with.";paint();return}
  if(!await own())return;run(b,"Splitting…",async()=>{if(take(await OA.call("bringin.split",{token:d.token,begin:B.begin}))){d.mode="";d.touched=false;B.at=0}})};
 box.querySelectorAll("[data-bo-para]").forEach(b=>b.onclick=()=>{d.para=b.dataset.boPara;paint()});
 box.querySelectorAll(".bo-ch").forEach(el=>{const i=+el.dataset.i,r=d.rows[i];
  el.querySelectorAll("[data-bo]").forEach(b=>{const what=b.dataset.bo;
   if(what==="title"){b.oninput=()=>{r.title=b.value;d.touched=true};return}
   b.onclick=()=>{
    if(what==="split"){splitPart(i,paint);return}
    run(b,b.textContent,async()=>{const rows=d.rows.map(x=>({...x}));
     if(what==="keep")rows[i].keep=!rows[i].keep;
     else{rows[i-1].keep=rows[i-1].keep||rows[i].keep;rows.splice(i,1)}
     if(take(await ask(rows)))d.touched=true})}})})}
async function splitPart(i,paint){
 const d=B.doc,r=d.rows[i],m=OA.modal('<p class="mute">Reading…</p>',{title:r.n?`Split chapter ${r.n}`:"Split this part",wide:true});let rows=[],next=null;
 async function more(from){const x=await OA.call("bringin.part",{token:d.token,at:r.at,end:r.end,start:from});if(!m.root.isConnected)return;
  if(x.error){m.el.innerHTML=`<p>${esc(x.error)}</p>`;return}
  rows=rows.concat(x.lines);next=x.next;const can=rows.filter(l=>l.i>=r.body).slice(1);
  if(!can.length&&next==null){m.el.innerHTML="<p>There is only one paragraph here, so it can't be split.</p>";return}
  m.el.innerHTML=`<p>Click the line that starts the next chapter.</p><div class="bo-lines">${can.map(l=>`<button type="button" class="bo-line" data-line="${l.i}"><span>${esc(l.text)}</span></button>`).join("")}</div>${next!=null?'<button class="pbtn" id="boShow">Show more lines</button>':""}`;
  $q(m.el,"#boShow").onclick=()=>more(next);
  m.el.querySelectorAll(".bo-line").forEach(b=>b.onclick=async()=>{const l=can.find(x=>x.i===+b.dataset.line);b.disabled=true;
   const marks=d.rows.map(x=>({...x}));marks.splice(i+1,0,{at:l.i,body:l.body,title:l.title,own:l.own,keep:true});
   const x=await OA.call("bringin.rows",{token:d.token,marks});
   if(x.error){OA.toast(x.error,"error");b.disabled=false;return}
   Object.assign(d,{rows:x.rows,chapters:x.chapters,words:x.words,out:x.out,outWords:x.outWords,touched:true});m.close(null);paint()})}
 more(null)}
OA.bringIn={
 html:()=>`<div id="boIn" class="bo-in">${B.doc?listHtml():pickHtml()}</div>`,after:boBind,
 ready:()=>!!B.doc&&!B.busy,
 sure:f=>`Create "${f.title}" with ${say(B.doc.chapters,"chapter")} and ${say(B.doc.words,"word")}?${B.doc.out?` ${say(B.doc.out,"part")} ${B.doc.out===1?"stays":"stay"} out.`:""} The file itself is not changed.`,
 make:f=>OA.call("bringin.make",{...f,token:B.doc.token,marks:B.doc.rows,para:B.doc.para}),
 clear(){Object.assign(B,{doc:null,path:"",text:"",begin:"",err:"",at:0,auto:""})}};

/* ---------- the ingest list of a novel that was brought in (Overview) ---------- */
const TODO={};
OA.overviewCard({order:84,span:6,render(){const b=OA.cur();if(!b)return"";
 let f=TODO[b];
 if(!f||f.of!==D){const was=f&&f.v,g=f=TODO[b]={of:D,v:was||null};OA.call("bringin.todo",{book:b}).then(r=>{if(TODO[b]!==g)return;if(r.error){g.of=null;return}
  g.v=r;if(JSON.stringify(r)!==JSON.stringify(was)&&(r.show||was&&was.show)&&OA.tab()==="Overview"&&OA.cur()===b)render()})}
 const t=f.v;if(!t||!t.show)return"";const nm=x=>`Chapter ${x.n}${x.title?": "+esc(x.title):""}`;
 return`<div class="chead"><h3>Ingest list</h3></div><p>${num(t.done)} of ${say(t.total,"chapter")} ingested. Next: <b>${nm(t.next)}</b></p>
  <p class="mute">This novel was brought in from a file, so the app does not know its people and facts yet. Each chapter is ingested by its own Claude job, in order. The button shows the job first; it starts only when you press Start there.</p>
  <div class="oabtns bo-left0"><button class="pbtn pri" data-bo-ingest="${t.next.n}">Look at the ingest job for chapter ${t.next.n}</button></div>
  ${t.after.length?`<p class="mute">After that: ${t.after.map(nm).join(", ")}${t.more?` and ${num(t.more)} more`:""}</p>`:""}`}});
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-bo-ingest]");if(b)OA.jobs.prompt({kind:"ingest",n:+b.dataset.boIngest})});

/* ---------- Publish > Term list: the words for a translation ---------- */
const T={tab:"list",q:"",at:0,chapter:null,text:"",result:null,busy:false};
const card=(title,html)=>`<section class="card span12 m12"><div class="chead"><h3>${esc(title)}</h3></div>${html}</section>`;
const STATE={other:["Written another way",r=>`found "${r.as}", the list says "${r.want}"`],source:["Left as in the original",r=>`"${r.name}" is still there, the list says "${r.want}"`],
 missing:["Not found",r=>`the list says "${r.want}"`],empty:["No word on the list yet",()=>""]};
function termRows(d){const s=T.q.trim().toLowerCase();return s?d.rows.filter(r=>`${r.name} ${r.to} ${r.note}`.toLowerCase().includes(s)):d.rows}
const readyText=d=>`${num(d.ready)} of ${say(d.rows.length,"term")} filled in`;
function termTable(d){
 const all=termRows(d);T.at=Math.min(T.at,Math.max(0,Math.floor((all.length-1)/PER)*PER));const rows=all.slice(T.at,T.at+PER);let kind="";
 if(!d.rows.length)return'<div class="empty">The list is empty. Press "Add the names of the glossary", or add a term of your own.</div>';
 if(!all.length)return'<div class="empty">No term fits that search.</div>';
 return`<div class="bo-terms">${rows.map(r=>`${r.label!==kind?`<h4>${esc(kind=r.label)}</h4>`:""}<div class="bo-term" data-term="${esc(r.id)}"><b>${esc(r.name)}</b>
  <input type="text" class="oafield" id="boW-${esc(d.open+r.id)}" data-f="to" maxlength="200" aria-label="Word for ${esc(r.name)}" placeholder="${r.keep?"Stays as it is":"Word to use"}" value="${esc(r.keep?"":r.to)}"${r.keep?" disabled":""}>
  <input type="text" class="oafield" id="boN-${esc(d.open+r.id)}" data-f="note" maxlength="300" aria-label="Note for ${esc(r.name)}" placeholder="Note" value="${esc(r.note)}">
  <span class="bo-pair"><label class="bo-keep"><input type="checkbox" data-f="keep"${r.keep?" checked":""}> Keep as is</label><button class="pbtn" data-f="drop">Remove</button></span></div>`).join("")}</div>
  ${all.length>PER?`<div class="bo-field bo-pages"><button class="pbtn" id="boTPrev"${T.at?"":" disabled"}>Earlier</button><span class="mute">${num(T.at+1)} to ${num(Math.min(all.length,T.at+PER))} of ${num(all.length)}</span><button class="pbtn" id="boTMore"${T.at+PER<all.length?"":" disabled"}>Later</button></div>`:""}`}
function checkHtml(d){
 if(!d.chapters.length)return'<div class="empty">Once a chapter is written, you can check its translation here.</div>';
 if(!d.rows.length)return'<div class="empty">Fill the list first. Then a translated chapter can be checked against it.</div>';
 const c=T.chapter&&d.chapters.some(x=>x.n===T.chapter)?T.chapter:T.chapter=d.chapters[d.chapters.length-1].n,r=T.result;
 const out=!r?"":`<h4>Chapter ${r.chapter}, ${esc(r.language)}</h4><p>${r.used?`${say(r.used,"term")} of the list ${r.used===1?"is":"are"} in this chapter. ${num(r.right)} came through as the list says.`:"No term of the list is in this chapter, so there is nothing to compare."}</p>
  ${["other","source","missing","empty"].map(k=>{const rs=r.rows.filter(x=>x.state===k);return rs.length?`<h4>${STATE[k][0]} (${rs.length})</h4><div class="bo-rows">${rs.map(x=>`<div><span><b>${esc(x.name)}</b> <span class="mute">${esc(STATE[k][1](x))}${x.note?` (${esc(x.note)})`:""}</span></span><span class="mute">${say(x.there,"time")} in the original</span></div>`).join("")}</div>`:""}).join("")}
  ${r.rows.some(x=>x.state==="missing"||x.state==="other")?'<p class="mute">A translator may have used "he" or "the city" instead of a name. Look at the place before you change anything.</p>':""}`;
 return`<div class="bo-field"><label for="boTCh">Chapter</label><select class="oafield" id="boTCh">${d.chapters.map(x=>`<option value="${x.n}"${x.n===c?" selected":""}>${x.n}${x.title?": "+esc(x.title):""}</option>`).join("")}</select></div>
  <label for="boTText">The translated chapter</label><textarea class="oafield bo-wide" id="boTText" rows="8" placeholder="Paste it here. It is only compared, not saved.">${esc(T.text)}</textarea>
  <div class="oabtns bo-left0"><button class="pbtn pri" id="boTCheck">Check it</button></div><div class="bo-out">${out}</div>`}
OA.view({name:"Term list",group:"Publish",order:26,load:({book,n})=>OA.call("terms.state",{book,n}),
 render(n,d){
  const langs=d.languages.length?`<label for="boLang">Language</label><select class="oafield" id="boLang">${d.languages.map(x=>`<option value="${esc(x.id)}"${x.id===d.open?" selected":""}>${esc(x.name)}</option>`).join("")}</select><button class="pbtn" id="boLangDel">Remove this language</button>`:"";
  const head=`<p class="mute">One word for each name and term, so a translator uses the same one every time. The app does not translate: you fill in the words.</p>
  <div class="bo-field">${langs}<span class="bo-pair"><input type="text" class="oafield bo-short" id="boLangNew" maxlength="60" aria-label="New language" placeholder="${d.languages.length?"Another language":"Language, for example Spanish"}"><button class="pbtn${d.languages.length?"":" pri"}" id="boLangAdd">Add language</button></span></div>`;
  if(!d.open)return`<div class="ov">${card("Term list",head+'<div class="empty">No language yet. Add one and its list appears here.</div>')}</div>`;
  const body=T.tab==="check"?checkHtml(d):`<div class="bo-field"><button class="pbtn${d.rows.length?"":" pri"}" id="boFill">Add the names of the glossary</button><input type="text" class="oafield bo-short" id="boTermNew" maxlength="200" aria-label="Your own term" placeholder="Your own term"><button class="pbtn" id="boTermAdd">Add term</button></div>
   ${d.rows.length?`<div class="bo-field"><input type="search" class="oafield bo-short" id="boTermQ" aria-label="Search the list" placeholder="Search the list" value="${esc(T.q)}"><span class="mute" id="boReady">${readyText(d)}</span><button class="pbtn" id="boCsv">Save as CSV</button><button class="pbtn" id="boBlock">Copy as text</button></div>`:""}<div id="boTerms">${termTable(d)}</div>`;
  return`<div class="ov">${card("Term list",head+`<div class="bo-field"><div class="seg2"><button data-bo-tab="list" class="${T.tab==="list"?"on":""}">List</button><button data-bo-tab="check" class="${T.tab==="check"?"on":""}">Check a chapter</button></div></div>`+body)}</div>`},
 after(root,n,d){
  const q=s=>$q(root,s),book=OA.cur(),again=()=>OA.invalidate("Term list");
  const act=async(btn,name,args,ok)=>{if(T.busy)return;T.busy=true;if(btn)btn.disabled=true;const r=await OA.call("terms."+name,{book,...args});T.busy=false;if(btn&&btn.isConnected)btn.disabled=false;
   if(r.error){OA.toast(r.error,"error");return r}if(ok)await ok(r);return r};
  const enter=(id,b)=>{q(id).onkeydown=e=>{if(e.key==="Enter")q(b).click()}};
  q("#boLangAdd").onclick=e=>act(e.currentTarget,"lang",{do:"add",name:q("#boLangNew").value},()=>{OA.forget("boLangNew");T.result=null;T.q="";T.at=0;again()});enter("#boLangNew","#boLangAdd");
  q("#boLang").onchange=e=>act(null,"lang",{do:"open",id:e.target.value},()=>{T.result=null;T.at=0;again()});
  q("#boLangDel").onclick=async e=>{const b=e.currentTarget,x=d.languages.find(x=>x.id===d.open);if(!await OA.confirm(`Remove ${x.name} and its ${say(x.terms,"term")}? The words you filled in go away.`,{ok:"Remove",danger:true}))return;act(b,"lang",{do:"remove",id:d.open},()=>{T.result=null;T.at=0;again()})};
  root.querySelectorAll("[data-bo-tab]").forEach(b=>b.onclick=()=>{T.tab=b.dataset.boTab;again()});
  q("#boFill").onclick=e=>act(e.currentTarget,"fill",{lang:d.open,n:OA.n()},r=>{OA.toast(r.added?`${say(r.added,"name")} added`:"Every name of the glossary is on the list already","ok");again()});
  q("#boTermAdd").onclick=e=>act(e.currentTarget,"add",{lang:d.open,name:q("#boTermNew").value},()=>{OA.forget("boTermNew");again()});enter("#boTermNew","#boTermAdd");
  q("#boCsv").onclick=e=>act(e.currentTarget,"export",{lang:d.open,fmt:"csv"},r=>OA.toast(`Saved ${r.name} in the exports folder`,"ok"));
  q("#boBlock").onclick=e=>act(e.currentTarget,"export",{lang:d.open,fmt:"text"},async r=>{let ok=true;try{await navigator.clipboard.writeText(r.text)}catch(x){ok=false}OA.toast(ok?`${say(r.terms,"term")} copied`:"Could not copy","ok")});
  const bindRows=()=>{const box=q("#boTerms"),p=s=>$q(box,s);const paint=()=>{box.innerHTML=termTable(d);bindRows()};
   p("#boTPrev").onclick=()=>{T.at-=PER;paint()};p("#boTMore").onclick=()=>{T.at+=PER;paint()};
   box.querySelectorAll&&box.querySelectorAll(".bo-term").forEach(el=>{const r=d.rows.find(x=>x.id===el.dataset.term);
    const save=async(f,v,back)=>{const x=await OA.call("terms.set",{book,lang:d.open,id:r.id,[f]:v});if(x.error){OA.toast(x.error,"error");back();return}
     Object.assign(r,x.term);d.ready=d.rows.filter(y=>y.to||y.keep).length;const c=q("#boReady");c.textContent=readyText(d);for(const e of el.querySelectorAll("input[id]"))OA.forget(e.id)};
    el.querySelectorAll("[data-f]").forEach(c=>{const f=c.dataset.f;
     if(f==="drop"){c.onclick=()=>act(c,"drop",{lang:d.open,id:r.id},x=>{OA.toast(`${r.name} removed`,"ok",{button:{text:"Undo",run:()=>OA.call("terms.drop",{book,lang:d.open,id:r.id,back:x.was}).then(again)}});again()});return}
     if(f==="keep"){c.onchange=()=>save("keep",c.checked,()=>{c.checked=r.keep}).then(paint);return}
     c.onchange=()=>save(f,c.value,()=>{c.value=r[f]}).then(()=>{if(c.isConnected)c.value=r[f]})})})};
  if(T.tab==="list"&&d.open)bindRows();
  q("#boTermQ").oninput=e=>{T.q=e.target.value;T.at=0;const box=q("#boTerms");box.innerHTML=termTable(d);bindRows()};
  q("#boTCh").onchange=e=>{T.chapter=+e.target.value;T.result=null;OA.forget("boTCh");again()};
  q("#boTText").oninput=e=>{T.text=e.target.value};
  q("#boTCheck").onclick=e=>act(e.currentTarget,"check",{lang:d.open,chapter:T.chapter,text:T.text},r=>{T.result=r;again()})}});
})();
