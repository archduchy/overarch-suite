/* Finding things (batch B): find inside a chapter (Ctrl+F), bookmarks, back and forward, the keyboard shortcut list,
   first and last lines, repeated phrases, find and replace, and search conditions. Actions: features/finding.py. */
(function(){
"use strict";
const esc=OA.esc;
const maxN=()=>+at.max,cap=()=>OA.n()>=maxN()?null:OA.n();
const many=(n,w)=>n===1?`1 ${w}`:`${n} ${w}s`;
const list=ns=>ns.length>12?ns.slice(0,12).join(", ")+` and ${ns.length-12} more`:ns.join(", ");

/* ---------- find inside a chapter ---------- */
/* text as it is compared: small letters, straight quotes, emphasis marks left out; map[i] is where t[i] stood */
function fdNorm(text){let t="";const map=[];for(let i=0;i<text.length;i++){let c=text[i];if(c==="*"||c==="_")continue;
  if(c==="’"||c==="‘")c="'";else if(c==="“"||c==="”")c='"';else if(c===" ")c=" ";else{const l=c.toLowerCase();if(l.length===1)c=l}
  t+=c;map.push(i)}return{t,map}}
function fdHits(text,query){const a=fdNorm(text),q=fdNorm(query).t,out=[];if(!q)return out;
 for(let i=a.t.indexOf(q);i>=0&&out.length<5000;i=a.t.indexOf(q,i+q.length))out.push([a.map[i],a.map[i+q.length-1]+1]);return out}

let FB=null; /* {el, input, count, hits, i, ta, ranges, mo} */
const hl=()=>window.CSS&&CSS.highlights&&window.Highlight?CSS.highlights:null;
function unpaint(){const h=hl();if(h){h.delete("oa-find");h.delete("oa-find-cur")}}
function textNodes(root){const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),out=[];let text="",n;while((n=w.nextNode())){out.push([text.length,n]);text+=n.nodeValue}return{out,text}}
function rangeOf(nodes,s,e){const at_=(p,end)=>{let lo=0,hi=nodes.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(end?nodes[m][0]<p:nodes[m][0]<=p)lo=m;else hi=m-1}return[nodes[lo][1],p-nodes[lo][0]]};
 const r=document.createRange(),a=at_(s,false),b=at_(e,true);r.setStart(a[0],a[1]);r.setEnd(b[0],b[1]);return r}
function search(){if(!FB)return;unpaint();const q=FB.input.value;FB.ta=$("oaedTa");FB.ranges=[];
 if(FB.ta)FB.hits=fdHits(FB.ta.value,q);
 else{const root=$("rbody").querySelector(".rd-prose")||$("rbody"),n=textNodes(root);FB.hits=fdHits(n.text,q);FB.ranges=FB.hits.map(([s,e])=>rangeOf(n.out,s,e))}
 FB.i=Math.min(Math.max(FB.i,0),Math.max(0,FB.hits.length-1));const h=hl();if(h&&FB.ranges.length)h.set("oa-find",new Highlight(...FB.ranges));label()}
function label(){const q=FB.input.value;FB.count.textContent=!q?"":FB.hits.length?`${FB.i+1} of ${FB.hits.length}`:"Not found"}
function show(){if(!FB||!FB.hits.length)return label();label();
 if(FB.ta){const ta=FB.ta,[s,e]=FB.hits[FB.i];ta.readOnly=true;FB.locked=true;ta.focus();ta.setSelectionRange(s,e);ta.blur();ta.focus();return}
 const r=FB.ranges[FB.i],h=hl();if(h)h.set("oa-find-cur",new Highlight(r));const box=$("rbody"),a=r.getBoundingClientRect(),b=box.getBoundingClientRect();
 if(a.top<b.top+8||a.bottom>b.bottom-8)box.scrollTop+=a.top-b.top-b.height/2}
function step(d){if(!FB)return;search();if(!FB.hits.length)return;const moved=FB.shown;FB.i=moved?(FB.i+d+FB.hits.length)%FB.hits.length:d<0?FB.hits.length-1:FB.i;FB.shown=true;show()}
function unlock(){if(FB&&FB.locked&&FB.ta){FB.ta.readOnly=false;FB.locked=false}}
function closeBar(focus){if(!FB)return;const f=FB;unlock();FB=null;unpaint();f.mo.disconnect();f.el.remove();if(focus!==false&&OA.reader.isOpen()){const t=$("oaedTa")||$("rbody");t.focus({preventScroll:true})}}
function openBar(){if(FB){FB.input.focus();FB.input.select();return}
 const el=document.createElement("div");el.className="fd-bar";
 el.innerHTML=`<input type="text" id="fdQ" placeholder="Find in this chapter" autocomplete="off" aria-label="Find in this chapter"><span class="mute fd-count" role="status"></span><button class="pbtn" data-fd="prev">Previous</button><button class="pbtn" data-fd="next">Next</button><button class="pbtn" data-fd="close">Close</button>`;
 $("rbody").before(el);
 FB={el,input:el.querySelector("input"),count:el.querySelector(".fd-count"),hits:[],ranges:[],i:0,shown:false};
 let q=0;FB.mo=new MutationObserver(()=>{if(!q)q=setTimeout(()=>{q=0;if(FB)search()},60)});FB.mo.observe($("rbody"),{childList:true,subtree:true,characterData:true});
 FB.input.oninput=()=>{unlock();FB.i=0;FB.shown=false;search();if(!$("oaedTa")&&FB.hits.length){FB.shown=true;show()}};
 el.querySelectorAll("[data-fd]").forEach(b=>{b.onmousedown=e=>e.preventDefault();b.onclick=()=>b.dataset.fd==="close"?closeBar():step(b.dataset.fd==="next"?1:-1)});
 const sel=String(getSelection()||"");if(sel&&!sel.includes("\n")&&sel.length<80)FB.input.value=sel;
 search();FB.input.focus();FB.input.select()}
function findKey(e){
 if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey&&e.key.toLowerCase()==="f"){e.preventDefault();e.stopImmediatePropagation();if(document.querySelector(".oamodal"))return;
  if(OA.reader.isOpen())openBar();else{OA.go("Search");setTimeout(()=>{const i=$("rdSQ");if(i){i.focus();i.select()}},30)}return}
 if(!FB||document.querySelector(".oamodal"))return;const t=e.target,mine=FB.el.contains(t),text=FB.locked&&t===FB.ta;
 if(e.key==="Escape"&&(mine||text||!/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))){e.preventDefault();e.stopImmediatePropagation();closeBar();return}
 if(e.key==="Enter"&&!e.ctrlKey&&(text||t===FB.input)){e.preventDefault();e.stopImmediatePropagation();step(e.shiftKey?-1:1);return}
 if(text&&!/^(Shift|Control|Alt|Meta)$/.test(e.key))unlock()}
window.addEventListener("keydown",findKey,true);
document.addEventListener("mousedown",e=>{if(FB&&FB.locked&&e.target===FB.ta)unlock()},true);
OA.reader.on("open",()=>closeBar(false));OA.reader.on("close",()=>closeBar(false));

/* ---------- bookmarks ---------- */
const bmRow=x=>`<div class="fd-row"><a href="#" data-fd-go="${esc(x.id)}">Chapter ${x.ch}</a><span class="fd-text">${x.label?`<b>${esc(x.label)}</b> `:""}<span class="mute">${esc(x.quote.length>90?x.quote.slice(0,87)+"…":x.quote)}</span>${x.s==null?' <span class="pill">text changed</span>':""}</span><button class="pbtn" data-fd-del="${esc(x.id)}">Remove</button></div>`;
function bmHtml(r){if(r.error)return`<p class="mute">${esc(r.error)}</p>`;
 return(r.bookmarks.length?r.bookmarks.map(bmRow).join(""):'<div class="empty">No bookmarks yet. Open a chapter, pick Bookmarks in the reader and add one.</div>')+(r.hidden?`<p class="mute">${many(r.hidden,"bookmark")} after the slider's chapter ${r.hidden===1?"is":"are"} hidden.</p>`:"")}
function bindBm(box,r,book,done,redraw){box.querySelectorAll("[data-fd-go]").forEach(a=>a.onclick=e=>{e.preventDefault();const x=r.bookmarks.find(y=>y.id===a.dataset.fdGo);done();OA.readerAt(book,x.ch,{s:x.s,e:x.e})});
 box.querySelectorAll("[data-fd-del]").forEach(b=>b.onclick=async()=>{const x=await OA.call("finding.bookmark_del",{book,id:b.dataset.fdDel});if(x.error){OA.toast(x.error,"error");return}redraw()})}
/* the place a new bookmark points at: the selection, else the first paragraph on screen */
function place(rd){const root=$("rbody").querySelector(".rd-prose");if(!root)return null;const sel=getSelection();let s,e;
 if(sel&&!sel.isCollapsed&&sel.rangeCount&&root.contains(sel.anchorNode)&&root.contains(sel.focusNode)){const r=sel.getRangeAt(0);s=OA.readerPop.offsetIn(root,r.startContainer,r.startOffset);e=OA.readerPop.offsetIn(root,r.endContainer,r.endOffset)}
 else{const p=root.querySelectorAll(".rd-p")[OA.readerPop.firstVisible()];if(!p)return null;s=OA.readerPop.offsetIn(root,p,0);e=s+p.textContent.length}
 while(s<e&&/\s/.test(rd.body[s]))s++;while(e>s&&/\s/.test(rd.body[e-1]))e--;e=Math.min(e,s+300);if(s>0&&/[\udc00-\udfff]/.test(rd.body[e]||""))e++;return e>s?{s,e}:null}
async function bmPop(){const rd=OA.readerPop.data();if(!rd){OA.toast("This chapter has no text to bookmark","warn");return}
 const where=place(rd),btn=document.querySelector('.rbar .oatool[title="Bookmarks"]'),rect=btn?btn.getBoundingClientRect():{left:innerWidth-300,top:60,bottom:60};
 const r=await OA.call("finding.bookmarks",{book:rd.book,upto:cap()});
 const el=OA.readerPop.open("marks",`<input type="text" id="fdBmLabel" maxlength="120" placeholder="Label (optional)"><button class="pbtn pri" id="fdBmAdd" ${where?"":"disabled"}>Add a bookmark here</button><div class="fd-list">${bmHtml(r)}</div>`,rect);
 if(!r.error)bindBm(el,r,rd.book,OA.readerPop.close,bmPop);
 const add=async()=>{if(!where)return;const x=await OA.call("finding.bookmark_add",{book:rd.book,n:rd.n,start:where.s,end:where.e,label:el.querySelector("#fdBmLabel").value,quote:rd.body.slice(where.s,where.e)});
  if(x.error){OA.toast("Bookmark not saved: "+x.error,"error");return}OA.toast("Bookmark added","ok");bmPop()};
 el.querySelector("#fdBmAdd").onclick=add;el.querySelector("#fdBmLabel").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();add()}}}
async function bmDialog(){const book=OA.cur();if(!book){OA.toast("Open a novel first","warn");return}
 const r=await OA.call("finding.bookmarks",{book,upto:cap()}),m=OA.modal(bmHtml(r),{title:"Bookmarks",wide:true,quick:true});
 if(!r.error)bindBm(m.el,r,book,()=>m.close(null),()=>{m.close(null);bmDialog()})}
OA.reader.tool({title:"Bookmarks",icon:"Bookmarks",run:bmPop,when:s=>s.kind==="chapter"});
OA.command({title:"Bookmarks",run:()=>{const s=OA.reader.state();if(OA.reader.isOpen()&&s&&s.kind==="chapter")bmPop();else bmDialog()}});

/* ---------- back and forward ---------- */
const HS={list:[],i:-1,busy:false,timer:0};
const hkey=p=>[p.book,p.view,p.at,p.ch].join("|");
function hsAdd(h,p){const c=h.list[h.i];if(c&&hkey(c)===hkey(p)){c.scroll=p.scroll;return}
 h.list.splice(h.i+1);h.list.push(p);if(h.list.length>50)h.list.shift();h.i=h.list.length-1}
function snap(){const s=OA.reader.state(),ch=OA.reader.isOpen()&&s&&s.kind==="chapter"?s.n:null;
 return{book:OA.cur()||null,view:OA.tab(),at:OA.n()>=maxN()?null:OA.n(),ch,scroll:ch!=null?$("rbody").scrollTop:$("scroller").scrollTop}}
function commit(){clearTimeout(HS.timer);HS.timer=0;if(HS.busy||!D&&!GLOBAL.has(tab))return;hsAdd(HS,snap())}
function record(){if(HS.busy)return;clearTimeout(HS.timer);HS.timer=setTimeout(commit,450)}
function track(){const c=HS.list[HS.i];if(!c||HS.busy||HS.timer)return;const s=snap();if(hkey(s)===hkey(c))c.scroll=s.scroll}
const nap=ms=>new Promise(r=>setTimeout(r,ms));
async function jumpTo(p){const now=snap(),same=p.book===now.book&&p.view===now.view&&p.at===now.at;
 if(OA.reader.isOpen()&&(p.ch==null||!same||p.ch!==now.ch)){if(!await OA.reader.leave())return false}
 if(p.book&&p.book!==OA.cur()&&!GLOBAL.has(p.view)){await loadBook(p.book,false);if(OA.cur()!==p.book)return false}
 if(!same){if(!await OA.go(p.view,{at:p.at==null?1e9:p.at}))return false}
 if(p.ch!=null){if(!(OA.reader.isOpen()&&now.ch===p.ch&&same))await OA.readerAt(p.book,p.ch,{scroll:p.scroll});else $("rbody").scrollTop=p.scroll}
 else for(let k=0;k<20;k++){const sc=$("scroller");PLC.free();   /* the place of that step, not the screen's last one */
  sc.scrollTop=p.scroll;if(Math.abs(sc.scrollTop-p.scroll)<2)break;await nap(60)}
 return true}
async function move(d){if(HS.busy||document.querySelector(".oamodal"))return;if(HS.timer)commit();const j=HS.i+d;if(j<0||j>=HS.list.length)return;
 HS.busy=true;try{if(await jumpTo(HS.list[j]))HS.i=j;await nap(500)}finally{HS.busy=false}}
{const _a=after;after=function(){_a.apply(this,arguments);record()}}
OA.reader.on("open",record);OA.reader.on("close",record);
OA.onMoved((book,one)=>{for(const p of HS.list)if(p.book===book){if(p.at!=null)p.at=one(p.at);if(p.ch!=null)p.ch=one(p.ch)}});
$("scroller").addEventListener("scroll",track,{passive:true});$("rbody").addEventListener("scroll",track,{passive:true});
for(const k of["mousedown","mouseup"])window.addEventListener(k,e=>{if(e.button!==3&&e.button!==4)return;e.preventDefault();if(k==="mouseup")move(e.button===3?-1:1)},true);
OA.command({title:"Back",keys:"Alt+Left",run:()=>move(-1)});
OA.command({title:"Forward",keys:"Alt+Right",run:()=>move(1)});

/* ---------- keyboard shortcuts ---------- */
const FIXED=[["Ctrl+K or /","Search this novel's story"],["Ctrl+F","Find in the open chapter, or search every novel"],["Enter and Shift+Enter","Next and previous match in the find bar"],["Escape","Close a dialog, the find bar or the reader"],["F11","Full screen"],["?","This list"],["Ctrl+S","Save in an editor"],["Ctrl+Enter","Save a new note (Enter alone for Love it)"],["Tab and arrow keys","Move between controls and along lists"],["Right-click in text","Cut, copy, paste, and what a red-marked word could have been"],["Mouse back and forward buttons","Back and forward"]];
const TAKEN={"ctrl+k":"searches the story","ctrl+f":"is Find","f11":"is full screen","escape":"closes things","/":"searches the story","?":"opens this list","shift+?":"opens this list","ctrl+s":"saves in an editor","ctrl+enter":"saves a note",
 "ctrl+c":"copies","ctrl+v":"pastes","ctrl+x":"cuts","ctrl+a":"selects all","ctrl+z":"undoes","ctrl+y":"redoes","alt+f4":"closes the window","ctrl+w":"belongs to the window","ctrl+r":"belongs to the window","ctrl+p":"belongs to the window","f5":"belongs to the window"};
const PRETTY={arrowleft:"Left",arrowright:"Right",arrowup:"Up",arrowdown:"Down"," ":"Space"};
function keyName(e){const k=e.key;if(/^(Control|Shift|Alt|Meta|AltGraph|CapsLock|Dead|Process)$/.test(k))return"";
 return[e.ctrlKey&&"Ctrl",e.altKey&&"Alt",e.shiftKey&&"Shift",e.metaKey&&"Meta"].filter(Boolean).concat(PRETTY[k.toLowerCase()]||(k.length===1?k.toUpperCase():k)).join("+")}
/* "" when the keys may be given to `title`, else why not */
function refuse(keys,title,cmds){const k=OA.normKeys(keys);if(!k)return"Those keys can't be used.";
 if(TAKEN[k])return`${keys} ${TAKEN[k]}.`;const last=k.split("+").pop();
 if(/^(tab|enter|space|backspace|delete)$/.test(last)||k.endsWith("++"))return`${keys} is needed for typing and moving around.`;
 if(!/(^|\+)(ctrl|alt|meta)\+/.test(k)&&!/^(shift\+)?f\d{1,2}$/.test(k))return"Use Ctrl or Alt with a key, or an F key, so typing never sets it off.";
 const other=cmds.find(c=>c.title!==title&&OA.normKeys(c.keys)===k);return other?`${keys} is already used by "${other.title}".`:""}
const allCommands=()=>OA.commands(true);
async function saveKeys(map){const r=await OA.call("settings.set",{values:{shortcuts:map}});if(r.error){OA.toast("Shortcuts not saved: "+r.error,"error");return false}OA.applySettings(r.settings||Object.assign({},OA.settings,{shortcuts:map}));return true}
function shortcutsDialog(){if(document.querySelector(".fd-keys"))return;let waiting=null,why="";
 const m=OA.modal('<div class="fd-keys"></div>',{title:"Keyboard shortcuts",wide:true,quick:true,onClose:()=>window.removeEventListener("keydown",capture,true)}),box=m.el.querySelector(".fd-keys");
 const user=()=>Object.assign({},OA.settings&&OA.settings.shortcuts);
 function draw(){const u=user(),top=box.closest(".oampanel"),y=top?top.scrollTop:0;
  box.innerHTML=`<p class="mute" role="status">${waiting?`Press the new keys for "${esc(waiting)}". Escape keeps the old ones. ${esc(why)}`:"Pick Change, then press the new keys."}</p>`
   +allCommands().map((c,i)=>`<div class="fd-row"><span class="fd-text">${esc(c.title)}${c.title in u?' <span class="pill">changed</span>':""}</span><kbd>${waiting===c.title?"Press keys…":esc(c.keys||"none")}</kbd><button class="pbtn" data-fd-k="set" data-i="${i}">Change</button><button class="pbtn" data-fd-k="clear" data-i="${i}" ${c.keys?"":"disabled"}>Clear</button><button class="pbtn" data-fd-k="reset" data-i="${i}" ${c.title in u?"":"disabled"}>Reset</button></div>`).join("")
   +`<div class="oabtns"><button class="pbtn" data-fd-k="all" ${Object.keys(u).length?"":"disabled"}>Reset all</button></div><h4>Always the same</h4>`+FIXED.map(([k,t])=>`<div class="fd-row"><span class="fd-text">${esc(t)}</span><kbd>${esc(k)}</kbd></div>`).join("");
  if(top)top.scrollTop=y;
  box.querySelectorAll("[data-fd-k]").forEach(b=>b.onclick=async()=>{const a=b.dataset.fdK,c=b.dataset.i!=null?allCommands()[+b.dataset.i]:null,map=user();why="";
   if(a==="set"){waiting=c.title;draw();return}waiting=null;
   if(a==="all"){await saveKeys({})}else{if(a==="clear")map[c.title]="";else{delete map[c.title];const bad=c.def&&allCommands().find(x=>x.title!==c.title&&OA.normKeys(x.keys)===OA.normKeys(c.def));if(bad){OA.toast(`${c.def} is now used by "${bad.title}". Change that one first.`,"warn");return}}await saveKeys(map)}draw()})}
 async function capture(e){if(!waiting)return;e.preventDefault();e.stopImmediatePropagation();
  if(e.key==="Escape"){waiting=null;why="";draw();return}const k=keyName(e);if(!k)return;
  const bad=refuse(k,waiting,allCommands());if(bad){why=bad;draw();return}
  const map=user();map[waiting]=k;waiting=null;why="";await saveKeys(map);draw()}
 window.addEventListener("keydown",capture,true);draw()}
document.addEventListener("keydown",e=>{if(e.key!=="?"||e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented||document.querySelector(".oamodal"))return;
 const a=document.activeElement;if(a&&(/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)||a.isContentEditable))return;e.preventDefault();shortcutsDialog()});
OA.command({title:"Keyboard shortcuts",run:shortcutsDialog});

/* ---------- shared by the two views: data fetched once the view is on screen, never by the preload ---------- */
function source(view){const S={key:null,data:null,busy:null,d:null};return{
 get(key){return S.key===key&&S.d===D?S.data:null},
 want(key,fn){if(S.key===key&&S.d===D&&S.data||S.busy===key)return;S.busy=key;const d=D;
  fn().then(r=>{if(S.busy!==key)return;S.busy=null;S.key=key;S.d=d;S.data=r;if(OA.tab()===view)render()})},
 drop(){S.key=S.data=S.busy=null}}}
const wait='<div class="empty">Reading the chapters…</div>';
const written=()=>!!(D&&D.chapters.some(c=>c.words&&c.n<=OA.n()));
const nothing=(title,will)=>`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>${title}</h3></div><div class="empty">No written chapters up to here yet. ${will}</div></section></div>`;
const seg=(attr,now,opts)=>`<div class="seg2">${opts.map(([v,l])=>`<button ${attr}="${v}" class="${String(now)===String(v)?"on":""}">${l}</button>`).join("")}</div>`;

/* ---------- Lines: first and last lines, repeated phrases ---------- */
const LV={mode:"lines",scope:"all",least:3,show:150,open:null,places:null},LS_=source("Lines");
const lvKey=()=>[OA.cur(),OA.n(),LV.mode,LV.mode==="lines"?"":LV.scope+LV.least].join("|");
function lineCell(x,side){const p=x[side];return`<div class="fd-cell clk" data-oakey data-fd-at="${x.n}|${p.s}|${p.e}">${esc(p.text)}</div>${x["flags_"+side].map(f=>`<div class="fd-flag">${esc(f)}</div>`).join("")}`}
function linesHtml(r){const rows=r.rows,from=Math.max(0,rows.length-LV.show);
 return(from?`<p class="mute">The newest ${rows.length-from} of ${rows.length} chapters are shown. <button class="pbtn" id="fdEarlier">Show earlier</button></p>`:"")
  +`<div class="fd-lines fd-head"><span>Chapter</span><span>First line</span><span>Last line</span></div>`+rows.slice(from).map(x=>`<div class="fd-lines"><b>${x.n}</b><div>${lineCell(x,"first")}</div><div>${lineCell(x,"last")}</div></div>`).join("")}
function placesHtml(){const p=LV.places;if(!p)return'<div class="mute">Looking…</div>';if(p.error)return`<div class="mute">${esc(p.error)}</div>`;
 return(p.total>p.places.length?`<div class="mute">First ${p.places.length} of ${p.total} places.</div>`:"")+p.places.map(x=>`<div class="fd-row clk" data-oakey data-fd-at="${x.ch}|${x.s}|${x.e}"><b>Chapter ${x.ch}</b><span class="fd-text">${esc(x.pre)}<mark>${esc(x.hit)}</mark>${esc(x.post)}</span></div>`).join("")}
function phrasesHtml(r){if(!r.phrases.length)return`<div class="empty">No phrase of 3 to 8 words is used ${LV.least} times or more ${LV.scope==="new"?"in the newest 25 chapters":"up to here"}.</div>`;
 return(r.total>r.phrases.length?`<p class="mute">The ${r.phrases.length} biggest of ${r.total} phrases are shown.</p>`:"")+r.phrases.map((x,i)=>`<div class="fd-row clk" data-oakey data-fd-ph="${i}"><span class="fd-text">${esc(x.text)}</span><span class="chip">${many(x.count,"time")}</span></div>${LV.open===x.text?`<div class="fd-places">${placesHtml()}</div>`:""}`).join("")}
function renderLines(){if(!written())return nothing("Lines","Each chapter's first and last line, and phrases used again and again, show here.");
 const r=LS_.get(lvKey()),lines=LV.mode==="lines",side=OA.lineSides&&OA.lineSides.modes.some(x=>x[0]===LV.mode); /* Scenes and Spelling are in 27-revise.js */
 return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Lines</h3>${seg("data-fd-mode",LV.mode,[["lines","First and last lines"],["phrases","Repeated phrases"],...(OA.lineSides?OA.lineSides.modes:[])])}</div>
  ${side?OA.lineSides.html(LV.mode):`${lines?"":`<div class="fd-tools">${seg("data-fd-scope",LV.scope,[["all","Whole novel"],["new","Newest 25 chapters"]])}<span class="mute">Used at least</span>${seg("data-fd-least",LV.least,[[3,"3 times"],[5,"5 times"],[8,"8 times"]])}</div>`}
  ${!r?wait:r.error?`<div class="empty">${esc(r.error)}</div>`:lines?linesHtml(r):phrasesHtml(r)}`}</section></div>`}
function afterLines(root){if(!written())return;const book=OA.cur(),key=lvKey(),lines=LV.mode==="lines";
 if(OA.lineSides&&OA.lineSides.modes.some(x=>x[0]===LV.mode)){root.querySelectorAll("[data-fd-mode]").forEach(b=>b.onclick=()=>{LV.mode=b.dataset.fdMode;LV.open=null;render()});OA.lineSides.after(root,LV.mode);return}
 LS_.want(key,()=>lines?OA.call("finding.lines",{book,upto:cap()}):OA.call("finding.phrases",{book,upto:cap(),scope:LV.scope,least:LV.least}));
 const set=(k,v)=>{LV[k]=v;LV.open=null;render()};
 root.querySelectorAll("[data-fd-mode]").forEach(b=>b.onclick=()=>set("mode",b.dataset.fdMode));
 root.querySelectorAll("[data-fd-scope]").forEach(b=>b.onclick=()=>set("scope",b.dataset.fdScope));
 root.querySelectorAll("[data-fd-least]").forEach(b=>b.onclick=()=>set("least",+b.dataset.fdLeast));
 OA.q(root,"#fdEarlier").onclick=()=>{LV.show+=150;render()};
 root.querySelectorAll("[data-fd-at]").forEach(x=>x.onclick=()=>{const [n,s,e]=x.dataset.fdAt.split("|").map(Number);OA.readerAt(book,n,{s,e})});
 root.querySelectorAll("[data-fd-ph]").forEach(x=>x.onclick=async()=>{const r=LS_.get(key);if(!r)return;const text=r.phrases[+x.dataset.fdPh].text;
  if(LV.open===text){LV.open=null;render();return}LV.open=text;LV.places=null;render();const p=await OA.call("finding.places",{book,phrase:text,upto:cap(),scope:LV.scope});if(LV.open===text){LV.places=p;if(OA.tab()==="Lines")render()}})}
OA.view({name:"Lines",group:"Read",order:55,render:renderLines,after:afterLines});

/* ---------- Replace ---------- */
const RP={book:null,find:"",repl:"",words:true,case:false,keep:true,first:"",last:"",pre:null,asked:null,off:new Set(),result:null,undone:null,busy:false,msg:""},ST=source("Replace");
const rpArgs=()=>({find:RP.find,replace:RP.repl,words:RP.words,case:RP.case,keep:RP.keep});
/* opens Replace with both fields filled (the spelling list's "Fix all") */
OA.replaceWith=(find,repl)=>{Object.assign(RP,{book:OA.cur(),find,repl,words:true,case:true,keep:false,first:"",last:"",result:null,undone:null});rpReset();for(const k of["fdFind","fdRepl","fdFirst","fdLast"])OA.forget(k);return OA.go("Replace")};
function rpReset(){RP.pre=null;RP.off=new Set();RP.msg=""}
OA.onMoved((book,one)=>{LS_.drop();LV.open=null;ST.drop();if(RP.book!==book)return;for(const k of["first","last"])if(+RP[k]>0)RP[k]=String(one(+RP[k]));RP.result=RP.undone=null;rpReset()});
const ticked=()=>{const hs=RP.pre.hits.filter(h=>!RP.off.has(h.id));return{n:hs.length,m:new Set(hs.map(h=>h.ch)).size}};
const goLabel=()=>{const t=ticked();return`Replace ${t.n} in ${many(t.m,"chapter")}`};
function previewHtml(){const p=RP.pre;if(!p)return"";if(!p.hits.length)return`<div class="empty">Nothing to replace${p.unread.length?"; some files could not be read: chapter "+list(p.unread):""}.</div>`;
 const by={};for(const h of p.hits)(by[h.ch]=by[h.ch]||[]).push(h);
 return`<div class="fd-tools"><button class="pbtn pri" id="fdGo" ${ticked().n&&!RP.busy?"":"disabled"}>${goLabel()}</button></div>`
  +(p.total>p.hits.length?`<p class="fd-flag">${p.total} places found; only the first ${p.cap} are shown and replaced. Run it again for the rest, or narrow the chapter range.</p>`:"")
  +(p.unread.length?`<p class="fd-flag">Not UTF-8 text, so left alone: chapter ${list(p.unread)}.</p>`:"")
  +Object.entries(by).map(([n,hs])=>`<div class="fd-ch"><div class="rd-dk">Chapter ${n}</div>${hs.map(h=>`<label class="fd-row"><input type="checkbox" data-fd-hit="${h.id}" data-oakey ${RP.off.has(h.id)?"":"checked"}><span class="fd-text">${esc(h.pre)}<del>${esc(h.hit)}</del><ins>${esc(h.new)}</ins>${esc(h.post)}</span>${h.shape?`<span class="chip">${h.shape}</span>`:""}</label>`).join("")}</div>`).join("")}
function resultHtml(){const r=RP.result;if(!r)return"";const left=r.left;
 return`<div class="fd-result"><p><b>Replaced ${r.count} in ${many(r.done.length,"chapter")}.</b></p>`
  +(r.skipped.length?`<p class="fd-flag">Changed since the preview, so left alone: chapter ${list(r.skipped)}.</p>`:"")
  +r.failed.map(f=>`<p class="fd-flag">Chapter ${f.ch} was not changed: ${esc(f.why)}</p>`).join("")
  +(r.marked.length?`<p class="mute">Marked "changed since ingest": chapter ${list(r.marked)}.</p>`:"")
  +(left.total?`<p>Cards and fact files still hold "${esc(RP.asked)}" in ${many(left.total,"place")}. They were not changed.</p><div class="fd-tools">${left.cards.map(c=>`<button class="pbtn" data-fd-card="${esc(c.id)}">${esc(c.name)} card (${c.count})</button>`).join("")}${left.facts.slice(0,60).map(f=>`<button class="pbtn" data-fd-fact="${f.ch}">${esc(f.file)} (${f.count})</button>`).join("")}${left.facts.length>60?`<span class="mute">and ${left.facts.length-60} more fact files</span>`:""}</div>`:"")+"</div>"}
function renderReplace(){if(RP.book!==OA.cur()){Object.assign(RP,{book:OA.cur(),find:"",repl:"",first:"",last:"",result:null,undone:null});rpReset()}
 if(!written())return nothing("Replace","Find and replace across chapters works once there is text.");
 const st=ST.get("s|"+OA.cur()),last=st&&st.last,n=cap();
 const box=(k,l)=>`<label class="fd-check"><input type="checkbox" id="fdR_${k}" ${RP[k]?"checked":""}>${l}</label>`;
 return`<div class="ov"><section class="card span12 m12"><div class="chead"><h3>Find and replace</h3></div>
  <div class="fd-tools"><input type="text" id="fdFind" maxlength="200" placeholder="Find" aria-label="Find" value="${esc(RP.find)}" autocomplete="off"><input type="text" id="fdRepl" maxlength="200" placeholder="Replace with" aria-label="Replace with" value="${esc(RP.repl)}" autocomplete="off"></div>
  <div class="fd-tools">${box("words","Whole words")}${box("case","Match case")}${box("keep","Keep capitals")}<span class="mute">Chapters</span><input type="number" id="fdFirst" min="1" placeholder="first" aria-label="First chapter" value="${esc(RP.first)}"><span class="mute">to</span><input type="number" id="fdLast" min="1" placeholder="last" aria-label="Last chapter" value="${esc(RP.last)}"><button class="pbtn pri" id="fdPreview" ${RP.busy?"disabled":""}>Preview</button></div>
  <p class="mute">Only chapter text is changed, never the lines above it, cards or fact files. Nothing is written before you press Replace.${n!=null?` Chapters after ${n} are hidden by the slider and are not touched.`:""}</p>
  ${RP.msg?`<p class="fd-flag" role="status">${esc(RP.msg)}</p>`:""}
  ${last?`<div class="fd-tools"><span class="mute">Last replacement: "${esc(last.find)}" with "${esc(last.replace)}" in ${many(last.chapters.length,"chapter")} (${esc(OA.when(last.at||""))}).</span><button class="pbtn" id="fdUndo">Undo the whole replacement</button></div>`:""}
  ${RP.undone?`<p>Put back ${many(RP.undone.back.length,"chapter")}.${RP.undone.edited.length?` <span class="fd-flag">Edited since, so not put back: chapter ${list(RP.undone.edited)}. Earlier versions are in the chapter's history.</span>`:""}${RP.undone.failed.length?` <span class="fd-flag">Could not be put back yet: chapter ${list(RP.undone.failed.map(x=>x.ch))}. Close any program that has the file open, then press Undo again.</span>`:""}</p>`:""}
  ${resultHtml()}${previewHtml()}</section></div>`}
async function preview(){if(RP.busy)return;rpReset();RP.result=RP.undone=null;const book=OA.cur(),n=cap();let last=RP.last;if(n!=null&&(!last||+last>n))last=n;
 RP.busy=true;RP.msg="Reading the chapters…";render();const r=await OA.call("finding.replace_preview",Object.assign({book,first:RP.first||null,last:last||null},rpArgs()));RP.busy=false;
 if(RP.book!==book)return;if(r.error){RP.msg=r.error}else{RP.msg="";RP.pre=r;RP.sent=rpArgs()}if(OA.tab()==="Replace")render()}
function changed(){ST.drop();if(OA.reload)OA.reload();else OA.invalidate()}
async function apply(){const book=OA.cur(),t=ticked(),pre=RP.pre,sent=RP.sent;if(RP.busy||!t.n)return;
 if(!await OA.confirm(`Replace ${t.n} in ${many(t.m,"chapter")}? You can undo it here.`,{ok:"Replace"}))return;
 RP.busy=true;const r=await OA.call("finding.replace_apply",Object.assign({book,chapters:pre.chapters,off:[...RP.off]},sent));RP.busy=false;
 if(r.error){RP.msg=r.error;render();return}rpReset();RP.result=r;RP.asked=sent.find;
 if(r.done.length)OA.undoToast(`Replaced ${r.count} in ${many(r.done.length,"chapter")}`,{book,files:r.files,after:()=>{if(RP.book===book){RP.result=null;rpReset()}ST.drop()}});
 changed();render()}
async function undo(){const book=OA.cur();if(RP.busy||!await OA.confirm("Put every chapter of the last replacement back?",{ok:"Undo it"}))return;
 RP.busy=true;const r=await OA.call("finding.replace_undo",{book});RP.busy=false;if(r.error){OA.toast(r.error,"error");return}OA.undoClear();RP.result=null;rpReset();RP.undone=r;changed();render()}
function afterReplace(root){if(!written())return;const book=OA.cur();ST.want("s|"+book,()=>OA.call("finding.replace_state",{book}));
 for(const [id,k] of [["fdFind","find"],["fdRepl","repl"],["fdFirst","first"],["fdLast","last"]]){const i=root.querySelector("#"+id);if(!i)continue;
  /* a preview belongs to what was typed: typing again takes it away */
  i.oninput=()=>{RP[k]=i.value;if(RP.pre){rpReset();root.querySelectorAll(".fd-ch").forEach(x=>x.remove());const g=root.querySelector("#fdGo");if(g)g.disabled=true}};
  i.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();preview()}}}
 for(const k of["words","case","keep"]){const c=root.querySelector("#fdR_"+k);if(c)c.onchange=()=>{RP[k]=c.checked;rpReset();render()}}
 OA.q(root,"#fdPreview").onclick=preview;OA.q(root,"#fdGo").onclick=apply;OA.q(root,"#fdUndo").onclick=undo;
 root.querySelectorAll("[data-fd-hit]").forEach(c=>c.onchange=()=>{if(c.checked)RP.off.delete(c.dataset.fdHit);else RP.off.add(c.dataset.fdHit);const g=root.querySelector("#fdGo");if(g){g.textContent=goLabel();g.disabled=!ticked().n}});
 root.querySelectorAll("[data-fd-card]").forEach(b=>b.onclick=()=>jump("e:"+b.dataset.fdCard));
 root.querySelectorAll("[data-fd-fact]").forEach(b=>b.onclick=()=>OA.readerAt(book,+b.dataset.fdFact))}
OA.view({name:"Replace",group:"Read",order:57,render:renderReplace,after:afterReplace});

/* ---------- search conditions: buttons under the Search field, so nobody has to learn the words ---------- */
const NM={key:null,people:[],places:[]};
/* put key:value in the search line, in place of any earlier one */
function withCond(q,key,value){const rest=q.replace(new RegExp(`\\b${key}:\\s*(?:"[^"]*"|“[^”]*”|\\S*)`,"gi"),"").replace(/\s+/g," ").trim();
 const v=/\s/.test(value)||key==="by"||key==="at"?`"${value.replace(/"/g,"")}"`:value;return(rest?rest+" ":"")+key+":"+v}
const options=(first,xs)=>`<option value="">${first}</option>`+xs.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join("");
OA.searchExtra={html:()=>`<div class="fd-tools fd-conds">${OA.cur()?`<select id="fdBy" aria-label="Said by">${options("Said by…",NM.people)}</select><select id="fdAt" aria-label="Place">${options("Place…",NM.places)}</select>`:""}
  <input type="text" id="fdChs" placeholder="Chapters, e.g. 100-200" aria-label="Chapters"><select id="fdKind" aria-label="Kind">${options("Kind…",["chapter","note","fact","card"])}</select><button class="pbtn" id="fdExact">Exact words</button></div>`,
 after(root,input){const put=(k,v)=>{input.value=withCond(input.value,k,v);input.dispatchEvent(new Event("input",{bubbles:true}))};
  for(const [id,k] of [["fdBy","by"],["fdAt","at"],["fdKind","kind"]]){const s=root.querySelector("#"+id);if(s)s.onchange=()=>{if(s.value){put(k,s.value);s.value=""}}}
  const c=root.querySelector("#fdChs");if(c)c.onchange=()=>{const v=c.value.replace(/\s/g,"");if(v){put("ch",v);c.value=""}};
  const x=root.querySelector("#fdExact");if(x)x.onclick=()=>{const t=input.value.trim();if(!t){input.value='""';input.focus();input.setSelectionRange(1,1);return}
   if(!t.includes('"')&&!t.includes(":")){input.value=`"${t}"`;input.dispatchEvent(new Event("input",{bubbles:true}))}else{input.value=t+' ""';input.focus();input.setSelectionRange(input.value.length-1,input.value.length-1)}};
  const book=OA.cur(),key=book+"|"+OA.n();if(book&&NM.key!==key){NM.key=key;OA.call("finding.search_names",{book,upto:cap()}).then(r=>{if(r.error||NM.key!==key)return;NM.people=r.people;NM.places=r.places;
   const by=$("fdBy"),at_=$("fdAt");if(by)by.innerHTML=options("Said by…",r.people);if(at_)at_.innerHTML=options("Place…",r.places)})}}};
})();
