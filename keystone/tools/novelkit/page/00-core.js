/* Overarch core (desktop app only): the OA object every feature module builds on, grouped navigation, charts,
   toast / modal / confirm, commands, reader hooks, Overview and entity card hooks. See docs/overarch-features-spec.md.
   Runs once, before the first render, in the page's global scope (it can see D, tab, views, render, ...). */
(function(){
"use strict";
const GROUP_ORDER=["All novels","Today","Overview","Story","Read","Plan","Stats","Publish","Research","Settings"];
const LEFT=new Set(["All novels","Today"]),RIGHT=new Set(["Research"]);
const GEAR=lu("gear",15);
const V=new Map();        /* view name -> {name, group, global, order, load, render, after, builtin, mod} */
const LAST={};            /* group -> last leaf opened in it */
const LS={};              /* load state per view+book: {gen, busy, has, data, stale} */
const OC=[],EC=[],CMDS=[],MODALS=[],RL={open:[],close:[]},RTOOLS=[];
let PK="",RSTATE=null;

function report(where,e,mod){const msg=String(e&&e.message||e);OA_ERR.push({module:mod||where,error:msg,where});console.error("Overarch: "+where,e)}
const isOn=()=>$("reader").classList.contains("on");

/* ---------- views and groups ---------- */
function slashKey(name){const k=String(name).toLowerCase().replace(/[^a-z0-9]+/g,"");if(k&&!SLASH[k])SLASH[k]=name;
 const w=String(name).toLowerCase().split(/[^a-z0-9]+/)[0];if(w&&w!==k&&!SLASH[w])SLASH[w]=name}
function addBuiltin(name,group,order,global){V.set(name,{name,group,order,global:!!global,builtin:true,mod:"core"})}
[["Overview","Overview",0],["Graph","Story",10],["Characters","Story",20],["Places & things","Story",30],["Threads","Story",40],
 ["Secrets","Story",50],["Timeline","Story",60],["Problems","Story",90],["Chapters","Read",10]].forEach(([n,g,o])=>addBuiltin(n,g,o,false));
if(APP){addBuiltin("All novels","All novels",0,true);addBuiltin("Research","Research",0,true)}
const groupOf=name=>{const v=V.get(name);return v?v.group:"Overview"};
const tabPref=()=>window.OA&&OA.settings&&OA.settings.tabs||{};
/* every view of a group, in the user's order (views not in their list keep the built-in order, after it) */
const leaves=g=>{const l=[...V.values()].filter(v=>v.group===g).sort((a,b)=>(a.order-b.order)||(a.name<b.name?-1:1)).map(v=>v.name),o=(tabPref().order||{})[g];
 if(!o)return l;const at=n=>{const i=o.indexOf(n);return i<0?o.length+l.indexOf(n):i};return l.slice().sort((a,b)=>at(a)-at(b))};
/* the ones the second row shows; `keep` (the open view) stays even when hidden, and a group never comes up empty */
const shown=(g,keep)=>{const h=tabPref().hidden||[],l=leaves(g),s=l.filter(n=>n===keep||!h.includes(n));return s.length?s:l};
function groups(){const gs=[...new Set([...V.values()].map(v=>v.group))];
 return gs.sort((a,b)=>{const i=GROUP_ORDER.indexOf(a),j=GROUP_ORDER.indexOf(b);return(i<0?GROUP_ORDER.indexOf("Research")-.5:i)-(j<0?GROUP_ORDER.indexOf("Research")-.5:j)})}

function view(def){
 if(!def||typeof def!=="object")throw Error("OA.view needs an object");
 const name=String(def.name||"").trim(),group=String(def.group||"").trim();
 if(!name||!group)throw Error("OA.view needs a name and a group");
 if(typeof def.render!=="function")throw Error(`view ${name}: render must be a function`);
 if(V.has(name)||views[name])throw Error(`view ${name} already exists`);
 const v={name,group,global:!!def.global,order:+def.order||0,load:typeof def.load==="function"?def.load:null,render:def.render,
  after:typeof def.after==="function"?def.after:null,mod:OA_CUR||"page",builtin:false};
 V.set(name,v);if(v.global)GLOBAL.add(name);views[name]=n=>renderView(v,n);slashKey(name);PK="";return v}

let WARM=0; /* true while preload() draws a view off screen */
const lkey=v=>v.name+"\u0001"+(v.global?"":(cur||""));
function errCard(title,msg){return`<div class="card oa-verr"><b style="color:var(--badfg)">${esc(title)}</b><p class="mute" style="margin:8px 0 0;overflow-wrap:anywhere">${esc(msg)}</p></div>`}
/* how: "pre" = fetched ahead of the first visit; "quiet" = the check after that first visit, drawn only if something changed */
const sig=d=>{try{return JSON.stringify(d)}catch(e){return null}};
async function startLoad(v,k,how){const s=LS[k]||(LS[k]={gen:0});if(s.busy)return;s.busy=1;const g=s.gen,n=+at.value,was=how==="quiet"?sig(s.data):null;let r;
 try{r=await v.load({book:v.global?null:cur,n})}catch(e){r={error:String(e&&e.message||e)}}s.busy=0;
 if(g!==s.gen){if(tab===v.name)later();return}  /* invalidated while loading: the next render loads again */
 r=r==null?{}:r;const sg=sig(r);
 /* quiet: the screen keeps what it shows while a field is in use, so its data stays too (its buttons hold on to that
    object, and a save written into it must be what the next redraw shows). Data a save changed meanwhile is newer than r.
    Either way r is dropped and the next redraw checks again (VK) */
 if(how==="quiet"){const a=document.activeElement;if(sg!=null&&sg===was){s.n=n;s.t=performance.now();s.sig=sg;return}
  if(sig(s.data)!==was||(tab===v.name&&a&&main.contains(a)&&a.matches("input,textarea,select,[contenteditable]"))){VK="";return}
  s.n=n;s.t=performance.now();s.data=r;s.sig=sg;if(tab===v.name)render();return}
 s.n=n;s.t=performance.now();
 s.data=r;s.has=1;s.stale=0;s.sig=sg;if(tab===v.name)render()}
/* opening a view shows the data it has at once (so its animation plays); if that data is old or for another chapter,
   it is fetched again once the animation is over */
let VK="";
function visit(v){const k=lkey(v),vk=tab+"\u0001"+(cur||""),s=LS[k];if(vk===VK)return;VK=vk;
 if(!v.load||!s||!s.has||s.busy||s.stale||(s.n===+at.value&&performance.now()-s.t<4000))return;
 setTimeout(()=>{if(LS[k]===s&&lkey(v)===k&&tab===v.name&&!s.stale)startLoad(v,k,"quiet")},600)}
function dataFor(v){const s=LS[lkey(v)];return s&&s.has?s.data:undefined}
function renderView(v,n){
 try{let data;
  if(v.load){const k=lkey(v),s=LS[k];
   if(!s||!s.has||s.stale){startLoad(v,k);if(!s||!s.has)return`<div class="empty oa-loading">Loading ${esc(v.name.toLowerCase())}…</div>`}
   data=LS[k].data;if(data&&data.error&&!v.ownErrors)return errCard("Could not load "+v.name,data.error)}
  const h=v.render(n,data);return h==null||h===""?`<div class="empty">Nothing to show here yet.</div>`:String(h)}
 catch(e){if(!WARM)report("view "+v.name,e,v.mod);return errCard("This view hit an error",String(e&&e.message||e))}}
function invalidate(name){for(const k of Object.keys(LS))if(name==null||k.split("\u0001")[0]===name){LS[k].gen++;LS[k].stale=1}
 if(name==null||tab===name)later()}
function loading(){const v=V.get(tab);if(!v||!v.load)return false;const s=LS[lkey(v)];return!s||!s.has||!!s.busy}

/* grouped tabs: the main row holds groups, a smaller segmented row under it holds the views of the open group */
const sub=document.createElement("div");sub.className="subrow";sub.id="subrow";sub.innerHTML='<nav class="seg2 subtabs" id="subtabs"></nav>';$("chromebar").appendChild(sub);
const gear=document.createElement("button");gear.className="iconbtn";gear.id="oagear";gear.title="Settings";gear.innerHTML=GEAR;gear.hidden=true;
document.querySelector(".tright").prepend(gear);
gear.onclick=()=>left(()=>{if(V.has("Settings")&&!sameTab("Settings")){tab="Settings";setTok(null);render()}});
const ICON={"All novels":HOMEI,Research:TRENDI};
paintTabs=function(){
 if(!V.has(tab))tab="Overview";
 const g=groupOf(tab);LAST[g]=tab;
 const gs=groups().filter(x=>x!=="Settings"),lv=shown(g,tab),key=gs.join("|")+"\u0001"+g+"\u0001"+lv.join("|")+"\u0001"+tab+"\u0001"+V.has("Settings");
 if(key===PK&&$("tabs").querySelector("button"))return;PK=key;
 let h="",side=null;
 for(const x of gs){const s=LEFT.has(x)?0:RIGHT.has(x)?2:1;if(side!==null&&s!==side)h+='<span class="tsep"></span>';side=s;
  const gl=leaves(x).every(n=>V.get(n).global);
  h+=`<button class="${x===g?"on":""}${ICON[x]?" gtab":""}" data-g="${esc(x)}"${gl?' data-global="1"':""}>${ICON[x]||""}${esc(x)}</button>`}
 $("tabs").innerHTML=h;
 $("tabs").querySelectorAll("button").forEach(b=>b.onclick=()=>left(()=>{const x=b.dataset.g,l=shown(x,x===g?tab:null);if(x===g&&sameTab(tab))return;tab=x===g?tab:(LAST[x]&&l.includes(LAST[x])?LAST[x]:l[0]);setTok(null);render()}));
 const st=$("subtabs");st.innerHTML=lv.length>1?lv.map(n=>`<button class="${n===tab?"on":""}" data-t="${esc(n)}">${esc(n)}</button>`).join(""):"";
 sub.classList.toggle("on",lv.length>1);st.querySelectorAll("button").forEach(b=>b.onclick=()=>left(()=>{if(sameTab(b.dataset.t))return;tab=b.dataset.t;setTok(null);render()}));
 gear.hidden=!V.has("Settings");gear.classList.toggle("on",g==="Settings");
 alignSub();const on=st.querySelector("button.on");if(on&&on.scrollIntoView)on.scrollIntoView({block:"nearest",inline:"nearest"})};
/* the second row is centred under the main tab bar (#tabs), not under the window: the bar sits between the brand and
   the buttons on the right, so its centre moves with them. A row wider than the room is clamped to the row's padding
   and scrolls (overflow fade in tabStrip). Runs after each paint, on resize and when either bar changes size. */
function alignSub(){const st=$("subtabs");if(!sub.classList.contains("on")){st.style.marginLeft="";return}
 st.style.marginLeft="0px";const t=$("tabs").getBoundingClientRect(),r=sub.getBoundingClientRect(),cs=getComputedStyle(sub);
 const lo=r.left+parseFloat(cs.paddingLeft),hi=r.right-parseFloat(cs.paddingRight),w=st.getBoundingClientRect().width;
 const left=Math.max(lo,Math.min(hi-w,t.left+t.width/2-w/2));st.style.marginLeft=Math.max(0,left-lo).toFixed(1)+"px"}
window.__alignSub=alignSub;
if(window.ResizeObserver){let q=0;const ro=new ResizeObserver(()=>{if(!q)q=requestAnimationFrame(()=>{q=0;alignSub()})});ro.observe($("tabs"));ro.observe(sub)}
window.addEventListener("resize",()=>alignSub());

/* after each render: the open view's after(root, n, data) */
const _after=after;
after=function(){putDrafts();keepFocus();_after();const v=V.get(tab);if(v)visit(v);if(v&&!(v.name in PERF.first)&&main.firstChild&&!main.querySelector(".oa-loading")&&(v.global||D))PERF.first[v.name]=Math.round(performance.now());
 if(v&&v.after&&!v.builtin&&main.firstChild&&!main.querySelector(".oa-loading,.oa-verr")){
 try{v.after(main,+at.value,dataFor(v))}catch(e){report("view "+v.name+" after()",e,v.mod)}}nameAll(main)};

function go(name,o){o=o||{};if(!V.has(name)){toast("There is no view called "+name,"error");return false}
 const run=()=>{tab=name;setTok(null);hideSugs();if(o.q!=null)q.value=String(o.q);if(o.at!=null&&!GLOBAL.has(name)){at.value=Math.max(0,Math.min(+at.max,+o.at))}
  render();if(o.ch!=null&&APP)openChapter(+o.ch)};
 /* another book: go on only if it is the one open afterwards (a failed or overtaken load says so itself) */
 const other=!!(o.book&&o.book!==cur&&!V.get(name).global),all=()=>{if(other)loadBook(o.book,false).then(()=>{if(cur===o.book)run()});else run();return true};
 return o.ch!=null&&!other?all():left(all)}

/* ---------- Overview and entity card hooks ---------- */
const _ov=views.Overview;
views.Overview=function(n){const h=_ov(n);if(!OC.length||q.value.trim()||!D)return h;let x="";
 for(const c of OC.slice().sort((a,b)=>a.order-b.order)){let inner="";try{inner=c.render(n)||""}catch(e){if(!WARM)report("overview card",e,c.mod);inner=errCard("This card hit an error",String(e&&e.message||e))}
  if(inner)x+=`<section class="card span${c.span} m12 oacard">${inner}</section>`}
 return x?h.replace(/<\/div>\s*$/,x+"</div>"):h};
const _ec=entityCard;
entityCard=function(e,n){const h=_ec(e,n);if(!EC.length)return h;let x="";
 for(const f of EC){try{x+=f.fn(e,n)||""}catch(err){report("entity card",err,f.mod)}}return x?h.replace(/<\/div>\s*$/,`<div class="oaent">${x}</div></div>`):h};

/* ---------- reader hooks ---------- */
function readerCtx(kind,n){return{kind,n,book:cur,title:$("rtitle").textContent,body:$("rbody")}}
function paintTools(){document.querySelectorAll(".rbar .oatool").forEach(b=>b.remove());if(!RSTATE)return;const close=$("rclose");
 RTOOLS.forEach((t,i)=>{let show;try{show=t.when?!!t.when(RSTATE):RSTATE.kind==="chapter"}catch(e){show=false}if(!show)return;
  const b=document.createElement("button");b.className="pbtn oatool";b.title=t.title;b.dataset.tool=i;b.innerHTML=t.icon||esc(t.title);
  b.onclick=()=>{try{t.run(RSTATE)}catch(e){report("reader tool "+t.title,e,t.mod);toast(t.title+": "+(e&&e.message||e),"error")}};close.before(b)})}
function emitOpen(kind,n){RSTATE=readerCtx(kind,n);paintTools();for(const f of RL.open){try{f(RSTATE)}catch(e){report("reader open hook",e,f.mod)}}}
/* guards: a module that holds unsaved work (the editor) can stop the reader being replaced. A guard returns null when
   nothing needs asking (then the open goes ahead at once), or a promise of true (go on) / false (stay). */
const RGUARD=[];
function guarded(go){let waits=[];for(const g of RGUARD){try{const r=g();if(r&&typeof r.then==="function")waits.push(r)}catch(e){report("reader guard",e,g.mod)}}
 if(!waits.length)return go();
 return (async()=>{for(const w of waits){let ok=false;try{ok=await w}catch(e){ok=false}if(ok===false)return false}return go()})()}
/* close the reader before the page behind it changes: true, or a promise of true / false when a guard has to ask */
function leave(){if(!isOn())return true;return guarded(()=>{$("reader").classList.remove("on");return true})}
function left(go){const r=leave();return r===true?go():r.then(y=>y?go():false)}
const _oc=openChapter;openChapter=function(n){return guarded(async()=>{await _oc(n);if(isOn()&&rch===n)emitOpen("chapter",n)})};
const _od=openDoc;openDoc=function(t,b,h){return guarded(()=>{_od(t,b,h);emitOpen("doc",0)})};
new MutationObserver(()=>{if(!isOn()&&RSTATE){const s=RSTATE;RSTATE=null;paintTools();for(const f of RL.close){try{f(s)}catch(e){report("reader close hook",e,f.mod)}}}})
 .observe($("reader"),{attributes:true,attributeFilter:["class"]});

/* ---------- keyboard: focus stays inside an open dialog or the reader and goes back where it came from; rows, tiles and
   cells that react to a click react to Enter and Space too ---------- */
const seen_=e=>!!(e&&e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden");
/* the surface on top (a dialog still open, the reader, else the page) gets it: never something behind it */
function giveBack(el){const md=MODALS[MODALS.length-1],top=md?md.root:isOn()?$("reader"):null;
 if(el&&!el.isConnected){const k=fkey(el),m=k&&[...(top||main).getElementsByTagName(el.tagName)].find(e=>fkey(e)===k);if(m)el=m}
 if(el&&el.isConnected&&el!==document.body&&seen_(el)&&(!top||top.contains(el)||(!md&&el.closest(".rd-pop"))))el.focus({preventScroll:true});
 else{const s=md?md.root.querySelector(".oampanel"):top?$("rbody"):$("scroller");if(s)s.focus({preventScroll:true})}}
let RFROM=null;
new MutationObserver(()=>{const r=$("reader"),a=document.activeElement;
 if(isOn()){if(!RFROM)RFROM={el:a};if(!r.contains(a)&&!MODALS.length&&!(a&&a.closest&&a.closest(".rd-pop")))$("rbody").focus({preventScroll:true})}
 else if(RFROM){const f=RFROM.el;RFROM=null;if(!a||a===document.body||r.contains(a))giveBack(f)}}).observe($("reader"),{attributes:true,attributeFilter:["class"]});
const FOCUS="button,input,select,textarea,summary,a[href],[tabindex]";
const PRESS="[data-sheet],[data-book],[data-note],[data-bid],[data-go],[data-tab],.clk,.clkb,.oamksort,[data-oakey]",OWN="button,a[href],input,select,textarea,summary,label,[tabindex]";
const PRESSED=new WeakSet(),grp=e=>e.closest("table,.rd-prose")||e.parentElement;
/* only when Tab is pressed, so a 1,200-row list costs nothing until then: one stop per list, the arrow keys move inside it */
function pressable(root){let last=null;for(const e of root.querySelectorAll(PRESS)){const g=grp(e);if(g===last||g._oak&&g._oak.isConnected)continue;if(e.matches(OWN)||e.closest(".oa-ghost,[inert]"))continue;last=g;g._oak=e;arm(e,0)}}
function arm(e,t){PRESSED.add(e);e.setAttribute("tabindex",t);if(!e.hasAttribute("role")&&!/^(TR|TD|TH)$/.test(e.tagName))e.setAttribute("role","button")}
function trap(e){const m=MODALS[MODALS.length-1],rd=!m&&isOn();if(!m&&!rd)return;const roots=m?[m.root]:[$("reader"),...document.querySelectorAll(".rd-pop")];
 const l=roots.flatMap(r=>[...r.querySelectorAll(FOCUS)]).filter(x=>x.tabIndex>=0&&!x.disabled&&seen_(x));if(!l.length){e.preventDefault();return}
 const a=document.activeElement,i=l.indexOf(a),inside=roots.some(r=>r.contains(a));
 /* on something that is not a stop itself (the text, the dialog's frame): leave it to the browser while a stop follows that way */
 const ends=i<0&&inside&&!l.some(x=>a.compareDocumentPosition(x)&(e.shiftKey?2:4));
 if(!inside||ends||(e.shiftKey?i===0:i===l.length-1)){e.preventDefault();l[e.shiftKey?l.length-1:0].focus()}}
window.addEventListener("keydown",e=>{if(e.key==="Tab"&&!e.ctrlKey&&!e.altKey){for(const r of[main,$("reader"),...MODALS.map(m=>m.root)])pressable(r);trap(e)}},true);
document.addEventListener("keydown",e=>{const t=e.target;if(!PRESSED.has(t)||e.ctrlKey||e.altKey||e.metaKey)return;const k=e.key;
 if(k==="Enter"||k===" "){e.preventDefault();if(!e.repeat)t.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,view:window}));return}
 const d={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1,Home:-1e9,End:1e9}[k];if(!d)return;e.preventDefault();
 const g=grp(t),l=[...g.querySelectorAll(PRESS)].filter(x=>grp(x)===g&&!x.matches("button,a[href],input,select,textarea,summary,label")&&(PRESSED.has(x)||!x.hasAttribute("tabindex"))&&seen_(x));
 const n=l[Math.max(0,Math.min(l.length-1,l.indexOf(t)+d))];if(!n||n===t)return;t.setAttribute("tabindex","-1");arm(n,0);g._oak=n;n.focus()});
/* a field without a label takes its name from the words next to it */
function nameOf(e){if(e.getAttribute("aria-label")||e.getAttribute("aria-labelledby")||e.title||(e.labels&&e.labels.length)||e.type==="hidden")return;
 let t=e.placeholder||"";if(!t){const p=e.previousElementSibling;if(p&&p.textContent&&!p.querySelector("input,select,textarea"))t=p.textContent}
 if(!t){const c=e.closest(".pbset,.oasrow,.gopt,.oastf,tr,li");const h=c&&c.querySelector("b,h4,span,th,td");if(h&&!h.contains(e))t=h.textContent}
 if(!t){const c=e.closest(".card");const h=c&&c.querySelector("h3");if(h)t=h.textContent}
 t=t.replace(/\s+/g," ").trim().slice(0,80);if(t)e.setAttribute("aria-label",t)}
const nameAll=r=>{for(const e of r.querySelectorAll("input,select,textarea"))nameOf(e)};
document.addEventListener("focusin",e=>{if(/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))nameOf(e.target)});

/* ---------- toast, modal, confirm ---------- */
function topY(){const c=$("chromebar");return c?Math.ceil(c.getBoundingClientRect().bottom):0}
/* a time from Python ("2026-12-22 17:31:22") as people read it: "2026-12-22 5:31 PM"; sec: "5:31:22 PM" */
const when=(t,sec)=>String(t==null?"":t).replace(/(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(:\d\d)?(\.\d+)?/g,(m,d,h,mi,s)=>`${d} ${+h%12||12}:${mi}${sec&&s||""} ${+h<12?"AM":"PM"}`);
/* o: {ms, button:{text, run(el)}}. el.shut() closes it early */
function toast(text,kind,o){o=o||{};let box=$("oatoasts");if(!box){box=document.createElement("div");box.id="oatoasts";box.setAttribute("role","status");document.body.appendChild(box)}
 box.style.top=topY()+12+"px";const same=!o.button&&[...box.children].find(x=>x.textContent===String(text)&&performance.now()-x._at<700);if(same)return same;
 const el=document.createElement("div");el._at=performance.now();el.className="oatoast "+(kind||"");el.textContent=String(text);if(kind==="error")el.setAttribute("role","alert");
 if(o.button){const b=document.createElement("button");b.className="pbtn";b.textContent=o.button.text;b.onclick=()=>o.button.run(el);el.classList.add("oahasbtn");el.appendChild(b)}box.appendChild(el);
 el.shut=()=>{if(el._shut)return;el._shut=1;clearTimeout(el._t);el.classList.remove("on");setTimeout(()=>el.remove(),350)};
 requestAnimationFrame(()=>{if(!el._shut)el.classList.add("on")});el._t=setTimeout(el.shut,o.ms||(kind==="error"?6500:3400));return el}
/* ---------- the undo strip: the toast of an action that wrote files, with Undo for 10 s.
   u: {book, files:[{chapter|card|plan|file|path, version, stamp, created}], kind, run(), after()}. `files` is what the action
   wrote, with the stamp it left; Python (comfort.undo) puts back all of them or none. run() may do the undo itself (an open
   editor) and return a promise; it returns nothing to leave it to Python. A newer action's toast replaces the old one. */
let UNDO=null;
function undoClear(){if(UNDO){if(UNDO.el)UNDO.el.shut();UNDO=null}}
function undoToast(text,u){u=u||{};undoClear();const files=(u.files||[]).filter(f=>f&&f.stamp&&(f.version||f.created));
 if(!files.length)return toast(text,u.kind||"ok");
 const me=UNDO={u,files,busy:false,el:null};me.el=toast(text,u.kind||"ok",{ms:10000,button:{text:"Undo",run:()=>undoRun(me)}});return me.el}
async function undoRun(me){if(!me||me.busy)return;me.busy=true;const el=me.el,b=el&&el.querySelector("button"),u=me.u;
 if(el)clearTimeout(el._t);if(b){b.disabled=true;b.textContent="Undoing…"}let r=null,own=null;
 try{own=u.run&&u.run();if(own)await own;else r=await OA.call("comfort.undo",{book:u.book||null,files:me.files})}catch(e){r={error:e&&e.message||String(e)}}
 if(el)el.shut();if(UNDO===me)UNDO=null;if(!r)return;
 if(r.error||!r.undone){toast(r.why||"Not undone: "+(r.error||"no answer"),"error");return}
 toast(r.text,"ok");if(r.note)toast(r.note,"warn");if(u.after){try{u.after(r)}catch(e){report("undo",e)}}
 OA.invalidate();if(OA.reloadSoon)OA.reloadSoon()}
function undoLast(){if(UNDO)return undoRun(UNDO);toast("There is no change to undo","warn")}
function modal(html,o){o=o||{};const wrap=document.createElement("div"),from=document.activeElement;wrap.className="oamodal";
 wrap.innerHTML=`<div class="oampanel card${o.wide?" wide":""}" role="dialog" aria-modal="true" aria-label="${esc(o.title||"Dialog")}" tabindex="-1" style="outline:0">${o.title?`<div class="chead"><h3>${esc(o.title)}</h3><button class="pbtn" data-oaclose="" data-oaleave="">Close</button></div>`:""}<div class="oambody"></div></div>`;
 wrap.querySelector(".oambody").innerHTML=html;let typed=false,res;const done=new Promise(r=>res=r);
 /* a double click asked for the same dialog again: the second one never shows and counts as cancelled */
 const top=MODALS[MODALS.length-1],key=(o.title||"")+"\u0001"+html,twin=!!(top&&top.key===key);if(!twin)document.body.appendChild(wrap);
 const m={root:wrap,key,el:wrap.querySelector(".oambody"),done,
  leave(){if(!typed||o.quick||![...wrap.querySelectorAll("input,textarea")].some(e=>/^(text|number|date|url|textarea)$/.test(e.type)&&e.value!==e.defaultValue&&e.value.trim())){m.close(null);return}
   confirm_("Close this and lose what you typed?",{ok:"Close it",cancel:"Keep writing",danger:true}).then(y=>{if(y)m.close(null)})},close(v){if(!wrap.isConnected)return;const had=wrap.contains(document.activeElement)||document.activeElement===document.body;wrap.remove();const i=MODALS.indexOf(m);if(i>=0)MODALS.splice(i,1);if(had)giveBack(from);
  if(o.onClose){try{o.onClose(v)}catch(e){report("modal onClose",e)}}res(v===undefined?null:v)}};
 wrap.addEventListener("mousedown",e=>{if(e.target===wrap&&!o.sticky)m.leave()});
 wrap.addEventListener("input",()=>{typed=true});if(twin){res(null);return m}
 wrap.addEventListener("click",e=>{const c=e.target.closest("[data-oaclose]");if(c)c.hasAttribute("data-oaleave")?m.leave():m.close(c.dataset.oaclose||null)});
 MODALS.push(m);requestAnimationFrame(()=>{if(!wrap.isConnected)return;nameAll(wrap);if(wrap.contains(document.activeElement))return;const f=wrap.querySelector("[autofocus],input,textarea,select,.oaprimary")||wrap.querySelector(".oampanel");f.focus()});return m}
function confirm_(text,o){o=o||{};const m=modal(`<p class="oaq">${esc(text)}</p><div class="oabtns"><button class="pbtn" data-oaclose="no">${esc(o.cancel||"Cancel")}</button><button class="pbtn pri oaprimary${o.danger?" danger":""}" data-oaclose="yes">${esc(o.ok||"OK")}</button></div>`,{title:o.title,sticky:false});
 return m.done.then(v=>v==="yes")}
/* an open menu over everything else hears the keys before all others (94-textmenu.js) */
let KEYS1=null;window.addEventListener("keydown",e=>{if(KEYS1)KEYS1(e)},true);
window.addEventListener("keydown",e=>{if(e.key==="Escape"&&MODALS.length&&!DD.sel&&!DP.inp){e.preventDefault();e.stopImmediatePropagation();MODALS[MODALS.length-1].leave()}},true);

/* ---------- commands ---------- */
const RESERVED=new Set(["ctrl+k","f11","escape","/"]);
const ARROWS={left:"arrowleft",right:"arrowright",up:"arrowup",down:"arrowdown"};
let USER={};
function normKeys(k){const p=String(k||"").toLowerCase().split("+").map(s=>s.trim()).filter(Boolean);if(!p.length)return"";
 const last=p.pop(),key=ARROWS[last]||last,mods=["ctrl","alt","shift","meta"].filter(m=>p.includes(m)||(m==="ctrl"&&p.includes("control"))||(m==="meta"&&p.includes("cmd")));return[...mods,key].join("+")}
function evKeys(e){const k=e.key.length===1?e.key.toLowerCase():e.key.toLowerCase();return[e.ctrlKey&&"ctrl",e.altKey&&"alt",e.shiftKey&&"shift",e.metaKey&&"meta"].filter(Boolean).concat(k).join("+")}
/* when(e): only while it says yes do the keys belong to the command; else they do what they always did */
function command(c){if(!c||!c.title||typeof c.run!=="function")throw Error("OA.command needs a title and run()");
 const k=normKeys(c.keys);if(k&&RESERVED.has(k))throw Error(`command ${c.title}: ${c.keys} is taken`);
 if(k&&CMDS.some(x=>x.k===k))throw Error(`command ${c.title}: ${c.keys} is already used`);
 const cmd={title:String(c.title),keys:c.keys?String(c.keys):"",k,run:c.run,when:c.when,mod:OA_CUR||"page"};CMDS.push(cmd);return cmd}
const keysFor=(title,def)=>Object.prototype.hasOwnProperty.call(USER,title)?USER[title]:def;
function rebind(map){USER={};const used=new Set();for(const [t,v] of Object.entries(map||{})){const k=normKeys(v);if(typeof v!=="string"||k&&(RESERVED.has(k)||used.has(k)))continue;if(k)used.add(k);USER[t]=v}}
/* all: also "Go to" the view on screen (the shortcut list) */
function commands(all){return[...[...V.values()].filter(v=>all||v.name!==tab).map(v=>({title:"Go to "+v.name,keys:keysFor("Go to "+v.name,""),def:"",run:()=>go(v.name),view:v.name})),...CMDS.map(c=>({title:c.title,keys:keysFor(c.title,c.keys),def:c.keys,run:c.run}))]}
function runCommand(title){const c=commands().find(x=>x.title===title);if(!c)return false;try{c.run()}catch(e){report("command "+title,e);toast(title+": "+(e&&e.message||e),"error")}return true}
document.addEventListener("keydown",e=>{if(e.repeat||MODALS.length||!CMDS.length)return;const typing=/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement&&document.activeElement.tagName||"");
 if(typing&&!(e.ctrlKey||e.altKey||e.metaKey))return;const k=evKeys(e),mine=Object.keys(USER).find(t=>USER[t]&&normKeys(USER[t])===k);
 const c=mine?CMDS.find(x=>x.title===mine)||commands().find(x=>x.title===mine):CMDS.find(x=>keysFor(x.title,null)===null&&x.k===k);if(!c||c.when&&!c.when(e))return;e.preventDefault();
 try{c.run()}catch(err){report("command "+c.title,err,c.mod)}});

/* ---------- charts (SVG/HTML strings in the page's look; hover tips via data-oatip) ---------- */
const col=(c,i)=>c||PAL[i%PAL.length];
const tipA=h=>` data-oatip="${esc(h)}"`;
const num=v=>v!=null&&v!==""&&isFinite(+v);
/* the numbers behind a chart, on its first element (92-comfort.js makes CSV and pictures from them) */
const csvA=(k,h,r,c)=>` data-oacsv="${esc(JSON.stringify({k,h,r,c}))}"`;
const cell=v=>num(v)?+v:"";
const emptyBox=t=>`<div class="empty">${esc(t||"No data yet.")}</div>`;
/* o.dots: [{i, v, color, hollow, label}] marks single points (a value set by hand, a planned chapter) as round dots
   in HTML, so they stay round however the chart is stretched */
const dots=(list,X,Y)=>Array.isArray(list)&&list.length?`<div class="oadots">${list.filter(d=>d&&num(d.v)&&num(d.i)).map(d=>`<span class="oadot${d.hollow?" hollow":""}" style="left:${X(+d.i)}%;top:${Math.max(0,Math.min(100,Y(+d.v)))}%;--c:${d.color||"var(--blue)"}"${d.label?` aria-label="${esc(d.label)}"`:""}></span>`).join("")}</div>`:"";
/* o.marks: [{v, label}] draws named lines at those heights instead of the four plain ones */
function line(series,o){o=o||{};if(!Array.isArray(series))series=[];if(series.length&&(typeof series[0]!=="object"||series[0]===null))series=[{name:o.name||"",ys:series}];
 series=series.filter(s=>s&&Array.isArray(s.ys));const n=Math.max(0,...series.map(s=>s.ys.length)),xs=o.xs||Array.from({length:n},(_,i)=>i+1);
 const vals=series.flatMap(s=>s.ys.filter(num).map(Number)),fmt=o.fmt||fk;if(!n||!vals.length)return emptyBox(o.empty);
 const lo=o.min!=null?+o.min:Math.min(0,...vals),top=o.max!=null&&+o.max>lo?+o.max:lo+niceMax(Math.max(...vals)-lo||1),X=i=>n<2?50:i/(n-1)*100,Y=v=>100-(v-lo)/(top-lo)*100;
 const path=ys=>{const runs=[];let r=null;ys.forEach((v,i)=>{if(!num(v)){r=null;return}if(!r)runs.push(r=[]);r.push([X(i),Y(+v)])});const d=runs.map(smoothPath).join("");return n<2&&d?d+" H100":d};
 const area=series.length===1&&o.area!==false&&series[0].ys.every(num)?`<path d="${path(series[0].ys)} V100 H${n<2?0:X(0)} Z" style="fill:${col(series[0].color,0)};stroke:none" fill-opacity=".12"/>`:"";
 const k=Math.ceil(n/120),cols=[];for(let i=0;i<n;i+=k){const j=Math.min(n-1,i+k-1);
  cols.push(`<i data-i="${j}"${tipA(`<b>${esc(xs[j]??j+1)}</b>`+series.map(s=>{const v=s.ys[j];return`<span class="sep">|</span>${s.name?esc(s.name)+" ":""}<b>${num(v)?esc(fmt(+v)):"-"}</b>`}).join(""))}></i>`)}
 const legend=series.length>1||o.legend?`<div class="legend">${series.map((s,i)=>{const lv=[...s.ys].reverse().find(num);return`<span><i style="--c:${col(s.color,i)}"></i>${esc(s.name)}${lv!=null?" <b>"+esc(fmt(+lv))+"</b>":""}</span>`}).join("")}</div>`:"";
 return`<div class="lchart oachart" style="height:${+o.height||190}px${o.marks?";margin-top:22px":""}"${csvA("line",[""].concat(series.map(s=>s.name||"value")),Array.from({length:n},(_,i)=>[xs[i]??i+1,...series.map(s=>cell(s.ys[i]))]),series.map((s,i)=>col(s.color,i)))}><svg viewBox="0 0 100 100" preserveAspectRatio="none">${(o.marks?o.marks.map(m=>Y(+m.v)/100):[0,.25,.5,.75]).map(f=>`<line x1="0" x2="100" y1="${f*100}" y2="${f*100}" stroke="var(--line)" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>`).join("")}
 ${area}${series.map((s,i)=>`<path d="${path(s.ys)}" style="stroke:${col(s.color,i)}" vector-effect="non-scaling-stroke"/>`).join("")}</svg>${o.marks?o.marks.map(m=>`<span class="oamark" style="top:${Y(+m.v)}%">${esc(m.label)}</span>`).join(""):`<span class="ytop">${esc(fmt(top))}</span>`}${dots(o.dots,X,Y)}<div class="oahz">${cols.join("")}</div></div>
 <div class="lax"><span>${esc(xs[0])}</span><span>${esc(xs[n-1])}</span></div>${legend}`}
function bars(items,o){o=o||{};items=(items||[]).filter(x=>x&&num(x.value));if(!items.length)return emptyBox(o.empty);const fmt=o.fmt||fk,mx=Math.max(...items.map(x=>Math.abs(+x.value)),1e-9);
 const clk=x=>x.ch!=null?` clk" data-ch="${+x.ch}`:x.book?` clk" data-book="${esc(x.book)}`:"";
 const data=csvA("bars",["","value"],items.map(x=>[String(x.label??x.ch??""),+x.value]),items.map((x,i)=>o.color||col(x.color,i)));
 if(o.vertical){const top=niceMax(mx);return`<div class="oacols" style="height:${+o.height||170}px"${data}>${items.map((x,i)=>`<div class="oacol${clk(x)}"${tipA(x.tip||`<b>${esc(x.label)}</b><span class="sep">|</span><b>${esc(fmt(+x.value))}</b>`)}><span style="height:${Math.max(Math.abs(+x.value)/top*100,x.value?1.5:0)}%;background:${o.color||col(x.color,i)}"></span></div>`).join("")}</div>
  <div class="lax"><span>${esc(items[0].label)}</span><span>${esc(items[items.length-1].label)}</span></div>`}
 return items.map((x,i)=>`<div class="hrow${clk(x)}"${i?"":data}${tipA(x.tip||`<b>${esc(x.label)}</b><span class="sep">|</span><b>${esc(fmt(+x.value))}</b>`)}><span class="an">${esc(x.label)}</span><span class="htr"><span class="hseg" style="width:${x.value?Math.max(Math.abs(+x.value)/mx*100,2):0}%;background:${o.color||col(x.color,i)}"></span></span><b>${esc(fmt(+x.value))}</b></div>`).join("")}
const shade=(v,mx,c)=>v>0?`color-mix(in srgb,${c||"var(--blue)"} ${Math.round(18+82*Math.min(v/mx,1))}%,var(--soft))`:"var(--soft)";
function heat(cells,o){o=o||{};const fmt=o.fmt||fk;
 if(o.rows&&o.cols){const R=o.rows,C=o.cols,vals=(cells||[]).flat().filter(num).map(Number);if(!R.length||!C.length||!vals.length)return emptyBox(o.empty);const mx=Math.max(...vals,1e-9),cw=18,lw=+o.labelWidth||90;
  return`<div class="oaheat"${csvA("grid",[""].concat(C.map(String)),R.map((r,i)=>[String(r),...C.map((c,j)=>cell((cells[i]||[])[j]))]),[o.color||"var(--blue)"])}><svg viewBox="0 0 ${lw+C.length*cw} ${18+R.length*cw}" width="${lw+C.length*cw}" height="${18+R.length*cw}">${C.map((c,j)=>j%Math.ceil(C.length/12)===0?`<text x="${lw+j*cw+cw/2}" y="12" text-anchor="middle" class="oaax">${esc(c)}</text>`:"").join("")}
  ${R.map((r,i)=>`<text x="${lw-6}" y="${18+i*cw+13}" text-anchor="end" class="oaax">${esc(r)}</text>`+C.map((c,j)=>{const v=(cells[i]||[])[j];return`<rect x="${lw+j*cw+1}" y="${18+i*cw+1}" width="${cw-2}" height="${cw-2}" rx="3" style="fill:${shade(num(v)?+v:0,mx,o.color)}"${tipA(`<b>${esc(r)}</b><span class="sep">|</span>${esc(c)}<span class="sep">|</span><b>${num(v)?esc(fmt(+v)):"-"}</b>`)}/>`}).join("")).join("")}</svg></div>`}
 const by={};for(const c of cells||[])if(c&&/^\d{4}-\d\d-\d\d$/.test(c.date||""))by[c.date]=(by[c.date]||0)+(+c.value||0);const ds=Object.keys(by).sort();if(!ds.length)return emptyBox(o.empty);
 const day=s=>new Date(s+"T12:00:00"),iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
 const end=o.end?day(o.end):day(ds[ds.length-1]),start=o.start?day(o.start):day(ds[0]);start.setDate(start.getDate()-((start.getDay()+6)%7));
 const mx=Math.max(...Object.values(by),1e-9),cw=13,rects=[];let w=0;
 for(const d=new Date(start);d<=end;d.setDate(d.getDate()+1)){const k=iso(d),r=(d.getDay()+6)%7;if(r===0&&d>start)w++;const v=by[k]||0;
  rects.push(`<rect x="${w*cw}" y="${r*cw}" width="${cw-2}" height="${cw-2}" rx="2.5" style="fill:${shade(v,mx,o.color)}"${tipA(`<b>${esc(k)}</b><span class="sep">|</span><b>${esc(fmt(v))}</b>${o.unit?" "+esc(o.unit):""}`)}/>`)}
 return`<div class="oaheat"${csvA("bars",["date",o.unit||"value"],ds.map(k=>[k,by[k]]),[o.color||"var(--blue)"])}><svg viewBox="0 0 ${(w+1)*cw} ${7*cw}" width="${(w+1)*cw}" height="${7*cw}">${rects.join("")}</svg></div>`}
function strip(items,o){o=o||{};items=(items||[]).filter(Boolean);if(!items.length)return emptyBox(o.empty);const fmt=o.fmt||fk,vals=items.map(x=>x.value).filter(num).map(Number),mx=Math.max(...vals,1e-9);
 return`<div class="oastrip"${csvA("bars",["","value"],items.map(x=>[String(x.label??(x.ch!=null?"Ch "+x.ch:"")),cell(x.value)]),[o.color||"var(--blue)"])}>${items.map(x=>`<span class="oacell${x.ch!=null?" clk":""}"${x.ch!=null?` data-ch="${+x.ch}"`:""} style="background:${x.color||(num(x.value)?shade(+x.value,mx,o.color):"var(--soft)")}"${tipA(x.tip||`<b>${esc(x.label??(x.ch!=null?"Ch "+x.ch:""))}</b>${num(x.value)?`<span class="sep">|</span><b>${esc(fmt(+x.value))}</b>`:""}`)}>${o.labels?esc(x.short??""):""}</span>`).join("")}</div>`}
/* one floating tip for every chart */
{let tipEl=null;const tipBox=()=>tipEl||(tipEl=Object.assign(document.createElement("div"),{className:"gtip oatip"}),document.body.appendChild(tipEl),tipEl);
 document.addEventListener("mouseover",e=>{const t=e.target.closest&&e.target.closest("[data-oatip]");const b=tipBox();if(!t){b.style.display="none";return}
  b.innerHTML=t.getAttribute("data-oatip");b.style.display="block";const r=t.getBoundingClientRect(),w=b.offsetWidth;
  b.style.left=Math.max(w/2+6,Math.min(innerWidth-w/2-6,r.left+r.width/2))+"px";b.style.top=Math.max(topY()+8,r.top-8)+"px"});
 document.addEventListener("scroll",()=>{if(tipEl)tipEl.style.display="none"},true)}

/* ---------- module runtime errors (thrown later, from a module's own handlers) ---------- */
window.addEventListener("error",e=>{const m=/oa\/([\w.-]+)$/.exec(String(e.filename||""));if(m&&m[1]!=="00-core.js")OA_ERR.push({module:m[1],error:String(e.message),runtime:true})});

/* ---------- settings applied at start (theme and text size) ---------- */
function applySettings(s,envTheme){if(!s)return;const light=(envTheme||s.theme)==="light";document.documentElement.classList.toggle("light",light);
 document.documentElement.classList.toggle("hc",!!s.contrast);
 document.documentElement.style.setProperty("--oa-zoom",String((+s.text_size||100)/100));OA.settings=s;rebind(s.shortcuts);
 for(const k in RC)delete RC[k];if($("tabs").querySelector("button"))paintTabs();if(D&&$("gcv")&&G.V)gDraw()} /* the graph's canvas keeps its own copy of the colours */

/* a damaged JSON store (features/store.py): tell the user once per kept copy which file, where the copy is and how to
   get a good version back. The rest of the app keeps working; saves to that file are refused until it is fixed. */
const DMG_SHOWN=new Set();
function damagedNotice(list){const fresh=(Array.isArray(list)?list:[]).filter(d=>d&&!DMG_SHOWN.has(d.path+"|"+d.kept));if(!fresh.length)return;
 fresh.forEach(d=>DMG_SHOWN.add(d.path+"|"+d.kept));
 setTimeout(()=>modal(fresh.map(d=>`<p>${esc(d.message)}</p>`).join("")+'<p class="mute">Everything else in the app keeps working.</p>',{title:fresh.length>1?"Some saved files are damaged":"A saved file is damaged"}),0)}

/* PERF: when each view first painted with its data, and every bridge call (name, start, ms), for the startup check */
const PERF={first:{},calls:[],busy:0,idle:0};
/* a double click sends the same write once: the second identical call gets the first one's answer */
const WRITES=/([._](add|save)|job_start|workflow\.ask|new_book|export_write)$/,SENT=new Map();
function call(name,args){name=String(name);if(!WRITES.test(name)){const p=send(name,args),from=dhome();if(/(set|mark)$/.test(name))p.then(r=>{if(r&&!r.error)sentDraft(args,from)});return p}let k;try{k=name+JSON.stringify(args||{})}catch(e){return send(name,args)}
 if(SENT.has(k))return SENT.get(k);for(const x of [...SENT.keys()])if(x.startsWith(name+"{"))SENT.delete(x); /* A, B, A: the third is a new write */
 const p=send(name,args),from=dhome(),drop=()=>{if(SENT.get(k)===p)SENT.delete(k)};SENT.set(k,p);p.then(r=>{if(r&&r.error)drop();else{sentDraft(args,from);setTimeout(drop,500)}});return p}
/* typed text outlives a redraw: a field with an id or data attributes gets its unsaved text back as long as the value
   behind it did not change. A write that carried the text, or OA.forget(), ends it */
const DRAFT=new Map(),dhome=()=>tab+"\u0001"+(GLOBAL.has(tab)?"":cur)+"\u0001",dkey=e=>{const a=e.id?"#"+e.id:[...e.attributes].filter(x=>x.name.startsWith("data-")).map(x=>x.name+"="+x.value).join("|");return a?dhome()+a:""};
const draftable=e=>/^(text|textarea|number|date|url|time|month)$/.test(e.type)&&main.contains(e);
main.addEventListener("input",e=>{const t=e.target;if(!draftable(t))return;const k=dkey(t);if(!k)return;if(t.value===t.defaultValue)DRAFT.delete(k);else{DRAFT.delete(k);DRAFT.set(k,{v:t.value,def:t.defaultValue,el:t});if(DRAFT.size>60)DRAFT.delete(DRAFT.keys().next().value)}},true);
function putDrafts(){if(!DRAFT.size)return;for(const e of main.querySelectorAll("input,textarea")){if(!draftable(e))continue;const k=dkey(e),d=k&&DRAFT.get(k);if(!d||d.el===e)continue;
 if(e.defaultValue!==d.def||e.value!==d.def){DRAFT.delete(k);continue}d.el=e;e.value=d.v}}
/* a redraw replaces the control in use: its successor gets the focus, so the keyboard keeps its place (after a mouse press
   only a text field does) */
let LASTF=null;main.addEventListener("focusin",e=>{const t=e.target,k=fkey(t);LASTF=k?{el:t,k,tab}:null});
document.addEventListener("mousedown",e=>{if(LASTF&&!LASTF.el.contains(e.target))LASTF=null},true);
function fkey(e){const d=[...e.attributes].filter(x=>x.name.startsWith("data-")).map(x=>x.name+"="+x.value).join("|");return e.id||d?e.tagName+"#"+e.id+"|"+d:""}
function keepFocus(){const f=LASTF,a=document.activeElement;if(!f||f.el.isConnected||f.tab!==tab||(a&&a!==document.body&&a!==$("scroller")))return;
 if(document.documentElement.classList.contains("bym")&&!/^(INPUT|TEXTAREA)$/.test(f.el.tagName))return;
 for(const e of main.getElementsByTagName(f.el.tagName))if(fkey(e)===f.k){if(e.matches(PRESS)&&!e.matches(OWN)){const g=grp(e);if(g._oak)g._oak.setAttribute("tabindex","-1");g._oak=e;arm(e,0)}
  const s=f.el.selectionStart;e.focus({preventScroll:true});try{if(s!=null)e.setSelectionRange(s,f.el.selectionEnd)}catch(_){}return}}
/* only drafts of the tab and book the write came from, and only text long enough to be no coincidence: a form with short or
   number fields calls OA.forget(id) after its save */
function sentDraft(args,from){if(!DRAFT.size)return;const seen=new Set(),walk=x=>{if(x==null)return;if(Array.isArray(x)){seen.add(x.join(", "));x.forEach(walk)}else if(typeof x==="object")Object.values(x).forEach(walk);else seen.add(String(x).trim())};walk(args);
 for(const [k,d] of [...DRAFT]){const v=d.v.trim();if(k.startsWith(from)&&v.length>=4&&isNaN(+v)&&seen.has(v))DRAFT.delete(k)}}
function forget(id){for(const k of [...DRAFT.keys()])if(k.startsWith(tab+"\u0001")&&(!id||k.endsWith("#"+id)))DRAFT.delete(k)}
/* chapters got other numbers (a split, a join, or its undo; 87-bookops.js). OA.onMoved(fn): fn(book,one) runs before the
   book is read again, one(old number) is the new one. Every screen that remembers a chapter number moves or drops it there.
   Here: the slider, and typed text whose field is named after its chapter (a typed chapter number that is not used yet goes). */
const MOVED=[],CHID=/^(#(?:oapp-c|pbNote-|pbWarn-))(\d+)(?=-|$)/,
 CHNO=/^#(?:fdFirst|fdLast|oapp-newch|cn-newch|cn-a|cn-b|pbMUp|pbExFrom|pbExTo|rlUpto)$/;
function moved(book,one){
 if(book===cur){const v=one(+at.value),m=one(+at.max);at.max=m;at.value=v}
 const all=[...DRAFT];DRAFT.clear();
 for(const [k,d] of all){const p=k.split("\u0001");if(p[1]===book&&CHNO.test(p[2]))continue;if(p[1]===book&&p.length===3)p[2]=p[2].replace(CHID,(m,a,n)=>a+one(+n));DRAFT.set(p.join("\u0001"),d)}
 for(const fn of MOVED)try{fn(book,one)}catch(e){console.error("onMoved",fn.mod,e);OA_ERR.push({module:fn.mod,error:String(e&&e.message||e)})}}
function send(name,args){if(!(window.pywebview&&pywebview.api&&pywebview.api.x))return Promise.resolve({error:"not running in the app"});
 const t0=performance.now(),rec={name:String(name),at:Math.round(t0),ms:null};if(PERF.calls.length<400)PERF.calls.push(rec);PERF.busy++;
 const end=()=>{rec.ms=Math.round(performance.now()-t0);if(--PERF.busy===0)PERF.idle=performance.now()};
 let p;try{p=pywebview.api.x(String(name),args||{})}catch(e){end();return Promise.resolve({error:String(e&&e.message||e)})}
 return Promise.resolve(p).then(r=>{end();if(r&&r._damaged)damagedNotice(r._damaged);return r==null?{error:"no answer"}:r},e=>{end();return{error:String(e&&e.message||e)}})}

/* OA.q(root,sel): the element, or a harmless stand-in when a view has no such element right now (an empty book, a
   card that only shows with data). Binding a handler to the stand-in does nothing, so after() never throws for it. */
const NIL={addEventListener(){},removeEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],focus(){},click(){},
 classList:{add(){},remove(){},toggle(){},contains:()=>false},style:{},dataset:{}}; /* plain object: assigning .onclick etc. is harmless */
const qNil=(root,sel)=>(root&&root.querySelector(sel))||NIL;
window.OA={version:1,q:qNil,view,go,call,cur:()=>cur,book:()=>D,n:()=>+at.value,tab:()=>tab,invalidate,forget,moved,
 onMoved(fn){if(typeof fn!=="function")throw Error("onMoved needs a function");fn.mod=OA_CUR||"page";MOVED.push(fn)},
 /* text typed on the page and not saved yet (85-edit.js asks about it before the window closes) */
 unsaved:()=>[...DRAFT.values()].some(d=>/^(text|textarea)$/.test(d.el.type)&&d.v.trim()!==""&&d.v!==d.def),loading,data:name=>{const v=V.get(name||tab);return v?dataFor(v):undefined},
 views:()=>[...V.values()].map(v=>({name:v.name,group:v.group,global:v.global,order:v.order,builtin:v.builtin,module:v.mod})),groupOf,groups,leaves,
 when,keysFirst:f=>{KEYS1=f},toast,undoToast,undoClear,undoLast,modal,confirm:confirm_,shownTabs:shown,command,commands,runCommand,normKeys,errors:()=>OA_ERR.slice(),applySettings,settings:null,
 reader:{on(ev,fn){if(!RL[ev])throw Error("reader events are open and close");if(typeof fn!=="function")throw Error("reader.on needs a function");fn.mod=OA_CUR||"page";RL[ev].push(fn)},
  tool(t){if(!t||!t.title||typeof t.run!=="function")throw Error("reader.tool needs a title and run()");const x={title:String(t.title),icon:t.icon||"",run:t.run,when:typeof t.when==="function"?t.when:null,mod:OA_CUR||"page"};RTOOLS.push(x);if(RSTATE)paintTools();return x},
  guard(fn){if(typeof fn!=="function")throw Error("reader.guard needs a function");fn.mod=OA_CUR||"page";RGUARD.push(fn)},
  leave,state:()=>RSTATE,isOpen:isOn},
 overviewCard(c){if(!c||typeof c.render!=="function")throw Error("overviewCard needs render()");OC.push({order:+c.order||0,span:[3,4,5,6,8,12].includes(+c.span)?+c.span:6,render:c.render,mod:OA_CUR||"page"})},
 entityCard(fn){if(typeof fn!=="function")throw Error("entityCard needs a function");EC.push({fn,mod:OA_CUR||"page"})},
 chart:{line,bars,heat,strip},esc,fk,md:mdHtml,
 preload:()=>({...PRE}),perf:()=>({first:{...PERF.first},calls:PERF.calls.map(c=>({...c})),busy:PERF.busy,idle:Math.round(PERF.idle),origin:performance.timeOrigin,bridge:PERF.bridge==null?null:Math.round(PERF.bridge),
  dom:(()=>{const n=performance.getEntriesByType("navigation")[0];return n?Math.round(n.domContentLoadedEventEnd):null})()})};

if(APP){const init=()=>call("settings.get").then(r=>{if(r&&r.settings)applySettings(r.settings,r.env_theme);
 return call("settings.errors")}).then(r=>{if(r&&r.errors)for(const e of r.errors)OA_ERR.push({module:"features/"+e.module+".py",error:e.error,python:true})});
 /* the startup numbers (self-test): when the page was told that it can call Python (the window program, not this page) */
 if(document.readyState!=="loading"&&window.pywebview&&window.pywebview.api){PERF.bridge=performance.now();init()}else window.addEventListener("pywebviewready",()=>{PERF.bridge=performance.now();init()},{once:true})}
/* ---------- preload ----------
   Right after the first screen is up, every other view's data is fetched and its page is built once off screen, so the
   first click on it has real content to animate instead of "Loading…". Nothing is shown, after() never runs here, and
   it steps aside while the user is clicking, typing or scrolling. Runs again for a newly opened book. */
const PRE={seq:0,book:null,done:0,total:0,ready:false,ms:0};let lastInput=0;
for(const k of["pointerdown","keydown","wheel"])window.addEventListener(k,()=>{lastInput=performance.now()},{capture:true,passive:true});
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const idle=()=>new Promise(r=>window.requestIdleCallback?requestIdleCallback(()=>r(),{timeout:400}):setTimeout(r,16));
function preOrder(){const gs=groups(),first=[],rest=[],mine=groupOf(tab);
 for(const g of gs){const l=leaves(g);if(g===mine)first.unshift(...l);else{first.push(l[0]);rest.push(...l.slice(1))}}
 return[...first,...rest].filter(n=>n!==tab).map(n=>V.get(n)).filter(Boolean)}
/* the first drawing of a page (text shapes, gradients, shadows) is what makes a first click stutter, so each one is
   really painted once: behind everything, next to invisible, in a closed shadow root no query or click can reach */
let WP=null;
function warmPage(){if(WP)return WP;const host=document.createElement("div");host.setAttribute("aria-hidden","true");host.inert=true;
 host.style.cssText="position:fixed;inset:0;z-index:-1;opacity:.01;pointer-events:none;overflow:hidden;contain:strict";
 const sh=host.attachShadow({mode:"closed"}),css=new CSSStyleSheet();
 css.replaceSync([...document.querySelectorAll("style")].map(s=>s.textContent).join("\n"));sh.adoptedStyleSheets=[css];
 const box=document.createElement("div");sh.appendChild(box);document.documentElement.appendChild(host);return WP={host,box}}
function warmEnd(){if(WP){WP.host.remove();WP=null}}
const frame=()=>new Promise(r=>{const t=setTimeout(r,200);requestAnimationFrame(()=>{clearTimeout(t);r()})});
async function warm(v){if(tab===v.name||(!v.global&&!D))return;let h="";WARM++;try{h=views[v.name](+at.value)}catch(e){console.error("warm "+v.name,e)}finally{WARM--}
 if(!h||document.hidden)return;
 try{const w=warmPage(),m=main.getBoundingClientRect();w.box.style.cssText=`position:absolute;left:${m.left}px;top:${Math.max(0,m.top)}px;width:${m.width}px`;
  w.box.innerHTML=h;await frame();await frame()}catch(e){console.error("warm "+v.name,e)}finally{if(WP)WP.box.textContent=""}}
async function preload(){const my=++PRE.seq,book=cur,t0=performance.now(),list=preOrder();PRE.book=book;PRE.done=0;PRE.total=list.length;PRE.ready=false;
 const gone=()=>my!==PRE.seq||cur!==book;
 const ready=async()=>{while(!gone()&&performance.now()-lastInput<450)await nap(120)};
 while(!gone()&&loading())await nap(40); /* the screen the user is looking at comes first */
 let i=0;const lane=async()=>{while(i<list.length&&!gone()){const v=list[i++];await ready();if(gone())return;
  if(v.load){const k=lkey(v),s=LS[k];if(!s||!s.has)await startLoad(v,k,"pre")}
  else if(v.name==="All novels"){if(!L)await loadLibrary()}else if(v.name==="Research"){if(!R)await loadResearch()}
  PRE.done++}};
 await Promise.all([lane(),lane(),lane()]);if(gone())return;PRE.ready=true;PRE.ms=Math.round(performance.now()-t0);
 for(const v of list){await ready();await idle();if(gone())return;await warm(v)}
 warmEnd();
 PRE.drawn=Math.round(performance.now()-t0)}
if(APP){const _sd=setData;setData=function(d,keep){
  if(keep)for(const k of Object.keys(LS)){LS[k].gen++;LS[k].stale=1} /* Refresh: every view fetches again when next shown */
  const r=_sd.apply(this,arguments);if(PRE.book!==cur)setTimeout(()=>{if(PRE.book!==cur)preload()},60);
  else if(PRE.ready){if(!L)loadLibrary();if(!R)loadResearch()} /* Refresh emptied these two */
  return r}}
/* a file dropped on the window would make the browser open it and throw the page away, unsaved edits included */
for(const k of["dragover","drop"])window.addEventListener(k,e=>{const d=e.dataTransfer,f=d&&[...(d.types||[])].includes("Files");
 if(f&&!e.defaultPrevented&&!(e.target.closest&&e.target.closest("input[type=file]"))){e.preventDefault();if(k==="dragover")d.dropEffect="none"}});
})();
