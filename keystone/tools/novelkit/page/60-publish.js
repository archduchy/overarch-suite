/* Publish group: Links, Calendar, Export, Checklist, Rules, Title lab, Covers, Deals. Actions: features/publishing.py.
   Nothing here publishes, posts or signs in anywhere; every write lands in the book's app/ folder, appdata/ or the export folder you pick. */
(function(){
"use strict";
const esc=OA.esc,DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const ST={};const st=k=>{const key=(OA.cur()||"")+"|"+k;return ST[key]||(ST[key]={})};
/* chapters got other numbers: the picks for an export and an open checklist start fresh, the schedule is read again */
OA.onMoved(book=>{const x=ST[book+"|exp"],c=ST[book+"|cal"],k=ST[book+"|chk"];if(x&&x.sel){x.sel=new Set();x.vol=x.want=x.prev=null;x.tick=false}
 if(c){c.days=null;c.mup=""}if(k){k.req=(k.req||0)+1;k.ch=k.detail=k.of=null}});
const bk=()=>OA.cur();
const call=(a,args)=>OA.call(a,Object.assign({book:bk()},args||{}));
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const nfmt=x=>(+x||0).toLocaleString("en-US");
const redraw=()=>{try{render()}catch(e){console.error(e)}};
function fail(r){if(r&&r.error){OA.toast(r.error,"error");return true}return false}
function card(title,body,span,head){return`<section class="card span${span||6} m12"><div class="chead"><h3>${esc(title)}</h3>${head||""}</div>${body}</section>`}
function chip(text,kind){return`<span class="pbchip ${kind||""}">${esc(text)}</span>`}
function note(t){return`<p class="mute pbnote">${t}</p>`}
function emptyBox(t){return`<div class="empty">${esc(t)}</div>`}
const STAT={ok:["ok","OK"],warn:["warn","Check"],fail:["bad","Fix"],info:["","Note"]};
async function copy(text){try{await navigator.clipboard.writeText(text);return true}catch(e){}
 try{const t=document.createElement("textarea");t.value=text;t.style.cssText="position:fixed;left:-9999px";document.body.appendChild(t);t.select();const ok=document.execCommand("copy");t.remove();return ok}catch(e){return false}}
const said=(ok,yes,no)=>OA.toast(ok?yes||"Copied":no||"Could not copy",ok?"ok":"error");
function readFile(f){return new Promise(ok=>{const fr=new FileReader();fr.onload=()=>{const s=String(fr.result),i=s.indexOf(",");ok({b64:i>=0?s.slice(i+1):"",filename:f.name})};fr.onerror=()=>ok(null);fr.readAsDataURL(f)})}
/* a button that is working ignores further clicks */
async function busy(b,f){if(!b||b.disabled)return;b.disabled=true;try{return await f()}finally{b.disabled=false}}
/* drop unsaved text on purpose. The fields go back to what was drawn too: a redraw with the same HTML keeps the page as it is */
function drop(root,...ids){for(const i of ids){OA.forget(i);const e=root.querySelector("#"+i);if(!e)continue;if(e.tagName==="SELECT")e.selectedIndex=Math.max(0,[...e.options].findIndex(o=>o.defaultSelected));else e.value=e.defaultValue}}
/* the long chapter lists keep their place when a click redraws the view */
function keepTop(root,s){const x=root.querySelector(".pbscroll");if(!x)return;if(s.top)x.scrollTop=s.top;x.onscroll=()=>{s.top=x.scrollTop}}
/* the chapter slider moved: load again. Never while a load runs: that would throw its answer away and start over for ever */
let WN=0;
function when(d,n){const my=++WN,t=OA.tab();if(!d||d.n==null||+d.n===+n)return;
 const go=()=>{if(my!==WN||OA.tab()!==t)return;if(OA.loading())setTimeout(go,60);else OA.invalidate(t)};setTimeout(go,0)}
OA.follow=when;

/* ------------------------------------------------------------------ Links */
OA.view({name:"Links",group:"Publish",order:0,load:({book})=>OA.call("pub.links",{book}),
 render(n,d){const s=st("links");
  const form=`<p class="pbnote mute">Paste the address of your novel's page on <b>WebNovel</b> or <b>Royal Road</b>. The scraper reads only these public pages, never a chapter, and never signs in. Other sites cannot be tracked; keep them in Deals.</p>
   <div class="pbrow"><input type="text" id="pbLUrl" class="pbwide" aria-label="Address of the novel's page" placeholder="https://www.royalroad.com/fiction/12345" value="${esc(s.url||"")}">
   <select id="pbLPlat" aria-label="Platform"><option value="">Platform: detect</option><option value="webnovel" ${s.plat==="webnovel"?"selected":""}>WebNovel</option><option value="royalroad" ${s.plat==="royalroad"?"selected":""}>Royal Road</option></select>
   <input type="date" id="pbLPub" title="Date the novel went live there (optional)" value="${esc(s.pub||"")}"><button class="pbtn pri" id="pbLAdd">Add link</button></div>
   <div id="pbLMsg" class="pbmsg ${s.msgKind||""}">${esc(s.msg||"")}</div>`;
  const rows=d.links.length?`<div class="sheet"><table><tr><th>Site</th><th>Address</th><th>Live since</th><th>Status</th><th></th></tr>${d.links.map(l=>`<tr><td>${esc(l.platform||"?")}</td><td class="pbcode">${esc(l.url)}</td><td class="mute">${esc(l.published||"not set")}</td>
    <td>${l.ok?chip("Tracked","ok"):chip("Not used","bad")}${l.ok?"":`<div class="mute pbsmall">${esc(l.explain||l.why||"")}</div>`}</td>
    <td><button class="pbtn" data-pb-lrm="${l.index}" data-pb-lurl="${esc(l.url)}">Remove</button></td></tr>`).join("")}</table></div>`:emptyBox(d.empty);
  return`<div class="ov pb">${card("Add a platform link",form,12)}${card("Your links",rows,12)}
   ${card("What this feeds",note("The list is saved in <code>app/publish.json</code> in the shape the scraper reads: <code>{\"links\":[{platform, url, book_id, published}]}</code>. The Stats group shows the numbers once the scraper has run. Public pages give book totals only; per-chapter numbers come from the CSV import in Stats.")+note("Rejected links are explained here and are not saved."),12)}</div>`},
 after(root,n,d){const s=st("links"),msg=root.querySelector("#pbLMsg");
  const val=()=>({url:root.querySelector("#pbLUrl").value,platform:root.querySelector("#pbLPlat").value,published:root.querySelector("#pbLPub").value});
  const keep=()=>{const v=val();s.url=v.url;s.plat=v.platform;s.pub=v.published};
  OA.q(root,"#pbLAdd").onclick=e=>busy(e.currentTarget,async()=>{keep();const v=val();const r=await call("pub.link_add",v);if(fail(r))return;
   if(!r.ok){s.msg=r.explain||r.reason;s.msgKind="bad";msg.textContent=s.msg;msg.className="pbmsg bad";return}
   s.msg=r.already_listed?"That link was already listed; its date was updated.":"Added. The scraper will include it in the next update.";s.msgKind="ok";s.url="";s.pub="";OA.forget();Object.assign(d,r);redraw()});
  OA.q(root,"#pbLUrl").onkeydown=e=>{if(e.key==="Enter")root.querySelector("#pbLAdd").click()};
  OA.q(root,"#pbLUrl").oninput=async e=>{keep();const v=val();if(!v.url.trim()){msg.textContent="";msg.className="pbmsg";return}
   const r=await OA.call("pub.link_check",v);if(root.querySelector("#pbLUrl")!==e.target)return;const w=val();if(w.url!==v.url||w.platform!==v.platform)return; /* an answer for an earlier text */
   msg.textContent=r.ok?"This link is accepted: "+r.link.url:(r.explain||r.reason);msg.className="pbmsg "+(r.ok?"ok":"bad")};
  root.querySelectorAll("[data-pb-lrm]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Remove this link from the list? The scraper stops tracking it. Numbers it already collected stay.",{ok:"Remove"}))return;
   const r=await call("pub.link_remove",{index:+b.dataset.pbLrm,url:b.dataset.pbLurl});if(fail(r))return;Object.assign(d,r);redraw()})}});

/* ------------------------------------------------------------------ Calendar */
OA.view({name:"Calendar",group:"Publish",order:10,load:async({book,n})=>{const [d,l]=await Promise.all([OA.call("pub.cal_get",{book,n,site:st("cal").site||""}),OA.call("outreach.launch",{book})]);if(d&&!d.error)d.launch=l;return d},
 render(n,d){if(OA.outreach.side()==="launch"){when(d,n);return OA.outreach.launchHtml(d)}
  const s=st("cal"),p=d.pattern||{days:[0,1,2,3,4],per_day:1,time:"18:00"};
  if(s.days==null||s.of!==d.site){s.of=s.site=d.site;s.first=d.first||1;s.ahead=d.ahead||0;s.days=p.days.slice();s.per=p.per_day;s.time=p.time;s.warn=d.warn_days}
  const plan=d.plan,kpi=(l,v,sub,cls)=>`<div class="kpi" style="cursor:default"><span>${l}</span><b>${v}</b><i class="${cls||""}">${sub||""}</i></div>`;
  let alert="";
  if(d.site&&d.warn)alert=`<div class="pbmsg bad">${plural(d.reserve,"chapter")} ready for this site. You want to keep ${d.ahead} ahead.</div>`;
  else if(plan&&d.warn)alert=`<div class="pbmsg bad">${plan.runs_out?`The reserve runs out on <b>${esc(plan.runs_out)}</b>, in ${plural(d.days_left,"day")}. Your warning is ${plural(d.warn_days,"day")}.`:""} Write more chapters.</div>`;
  const kp=`<div class="kpis">${kpi("Chapters in reserve",nfmt(d.reserve),`${nfmt(d.reserve_words)} words written, not yet published`,d.warn?"bad":"")}
   ${kpi("Reserve runs out",plan&&plan.runs_out?esc(plan.runs_out):"-",plan?(d.days_left!=null?plural(d.days_left,"day")+" from today":""):"set a schedule",d.warn?"bad":"")}
   ${kpi("Written",nfmt(d.written),d.hidden_by_slider?"the chapter slider is at 0":d.written&&+d.n?`up to chapter ${+d.n}`:"nothing yet")}${kpi("Marked published",nfmt(d.published),d.none_marked?"none marked yet":"")}</div>`;
  const form=`<div class="pbrow">${DAYS.map((x,i)=>`<button class="pbtn pbday ${s.days.includes(i)?"pri":""}" data-pb-day="${i}">${x}</button>`).join("")}</div>
   <div class="pbrow"><label class="pblab">Chapters per day <input type="number" id="pbCPer" min="1" max="20" value="${+s.per||1}"></label>
   <label class="pblab">Time (your clock) <input type="time" id="pbCTime" value="${esc(s.time||"18:00")}"></label>
   ${d.site?`<label class="pblab">First chapter on this site <input type="number" id="pbCFirst" min="1" max="100000" value="${+s.first||1}"></label><label class="pblab">Chapters to keep ahead <input type="number" id="pbCAhead" min="0" max="1000" value="${+s.ahead||0}"></label>`
   :`<label class="pblab">Warn when the reserve lasts <input type="number" id="pbCWarn" min="0" max="365" value="${+s.warn||0}"> days or less</label>`}
   <button class="pbtn pri" id="pbCSave">Save schedule</button></div>${note("The app only plans and reminds. It does not post anything; you publish on the site yourself, then mark the chapters here.")}${OA.outreach.siteSwitch(d)}`;
  let up="";
  if(d.empty)up=emptyBox(d.empty);
  else if(!plan)up=emptyBox(d.note||"Set a schedule to see upcoming releases.");
  else up=`<div class="sheet"><table><tr><th>Date</th><th>Time</th><th>Chapters</th></tr>${plan.slots.map(x=>`<tr class="${x.chapters.length<(d.pattern?d.pattern.per_day:1)?"pbgap":""}"><td>${esc(x.weekday)} ${esc(x.date)}</td><td>${esc(OA.when(x.date+" "+x.time).slice(11))}</td>
    <td>${x.chapters.length?x.chapters.map((c,i)=>`${c}${x.titles[i]?": "+esc(x.titles[i]):""}`).join("<br>"):'<span class="pbchip bad">nothing ready</span>'}${x.due?` ${chip("due now","warn")}`:""}${x.chapters.length&&x.short?` ${chip(x.short+" short","warn")}`:""}</td></tr>`).join("")}</table></div>`;
  const nxt=d.next_chapters.length?d.next_chapters.map(c=>`<div class="pbline"><span>${c.n}: ${esc(c.title||"(no title)")}</span><button class="pbtn" data-pb-mark="${c.n}">Mark published</button></div>`).join(""):emptyBox(d.written?"Every written chapter is marked published.":d.hidden_by_slider?"The chapter slider is at 0.":"Nothing is written yet.");
  const marks=`<div class="pbrow"><label class="pblab">Date <input type="date" id="pbMDate" value="${esc(s.mdate||today())}"></label>
   <label class="pblab">Mark chapters 1 to <input type="number" id="pbMUp" min="1" value="${esc(s.mup||"")}" placeholder="N"></label><button class="pbtn" id="pbMUpGo">Mark them published</button></div>
   ${d.none_marked&&d.written?note("Nothing is marked published yet, so every written chapter counts as reserve. If some are already live, mark them above."):""}`;
  const rec=d.recent_marks.length?d.recent_marks.map(m=>`<div class="pbline"><span>Chapter ${m.n} <span class="mute">published ${esc(m.date)}</span></span><button class="pbtn" data-pb-unmark="${m.n}">Undo</button></div>`).join(""):emptyBox("No chapter marked yet.");
  when(d,n);
  return`<div class="ov pb">${OA.outreach.sideSeg(d)}${alert?`<div class="span12">${alert}</div>`:""}<div class="span12">${kp}</div>${OA.outreach.sitesHtml(d)}${card(d.sites&&d.sites.length?"Schedule for "+d.sites.find(x=>x.key===d.site).name:"Schedule",form,12)}${card("Upcoming releases",up,7)}
   ${card("Next to publish",nxt+marks,5)}${card("Recently marked",rec,12)}${OA.releaseCal?OA.releaseCal.html(d):""}</div>`},
 after(root,n,d){const s=st("cal");if(OA.outreach.launchAfter(root,d))return;if(OA.releaseCal)OA.releaseCal.after(root,d);
  root.querySelectorAll("[data-pb-day]").forEach(b=>b.onclick=()=>{const i=+b.dataset.pbDay;s.days=s.days.includes(i)?s.days.filter(x=>x!==i):[...s.days,i];b.classList.toggle("pri")});
  const rd=()=>{s.per=+root.querySelector("#pbCPer").value;s.time=root.querySelector("#pbCTime").value||(d.pattern?d.pattern.time:"18:00");const v=(i,k)=>{const e=root.querySelector(i);if(e)s[k]=+e.value};v("#pbCWarn","warn");v("#pbCFirst","first");v("#pbCAhead","ahead")};OA.outreach.sitesAfter(root,d,s);
  OA.q(root,"#pbCSave").onclick=e=>busy(e.currentTarget,async()=>{rd();const r=await call("pub.cal_set",{pattern:{days:s.days,per_day:s.per,time:s.time},...(d.site?{site:d.site,first:s.first,ahead:s.ahead}:{warn_days:s.warn}),n:OA.n()});if(fail(r)){const p=d.pattern||{days:[0,1,2,3,4],per_day:1,time:"18:00"},v={pbCPer:["per",p.per_day],pbCTime:["time",p.time],pbCWarn:["warn",d.warn_days],pbCFirst:["first",d.first||1],pbCAhead:["ahead",d.ahead||0]};
    OA.outreach.back(Object.keys(v),(ids,all)=>{ids.forEach(i=>{s[v[i][0]]=v[i][1]});if(all)s.days=p.days.slice()});return}delete d.empty;Object.assign(d,r);const ids=["pbCPer","pbCTime","pbCWarn","pbCFirst","pbCAhead"];ids.forEach(i=>OA.forget(i));s.time=r.pattern.time;OA.toast("Schedule saved","ok");redraw();OA.outreach.plain(ids)});
  const mk=async a=>{s.mdate=root.querySelector("#pbMDate").value;const r=await call("pub.cal_mark",Object.assign({date:s.mdate||null,n:OA.n(),site:d.site||""},a));if(fail(r)){if(a.upto)OA.outreach.back(["pbMUp"],()=>{s.mup=""});return}delete d.empty;Object.assign(d,r);if(a.upto)OA.forget("pbMUp");redraw()};
  root.querySelectorAll("[data-pb-mark]").forEach(b=>b.onclick=()=>mk({chapters:[+b.dataset.pbMark]}));
  root.querySelectorAll("[data-pb-unmark]").forEach(b=>b.onclick=()=>mk({chapters:[+b.dataset.pbUnmark],undo:true}));
  OA.q(root,"#pbMUpGo").onclick=()=>{const v=+root.querySelector("#pbMUp").value;s.mup=v||"";if(!(v>=1)){OA.toast("Type the last chapter number","warn");OA.outreach.back(["pbMUp"],()=>{s.mup=""});return}mk({upto:v})}}});

/* ------------------------------------------------------------------ Export */
/* another screen asks for one volume (page/37-arcs.js): {n,title,from,to,cover:{id,name}|null} */
OA.exportVolume=v=>{st("exp").want=v;OA.invalidate("Export");return OA.go("Export")};
OA.view({name:"Export",group:"Publish",order:20,load:async({book,n})=>{const [d,p]=await Promise.all([OA.call("pub.export_info",{book,n}),OA.call("outreach.packs",{book}),OA.outreach.soundLoad()]);if(d&&!d.error)d.packs=p.packs||[];return d},
 render(n,d){const s=st("exp");when(d,n);
  if(!s.sel){s.sel=new Set();s.fmts=new Set(["epub"]);s.style="plain";s.title=true;s.folder=""}
  if(s.want&&!OA.loading()){s.vol=s.want;s.want=null;s.tick=true;s.sel=new Set();for(let c=s.vol.from;c<=s.vol.to;c++)s.sel.add(c)}
  const rows=d.chapters;
  if(d.empty)return`<div class="ov pb">${card("Export",emptyBox(d.empty),12)}</div>`;
  {const have=new Set(rows.map(c=>c.n));for(const c of [...s.sel])if(!have.has(c))s.sel.delete(c)} /* a chapter the slider hides can't stay ticked */
  const list=`<div class="pbscroll"><table class="pbtab"><tr><th></th><th>Ch</th><th>Title</th><th>Words</th><th></th></tr>${rows.map(c=>`<tr><td><input type="checkbox" data-pb-ex="${c.n}" aria-label="Chapter ${c.n}" ${s.sel.has(c.n)?"checked":""}></td><td>${c.n}</td>
   <td>${esc(c.title||"")} ${c.published?chip("published","ok"):""}</td><td class="mute">${nfmt(c.words)}</td><td class="pbact"><button class="pbtn" data-pb-prev="${c.n}">Preview</button> <button class="pbtn" data-pb-cp="${c.n}">Copy</button></td></tr>`).join("")}</table></div>`;
  const quick=`<div class="pbrow"><button class="pbtn" id="pbExUn">Unpublished</button><button class="pbtn" id="pbExLast">Last 10</button><button class="pbtn" id="pbExAll">All</button><button class="pbtn" id="pbExNone">None</button>
   <label class="pblab">From <input type="number" id="pbExFrom" min="1" style="width:70px" value="${s.vol?+s.vol.from:""}"></label><label class="pblab">to <input type="number" id="pbExTo" min="1" style="width:70px" value="${s.vol?+s.vol.to:""}"></label><button class="pbtn" id="pbExRange">Select range</button>
   <span class="mute" id="pbExCount">${s.sel.size} selected</span></div>${s.vol?`<div class="pbrow" id="pbExVol"><span>Volume ${esc(s.vol.n)}${s.vol.title?": "+esc(s.vol.title):""}, chapters ${+s.vol.from} to ${+s.vol.to}. ${s.vol.cover?"Cover: "+esc(s.vol.cover.name)+".":"No cover picked."}</span><button class="pbtn" id="pbExVolX">Not this volume</button></div>`:""}`;
  const F=[["txt","One .txt file"],["epub","EPUB"],["docx","DOCX (Word)"],["pdf","PDF"],["split","One .txt per chapter"]];
  const opts=`<div class="pbrow">${F.map(([k,l])=>`<label class="pbck"><input type="checkbox" data-pb-fmt="${k}" ${s.fmts.has(k)?"checked":""}> ${l}</label>`).join("")}</div>
   <div class="pbrow"><label class="pblab">Italics and bold in text files <select id="pbExStyle"><option value="plain" ${s.style==="plain"?"selected":""}>Plain (markers removed)</option><option value="marked" ${s.style==="marked"?"selected":""}>Keep *italic* and **bold**</option></select></label>
   <label class="pbck"><input type="checkbox" id="pbExTitle" ${s.title?"checked":""}> Chapter title line</label></div>
   <div class="pbrow"><input type="text" id="pbExFolder" class="pbwide" aria-label="Folder to save in" placeholder="${esc(d.folder)}" value="${esc(s.folder)}"><button class="pbtn" id="pbExPick">Choose folder</button></div>
   ${note("Saved to <code>"+esc(s.folder||d.folder)+"</code> when the box is empty. Existing files are never replaced without asking. Exports can't go inside a book's folder. PDF font: "+esc(d.pdf_font||"?")+" (embedded; a character the fonts can't show is listed after saving).")}
   ${OA.releaseExport?OA.releaseExport.html():""}<div class="pbrow"><button class="pbtn pri" id="pbExGo">Save files</button></div><div id="pbExOut" class="pbmsg ${s.outKind||""}">${s.out||""}</div>`;
  const prev=s.prev?`<div class="pbrow"><b>${esc(s.prev.head)}</b><span class="mute">${nfmt(s.prev.words)} words</span><button class="pbtn" id="pbPvCopy">Copy text</button></div><textarea readonly class="pbprev" aria-label="Platform-ready text of ${esc(s.prev.head)}">${esc(s.prev.text)}</textarea>`:note("Preview shows the platform-ready text: title line, blank line between paragraphs, scene breaks as * * *.");
  return`<div class="ov pb">${card("Chapters",quick+list,7)}${card("Platform-ready text",prev,5)}${card("Save as files",opts,12)}${OA.outreach.exportHtml(d)}</div>`},
 after(root,n,d){const s=st("exp");keepTop(root,s);if(OA.releaseExport)OA.releaseExport.after(root);OA.outreach.exportAfter(root,d,()=>[...s.sel].sort((a,b)=>a-b));const upd=()=>{const c=root.querySelector("#pbExCount");if(c)c.textContent=s.sel.size+" selected";OA.outreach.picked();
   if(s.vol&&[...s.sel].some(x=>x<s.vol.from||x>s.vol.to)){s.vol=null;const v=root.querySelector("#pbExVol");if(v)v.remove()}}; /* other chapters: no longer this volume */
  if(s.tick){s.tick=false;root.querySelectorAll("[data-rl-x]").forEach(b=>{const k=b.dataset.rlX;if(k!=="title_page"&&k!=="cover")return;const on=k==="title_page"||!!s.vol.cover;if(b.checked!==on)b.click()})}
  OA.q(root,"#pbExVolX").onclick=()=>{s.vol=null;s.sel=new Set();OA.forget("pbExFrom");OA.forget("pbExTo");redraw()};
  const sync=()=>{s.folder=root.querySelector("#pbExFolder").value;s.style=root.querySelector("#pbExStyle").value;s.title=root.querySelector("#pbExTitle").checked};
  const mark=ids=>{s.sel=new Set(ids);root.querySelectorAll("[data-pb-ex]").forEach(b=>b.checked=s.sel.has(+b.dataset.pbEx));upd()};
  root.querySelectorAll("[data-pb-ex]").forEach(b=>b.onchange=()=>{const c=+b.dataset.pbEx;b.checked?s.sel.add(c):s.sel.delete(c);upd()});
  root.querySelectorAll("[data-pb-fmt]").forEach(b=>b.onchange=()=>{const k=b.dataset.pbFmt;b.checked?s.fmts.add(k):s.fmts.delete(k)});
  OA.q(root,"#pbExUn").onclick=()=>mark(d.chapters.filter(c=>!c.published).map(c=>c.n));
  OA.q(root,"#pbExLast").onclick=()=>mark(d.chapters.slice(-10).map(c=>c.n));
  OA.q(root,"#pbExAll").onclick=()=>mark(d.chapters.map(c=>c.n));
  OA.q(root,"#pbExNone").onclick=()=>mark([]);
  OA.q(root,"#pbExRange").onclick=()=>{const a=+root.querySelector("#pbExFrom").value||1,b=+root.querySelector("#pbExTo").value||a;mark(d.chapters.filter(c=>c.n>=Math.min(a,b)&&c.n<=Math.max(a,b)).map(c=>c.n))};
  const text=async c=>{sync();const r=await call("pub.export_text",{chapter:c,style:s.style,include_title:s.title});if(fail(r))return null;return r};
  root.querySelectorAll("[data-pb-prev]").forEach(b=>b.onclick=async()=>{const c=+b.dataset.pbPrev,r=await text(c);if(!r)return;const row=d.chapters.find(x=>x.n===c);s.prev={head:"Chapter "+c+(row&&row.title?": "+row.title:""),text:r.text,words:r.words};redraw()});
  root.querySelectorAll("[data-pb-cp]").forEach(b=>b.onclick=async()=>{const r=await text(+b.dataset.pbCp);if(!r)return;said(await copy(r.text),"Copied chapter "+r.n+" ("+nfmt(r.words)+" words)","Could not copy; use Preview and select the text")});
  const pc=root.querySelector("#pbPvCopy");if(pc)pc.onclick=async()=>said(await copy(s.prev.text));
  OA.q(root,"#pbExPick").onclick=async()=>{sync();const r=await OA.call("pub.pick_folder",{start:s.folder});if(r.error){OA.toast(r.error,"warn");return}if(r.folder){s.folder=r.folder;root.querySelector("#pbExFolder").value=r.folder}};
  const go=async over=>{sync();const chs=[...s.sel].sort((a,b)=>a-b),fm=[...s.fmts];
   if(!chs.length){OA.toast("Pick at least one chapter","warn");return}if(!fm.length){OA.toast("Pick at least one format","warn");return}
   const btn=root.querySelector("#pbExGo");btn.disabled=true;btn.textContent="Saving...";
   const r=await call("pub.export_write",{chapters:chs,formats:fm,folder:s.folder,style:s.style,include_title:s.title,overwrite:!!over,n:OA.n(),extras:OA.releaseExport?Object.assign(OA.releaseExport.read(),s.vol&&s.vol.cover?{cover_id:s.vol.cover.id}:{}):null});btn.disabled=false;btn.textContent="Save files";if(fail(r))return;
   if(r.needs_confirm){if(await OA.confirm("These files already exist in "+r.folder+":\n"+r.exists.join(", ")+"\nReplace them?",{ok:"Replace",danger:true}))return go(true);s.out="Nothing was saved: the files already exist.";s.outKind="warn";redraw();return}
   const miss=r.pdf&&r.pdf.missing&&r.pdf.missing.length?`<br>The PDF font cannot show ${r.pdf.missing.length} character${r.pdf.missing.length===1?"":"s"}, shown as a replacement mark: ${r.pdf.missing.slice(0,12).map(m=>esc(m.char)+" "+esc(m.code)).join(", ")}.`:"";
   const fb=r.pdf&&r.pdf.fallback_fonts&&r.pdf.fallback_fonts.length?`<br>Other fonts used for some letters: ${r.pdf.fallback_fonts.map(esc).join(", ")}.`:"";
   s.out="Saved "+r.written.length+" file"+(r.written.length===1?"":"s")+" to <code>"+esc(r.folder)+"</code>: "+r.written.map(w=>esc(w.name)).join(", ")+miss+fb;s.outKind=miss?"warn":"ok";redraw()};
  OA.q(root,"#pbExGo").onclick=()=>go(false)}});

/* ------------------------------------------------------------------ Checklist */
OA.view({name:"Checklist",group:"Publish",order:30,load:({book,n})=>OA.call("pub.check_all",{book,n}),
 render(n,d){const s=st("chk");when(d,n);
  if(d.empty)return`<div class="ov pb">${card("Checklist",emptyBox(d.empty),12)}</div>`;
  const rows=d.rows.filter(r=>!s.only||r.fail||r.warn);
  const lim=d.limits;
  const tab=`<div class="pbrow"><label class="pbck"><input type="checkbox" id="pbChOnly" ${s.only?"checked":""}> Only chapters with problems</label><span class="mute">${d.rows.filter(r=>r.fail).length} with fixes, ${d.rows.filter(r=>!r.fail&&r.warn).length} with checks, ${d.rows.filter(r=>r.ready).length} ready</span></div>
   <div class="pbscroll"><table class="pbtab"><tr><th>Ch</th><th>Title</th><th>Words</th><th>App checks</th><th>You</th></tr>${rows.map(r=>`<tr class="pbpick ${s.ch===r.n?"on":""}" data-pb-ch="${r.n}" data-oakey><td>${r.n}</td><td>${esc(r.title||"(none)")}</td><td class="mute">${nfmt(r.words)}</td>
   <td>${r.fail?chip(r.fail+" to fix","bad"):""}${r.warn?" "+chip(r.warn+" to check","warn"):""}${!r.fail&&!r.warn?chip("clean","ok"):""}</td><td class="mute">${r.manual_done}/${r.manual_total}</td></tr>`).join("")}</table></div>
   ${note("Length limits come from "+esc(lim.source)+": ordinary chapters "+nfmt(lim.ordinary[0])+" to "+nfmt(lim.ordinary[1])+" words, chapter 1 up to "+nfmt(lim.first)+", intense chapters up to "+nfmt(lim.intense)+".")}`;
  const bookList=`<p class="mute pbnote">The app can't check these. Tick them yourself.</p>${d.by_you_book.map(m=>`<label class="pbck pbblock"><input type="checkbox" data-pb-bk="${esc(m.id)}" ${m.done?"checked":""}> ${esc(m.label)}</label>`).join("")}
   <p class="pbnote mute">Content warnings for the whole book:</p><div class="pbrow"><input type="text" id="pbBkWarn" class="pbwide" aria-label="Content warnings for the whole book" placeholder="e.g. Violence, Strong language" value="${esc((d.book_warnings||[]).join(", "))}"><button class="pbtn" id="pbBkWarnSave">Save</button></div>`;
  const det=s.detail&&s.detail.n===s.ch?detail(s.detail):emptyBox(s.ch?"Loading...":"Pick a chapter to see its checks.");
  return`<div class="ov pb">${card("Chapters",tab,5)}${card(s.ch?"Chapter "+s.ch:"Chapter checks",det,7)}${card("Before you publish the book",bookList,12)}</div>`},
 after(root,n,d){const s=st("chk");keepTop(root,s);
  OA.q(root,"#pbChOnly").onchange=e=>{s.only=e.target.checked;redraw()};
  /* quiet: the list was read again (an edit, a new chapter), so the open chapter's checks are too */
  const open=async(c,quiet)=>{s.ch=c;s.of=d;const my=s.req=(s.req||0)+1;if(!quiet){s.detail=null;redraw()}const r=await call("pub.check_chapter",{chapter:c});if(s.req!==my)return;
   const was=JSON.stringify(s.detail);s.detail=r.error?{n:c,error:r.error}:r;if(JSON.stringify(s.detail)!==was&&OA.tab()==="Checklist"&&st("chk")===s)redraw()};
  if(s.ch&&!d.empty&&s.of!==d)open(s.ch,!!s.detail);
  root.querySelectorAll("[data-pb-ch]").forEach(tr=>tr.onclick=()=>open(+tr.dataset.pbCh));
  root.querySelectorAll("[data-pb-bk]").forEach(b=>b.onchange=async()=>{const r=await call("pub.check_set",{item:b.dataset.pbBk,done:b.checked});if(fail(r)){b.checked=!b.checked;return}const m=d.by_you_book.find(x=>x.id===b.dataset.pbBk);if(m)m.done=b.checked});
  OA.q(root,"#pbBkWarnSave").onclick=async()=>{const v=root.querySelector("#pbBkWarn").value.split(",").map(x=>x.trim()).filter(Boolean);const r=await call("pub.note_set",{warnings:v});if(fail(r))return;d.book_warnings=v;OA.forget("pbBkWarn");OA.toast("Saved","ok")};
  const dt=s.detail;if(dt&&!dt.error&&dt.n===s.ch){const c=s.ch;
   root.querySelectorAll("[data-pb-me]").forEach(b=>b.onchange=async()=>{const r=await call("pub.check_set",{item:b.dataset.pbMe,done:b.checked,chapter:c});if(fail(r)){b.checked=!b.checked;return}
    const m=dt.manual.find(x=>x.id===b.dataset.pbMe);if(m)m.done=b.checked;const row=d.rows.find(x=>x.n===c);if(row){row.manual_done=dt.manual.filter(x=>x.done).length}});
   const sv=root.querySelector("#pbNoteSave");if(sv)sv.onclick=()=>busy(sv,async()=>{const note=root.querySelector("#pbNote-"+c).value,w=root.querySelector("#pbWarn-"+c).value.split(",").map(x=>x.trim()).filter(Boolean);
    const r=await call("pub.note_set",{chapter:c,author_note:note,warnings:w});if(fail(r))return;OA.forget("pbNote-"+c);OA.forget("pbWarn-"+c);OA.toast("Saved","ok");if(s.ch===c)await open(c,true)});
   root.querySelectorAll("[data-pb-copyx]").forEach(b=>b.onclick=async()=>said(await copy(b.dataset.pbCopyx)))}}});
/* the note and warnings carry the chapter in their id, so unsaved text stays with its own chapter */
function detail(r){if(r.error)return`<div class="pbmsg bad">${esc(r.error)}</div>`;
 const items=r.items.map(i=>{const [k,l]=STAT[i.status]||["",i.status];return`<div class="pbitem"><div>${chip(l,k)} <b>${esc(i.label)}</b></div><div class="mute pbsmall">${esc(i.detail)}</div>
  ${i.examples&&i.examples.length?`<ul class="pbex">${i.examples.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}</div>`}).join("");
 const man=r.manual.map(m=>`<label class="pbck pbblock"><input type="checkbox" data-pb-me="${esc(m.id)}" ${m.done?"checked":""}> ${esc(m.label)}</label>`).join("");
 return`<h4 class="pbh">Checked by the app</h4><p class="mute pbnote">${esc(r.scope.app)}.</p>${items}
  <h4 class="pbh">Author note and content warnings</h4><textarea id="pbNote-${r.n}" class="pbarea" aria-label="Author note for chapter ${r.n}" maxlength="3000" placeholder="Author note for this chapter (optional)">${esc(r.author_note||"")}</textarea>
  <div class="pbrow"><input type="text" id="pbWarn-${r.n}" class="pbwide" aria-label="Content warnings for chapter ${r.n}" placeholder="Content warnings for this chapter, separated by commas" value="${esc((r.warnings||[]).join(", "))}"><button class="pbtn" id="pbNoteSave">Save</button></div>
  <h4 class="pbh">You check these</h4><p class="mute pbnote">${esc(r.scope.you)}.</p>${man}`}

/* ------------------------------------------------------------------ Rules */
OA.view({name:"Rules",group:"Publish",order:40,global:true,load:()=>OA.call("pub.rules"),
 render(n,d){const rep=d.report;
  const grade=g=>`<span class="pbchip ${g==="U"?"warn":g==="O"?"ok":""}" title="${esc(d.grades[g]||"")}">${g==="U"?"unconfirmed":g}</span>`;
  const sec=(t,fs)=>fs.length?`<h4 class="pbh">${t}</h4>${fs.map(f=>`<div class="pbfact">${grade(f.grade)} ${esc(f.text)}<div class="mute pbsmall">${esc(f.where)}${f.verified?"":" - the report's wording has changed or the report is missing: check it"}</div></div>`).join("")}`:"";
  const head=rep.found?`Facts below come from <code>${esc(rep.path)}</code>, dated <b>${esc(rep.date||"unknown")}</b>${rep.age_days!=null?" ("+plural(rep.age_days,"day")+" ago)":""}. ${rep.stale?'<span class="pbchip warn">may be out of date</span> Rules change; read each site\'s current page before you act.':""}`:esc(d.note||"The research report was not found.");
  const intro=`<div class="pbmsg warn"><b>This novel is written with AI.</b> ${esc(d.about_this_novel)}</div>${note(head)}
   ${note("Grades: <b>O</b> read on the site's own page, <b>S</b> secondhand, <b>V</b> from a vendor or competitor, <b>A</b> author report, <b>D</b> the report's arithmetic. A grade marked <i>unconfirmed</i> is something the report could not verify.")}`;
  const cards=d.platforms.map(p=>card(p.name,sec("What the site says about AI",p.ai)+sec("Disclosure that applies",p.disclosure)+sec("Contract and exclusivity",p.contract)+sec("Money",p.money)+sec("Pace",p.pace),6)).join("");
  const dl=card("Disclosure wording",note("A starting line for an author note or description. Edit it so it is exactly true for how you work.")+`<div class="pbquote">${esc(d.disclosure_line)}</div><div class="pbrow"><button class="pbtn" data-pb-copyx="${esc(d.disclosure_line)}">Copy</button></div>`,6);
  const un=card("The report could not confirm",d.unconfirmed.length?d.unconfirmed.map(x=>`<div class="pbfact">${chip("unconfirmed","warn")} ${esc(x)}</div>`).join(""):emptyBox("No list was found in the report."),12);
  return`<div class="ov pb"><div class="span12">${intro}</div>${cards}${dl}${un}</div>`},
 after(root){root.querySelectorAll("[data-pb-copyx]").forEach(b=>b.onclick=async()=>said(await copy(b.dataset.pbCopyx)))}});

/* ------------------------------------------------------------------ Title lab */
const cutText=(t,n)=>{t=t||"";if(t.length<=n)return[t,""];let c=t.slice(0,n),sp=c.lastIndexOf(" ");if(sp>n*0.6)c=c.slice(0,sp);return[c.replace(/\s+$/,""),t.slice(c.length)]};
function listing(title,blurb,len){const [a,b]=cutText(blurb,len);return`<div class="pbtile"><b>${esc(title||"(no title)")}</b><p>${esc(a)}${b?"&hellip;":""}${b?`<span class="pbcutoff"> ${esc(b.slice(0,240))}</span>`:""}</p></div>`}
OA.view({name:"Title lab",group:"Publish",order:50,load:({book})=>OA.call("pub.title_list",{book}),
 render(n,d){const s=st("tl");if(s.title==null){s.title=d.book_title||"";s.blurb="";s.tags="";s.note="";s.len=160;s.base={title:s.title,blurb:"",tags:""}}
  const r=s.res,bs=n=>`${nfmt(n.chars)} characters, ${nfmt(n.words)} words`;
  const form=`<input type="text" id="pbTTitle" class="pbwide" aria-label="Title" placeholder="Title" maxlength="200" value="${esc(s.title)}">
   <input type="text" id="pbTTags" class="pbwide" aria-label="Tags, separated by commas" placeholder="Tags, separated by commas (used to find similar books)" value="${esc(s.tags)}">
   <textarea id="pbTBlurb" class="pbarea" aria-label="Blurb" maxlength="5000" placeholder="Blurb">${esc(s.blurb)}</textarea>
   <div class="mute pbsmall" id="pbTStats"></div>
   <div class="pbrow"><button class="pbtn pri" id="pbTScore">Score it</button><input type="text" id="pbTNote" aria-label="Note for this version" maxlength="400" placeholder="Note for this version (optional)" value="${esc(s.note)}"><button class="pbtn" id="pbTSave">Save version</button></div>`;
  let res=emptyBox("Score a title and blurb against the market data. The score says it looks like what is winning now, not that it will win.");
  if(r&&r.error)res=`<div class="pbmsg bad">${esc(r.error)}</div>`;
  else if(r)res=`<div class="pbmsg warn" id="pbTOld" style="margin-bottom:12px" hidden>These scores are for the earlier text. Press Score it to score what is there now.</div><div class="kpis"><div class="kpi" style="cursor:default"><span>Title</span><b>${r.title_score==null?"-":r.title_score}</b><i>of 100</i></div><div class="kpi" style="cursor:default"><span>Blurb</span><b>${r.blurb_score==null?"-":r.blurb_score}</b><i>${s.blurb?"first 500 characters":"no blurb"}</i></div>
   <div class="kpi" style="cursor:default"><span>Combined</span><b>${r.combined==null?"-":r.combined}</b><i>60% title, 40% blurb</i></div></div>
   ${note("Market data of "+esc(r.data_date||"unknown")+". Scores come from the lab (research/lab), not from the app.")}
   ${r.variants.length?`<h4 class="pbh">Suggested variants</h4>${r.variants.map((v,i)=>`<div class="pbline"><span><b>${esc(v.title)}</b> <span class="mute">${esc(v.how)}</span></span><span>${chip(v.score+" ("+v.change+")")} <button class="pbtn" data-pb-var="${i}">Use</button></span></div>`).join("")}`:note("No variant to suggest.")}
   <div class="pbrow"><button class="pbtn" id="pbTFull">Full report</button></div>`;
  const prev=card("How it looks cut off",`<div class="pbrow"><label class="pblab">Show first <input type="range" id="pbTLen" min="60" max="500" step="10" value="${s.len}"> <b id="pbTLenV">${s.len}</b> characters</label></div>
   <div id="pbTListing">${listing(s.title,s.blurb,s.len)}</div>${note("Sites cut a description at different lengths and the cut for your target site isn't in the research data. Set the length your site shows; the dimmed text is what readers would not see.")}`,6);
  const vs=d.versions.slice().reverse();
  const saved=vs.length?`<div class="pbgrid">${vs.map(v=>`<div class="pbver ${d.chosen===v.id?"on":""}"><div class="pbverh"><b>${esc(v.title)}</b>${d.chosen===v.id?chip("chosen","ok"):""}</div>
   <div class="mute pbsmall">${esc(OA.when(v.at))}${v.scores?` &middot; title ${v.scores.title} / blurb ${v.scores.blurb==null?"-":v.scores.blurb} / combined ${v.scores.combined==null?"-":v.scores.combined}`:" &middot; not scored"}</div>
   ${listing(v.title,v.blurb,s.len)}<div class="mute pbsmall">${bs(v.blurb_stats)}${v.tags&&v.tags.length?" &middot; "+v.tags.map(esc).join(", "):""}</div>${v.note?`<div class="pbsmall">${esc(v.note)}</div>`:""}
   <div class="pbrow"><button class="pbtn" data-pb-vload="${esc(v.id)}">Edit</button><button class="pbtn" data-pb-vpick="${esc(v.id)}">${d.chosen===v.id?"Unchoose":"Choose"}</button><button class="pbtn" data-pb-vdel="${esc(v.id)}">Delete</button></div></div>`).join("")}</div>`:emptyBox(d.empty);
  return`<div class="ov pb">${card("Title and blurb",form,6)}${card("Score",res,6)}${prev}${card("Rules of thumb",note("The lab learns from ranked books only (survivors). A good score is a reason to look closer, not proof. The real test is your own reader numbers in Stats.")+note("Blurb length is counted in characters and words. The lab scores only the first 500 characters of a blurb."),6)}${card("Saved versions side by side",saved,12)}</div>`},
 after(root,n,d){const s=st("tl");
  const rd=()=>{s.title=root.querySelector("#pbTTitle").value;s.tags=root.querySelector("#pbTTags").value;s.blurb=root.querySelector("#pbTBlurb").value;s.note=root.querySelector("#pbTNote").value};
  const stats=()=>{const t=root.querySelector("#pbTBlurb").value,w=(t.match(/\S+/g)||[]).length;const over=t.length>500?` ${t.length-500} characters are past the 500 the lab reads.`:"";
   root.querySelector("#pbTStats").textContent=nfmt(t.length)+" characters, "+nfmt(w)+" words."+over;
   root.querySelector("#pbTListing").innerHTML=listing(root.querySelector("#pbTTitle").value,t,+root.querySelector("#pbTLen").value);old()};
  const old=()=>{const x=root.querySelector("#pbTOld"),f=s.resFor;if(x)x.hidden=!f||["title","blurb","tags"].every(k=>s[k]===f[k])};
  ["#pbTTitle","#pbTBlurb"].forEach(q=>root.querySelector(q).oninput=()=>{rd();stats()});OA.q(root,"#pbTTags").oninput=()=>{rd();old()};OA.q(root,"#pbTNote").oninput=rd;
  const len=root.querySelector("#pbTLen");if(len)pf(len);
  OA.q(root,"#pbTLen").oninput=e=>{s.len=+e.target.value;pf(e.target);root.querySelector("#pbTLenV").textContent=s.len;stats()};stats();
  OA.q(root,"#pbTScore").onclick=async e=>{rd();const b=e.target;b.disabled=true;b.textContent="Scoring...";const f={title:s.title,blurb:s.blurb,tags:s.tags},r=await call("pub.title_score",f);s.resFor=f;b.disabled=false;b.textContent="Score it";
   if(r.error&&!r.markdown){if(/title|longer/.test(r.error)&&!r.title_score){s.res={error:r.error}}else s.res={error:r.error}}else s.res=r;redraw()};
  OA.q(root,"#pbTSave").onclick=e=>busy(e.currentTarget,async()=>{rd();const v={title:s.title,blurb:s.blurb,tags:s.tags};const r=await call("pub.title_save",Object.assign({note:s.note},v));if(fail(r))return;Object.assign(d,r);s.base=v;s.note="";OA.forget("pbTNote");OA.toast("Version saved","ok");redraw()});
  /* text you typed and did not save is only replaced after a yes; a suggested title you did not touch is not yours */
  const own=k=>s[k].trim()!==""&&s[k]!==s.base[k]&&!(k==="title"&&s[k]===s.auto);
  const free=async ks=>{rd();return!ks.some(own)||await OA.confirm("Replace what you typed? It is not saved as a version yet.",{ok:"Replace",danger:true})};
  const full=root.querySelector("#pbTFull");if(full)full.onclick=()=>OA.modal(`<div class="pbmd">${OA.md(s.res.markdown)}</div>`,{title:"Title report",wide:true});
  root.querySelectorAll("[data-pb-var]").forEach(b=>b.onclick=async()=>{const v=s.res.variants[+b.dataset.pbVar];if(!await free(["title"]))return;s.title=s.auto=v.title;s.res=null;drop(root,"pbTTitle");redraw()});
  root.querySelectorAll("[data-pb-vload]").forEach(b=>b.onclick=async()=>{const v=d.versions.find(x=>x.id===b.dataset.pbVload);if(!v||!await free(["title","blurb","tags"]))return;s.title=v.title;s.blurb=v.blurb||"";s.tags=(v.tags||[]).join(", ");s.base={title:s.title,blurb:s.blurb,tags:s.tags};s.res=null;drop(root,"pbTTitle","pbTTags","pbTBlurb");redraw()});
  root.querySelectorAll("[data-pb-vpick]").forEach(b=>b.onclick=async()=>{const id=b.dataset.pbVpick;const r=await call("pub.title_choose",{id:d.chosen===id?"":id});if(fail(r))return;Object.assign(d,r);redraw()});
  root.querySelectorAll("[data-pb-vdel]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Delete this saved version?",{ok:"Delete",danger:true}))return;const r=await call("pub.title_delete",{id:b.dataset.pbVdel});if(fail(r))return;Object.assign(d,r);redraw()})}});

/* ------------------------------------------------------------------ Covers */
OA.view({name:"Covers",group:"Publish",order:60,load:({book})=>OA.call("pub.cover_list",{book}),
 render(n,d){const s=st("cv");if(s.size==null)s.size=90;const cur=d.covers.find(c=>c.id===(s.pick||d.chosen))||d.covers[0];
  const add=`<p class="pbnote mute">Pick an image file (JPEG, PNG or WebP, at least 200 pixels on the short side). The app checks it and saves a clean copy in the book's <code>app/media</code> folder; your original is never changed.</p>
   <div class="pbrow"><input type="file" id="pbCvFile" aria-label="Cover image file" accept="image/jpeg,image/png,image/webp"><button class="pbtn pri" id="pbCvAdd">Add cover</button></div>`;
  const lib=d.covers.length?`<div class="pbgrid">${d.covers.map(c=>`<div class="pbver ${cur&&cur.id===c.id?"on":""}">${c.src?`<img class="pbthumb" src="${c.src}" alt="">`:`<div class="empty">image ${c.unreadable?"could not be read":"missing"}</div>`}
   <div class="pbverh"><b>${esc(c.name)}</b>${d.chosen===c.id?chip("chosen","ok"):""}</div><div class="mute pbsmall">${c.w} x ${c.h} px, ${nfmt(Math.round(c.bytes/1024))} KB${c.orig_w&&(c.orig_w!==c.w)?" (resized from "+c.orig_w+" x "+c.orig_h+")":""}</div>
   <div class="pbrow"><button class="pbtn" data-pb-cvsee="${esc(c.id)}">Preview</button><button class="pbtn" data-pb-cvpick="${esc(c.id)}">${d.chosen===c.id?"Chosen":"Choose"}</button><button class="pbtn" data-pb-cvrm="${esc(c.id)}">Remove</button></div></div>`).join("")}</div>`:emptyBox(d.empty);
  const W=+s.size,ratio=cur&&Math.abs(cur.w/cur.h-2/3)>0.04?note("This image is not 2:3 ("+cur.w+" x "+cur.h+"). The preview crops it to a 2:3 frame; sites use different shapes, so check yours."):"";
  const tile=(t,own)=>`<div class="pbcv" style="width:${W}px"><div class="pbcvbox ${own&&cur&&cur.src?"hasimg":""}" style="width:${W}px;height:${Math.round(W*1.5)}px">${own?(cur&&cur.src?`<img src="${cur.src}" alt="">`:'<span>your cover</span>'):`<span>${esc(t)}</span>`}</div><div class="pbcvt">${esc(own?(d.book_title||"Your title"):t)}</div></div>`;
  const riv=(d.rivals&&d.rivals.length?d.rivals:["Rival title one","Rival title two","Rival title three"]);
  const strip=bg=>`<div class="pbstrip ${bg}">${tile("",true)}${riv.slice(0,6).map(t=>tile(t,false)).join("")}</div>`;
  const prev=cur?`<div class="pbrow"><span class="mute">Thumbnail width</span><div class="seg2">${[60,90,120,160].map(x=>`<button data-pb-sz="${x}" class="${W===x?"on":""}">${x}</button>`).join("")}</div></div>
   <h4 class="pbh">On a light page</h4>${strip("light")}<h4 class="pbh">On a dark page</h4>${strip("dark")}${ratio}${note("Grey tiles are placeholders carrying other titles' names only. Their covers are never downloaded.")}`:emptyBox("Add a cover to preview it at thumbnail size.");
  const rv=`<textarea id="pbRiv" class="pbarea" aria-label="Rival titles, one per line" placeholder="One rival title per line (up to 12)">${esc((d.rivals||[]).join("\n"))}</textarea><div class="pbrow"><button class="pbtn" id="pbRivSave">Save titles</button><button class="pbtn" id="pbRivFill">Fill from the market data</button></div>`;
  return`<div class="ov pb">${card("Add a cover",add,12)}${card("Your covers",lib,12)}${card("Thumbnail preview",prev,8)}${card("Rival titles",rv,4)}</div>`},
 after(root,n,d){const s=st("cv");
  OA.q(root,"#pbCvAdd").onclick=e=>busy(e.currentTarget,async()=>{const f=root.querySelector("#pbCvFile").files[0];if(!f){OA.toast("Choose an image file first","warn");return}
   const x=await readFile(f);if(!x){OA.toast("The file could not be read","error");return}const r=await call("pub.cover_add",x);if(fail(r))return;Object.assign(d,r);s.pick=r.added.id;OA.toast("Cover added","ok");redraw()});
  root.querySelectorAll("[data-pb-cvsee]").forEach(b=>b.onclick=()=>{s.pick=b.dataset.pbCvsee;redraw()});
  root.querySelectorAll("[data-pb-cvpick]").forEach(b=>b.onclick=async()=>{const r=await call("pub.cover_choose",{id:b.dataset.pbCvpick});if(fail(r))return;Object.assign(d,r);redraw()});
  root.querySelectorAll("[data-pb-cvrm]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Remove this cover and its saved copy? Your original file is not touched.",{ok:"Remove",danger:true}))return;const r=await call("pub.cover_remove",{id:b.dataset.pbCvrm});if(fail(r))return;Object.assign(d,r);s.pick=null;redraw()});
  root.querySelectorAll("[data-pb-sz]").forEach(b=>b.onclick=()=>{s.size=+b.dataset.pbSz;redraw()});
  OA.q(root,"#pbRivSave").onclick=async()=>{const t=root.querySelector("#pbRiv").value.split("\n").map(x=>x.trim()).filter(Boolean);const r=await call("pub.rivals_set",{titles:t});if(fail(r))return;drop(root,"pbRiv");Object.assign(d,r);redraw()};
  OA.q(root,"#pbRivFill").onclick=async()=>{const el=root.querySelector("#pbRiv");if(el.value.trim()&&el.value!==el.defaultValue&&!await OA.confirm("Replace the titles you typed? They are not saved yet.",{ok:"Replace",danger:true}))return;const r=await call("pub.rivals_suggest");if(fail(r))return;if(!r.titles.length){OA.toast(r.empty||"Nothing to add","warn");return}
   const x=await call("pub.rivals_set",{titles:r.titles});if(fail(x))return;drop(root,"pbRiv");Object.assign(d,x);redraw()}}});

/* ------------------------------------------------------------------ Deals */
OA.view({name:"Deals",group:"Publish",order:70,load:({book})=>OA.call("pub.deals",{book}),
 render(n,d){const s=st("dl");if(!s.f)s.f={kind:"contract",status:"idea"};const f=s.f;
  const dl=x=>x.days_left==null?"":x.days_left<0?chip("deadline passed","bad"):x.days_left<=14?chip(plural(x.days_left,"day")+" left","warn"):chip(plural(x.days_left,"day")+" left");
  const list=d.items.length?d.items.map(x=>`<div class="pbver pbwide2"><div class="pbverh"><b>${esc(x.name)}</b><span>${chip(x.kind)} ${chip(x.status,x.status==="won"||x.status==="signed"?"ok":x.status==="rejected"||x.status==="declined"?"bad":"")} ${dl(x)}</span></div>
   <div class="mute pbsmall">${esc(x.platform||"")}${x.start?" &middot; from "+esc(x.start):""}${x.deadline?" &middot; deadline "+esc(x.deadline):""}</div>
   ${x.terms?`<div class="pbsmall"><b>Terms:</b> ${esc(x.terms)}</div>`:""}${x.notes?`<div class="pbsmall"><b>Notes:</b> ${esc(x.notes)}</div>`:""}${x.url?`<div class="pbsmall mute">${esc(x.url)}</div>`:""}
   <div class="pbrow"><select data-pb-dst="${esc(x.id)}" aria-label="Status of ${esc(x.name)}">${d.statuses.map(t=>`<option ${t===x.status?"selected":""}>${t}</option>`).join("")}</select><button class="pbtn" data-pb-ded="${esc(x.id)}">Edit</button><button class="pbtn" data-pb-ddel="${esc(x.id)}">Delete</button></div></div>`).join(""):emptyBox(d.empty);
  const form=`<div class="pbrow"><select id="pbDKind" aria-label="Kind"><option value="contract" ${f.kind==="contract"?"selected":""}>Contract</option><option value="contest" ${f.kind==="contest"?"selected":""}>Contest</option><option value="other" ${f.kind==="other"?"selected":""}>Other</option></select>
   <input type="text" id="pbDPlat" aria-label="Site" placeholder="Site" value="${esc(f.platform||"")}"><select id="pbDStatus" aria-label="Status">${d.statuses.map(t=>`<option ${t===f.status?"selected":""}>${t}</option>`).join("")}</select></div>
   <input type="text" id="pbDName" class="pbwide" aria-label="Name" placeholder="Name" maxlength="160" value="${esc(f.name||"")}">
   <div class="pbrow"><label class="pblab">Start <input type="date" id="pbDStart" value="${esc(f.start||"")}"></label><label class="pblab">Deadline <input type="date" id="pbDEnd" value="${esc(f.deadline||"")}"></label></div>
   <textarea id="pbDTerms" class="pbarea" aria-label="Terms" placeholder="Terms (exclusivity, word counts, rights, payment)">${esc(f.terms||"")}</textarea>
   <textarea id="pbDNotes" class="pbarea" aria-label="Notes" placeholder="Notes">${esc(f.notes||"")}</textarea><input type="text" id="pbDUrl" class="pbwide" aria-label="Link or reference" placeholder="Link or reference (not opened by the app)" value="${esc(f.url||"")}">
   <div class="pbrow"><button class="pbtn pri" id="pbDSave">${f.id?"Save changes":"Add"}</button>${f.id?'<button class="pbtn" id="pbDNew">New entry</button>':""}</div>`;
  const sug=d.suggestions.length?d.suggestions.map((x,i)=>`<div class="pbver pbwide2"><div class="pbverh"><b>${esc(x.name)}</b><span>${chip(x.kind)} ${x.grade==="U"?chip("unconfirmed","warn"):""}</span></div>
   <div class="mute pbsmall">${esc(x.platform)}${x.start?" &middot; from "+esc(x.start):""}${x.deadline?" &middot; deadline "+esc(x.deadline):""} &middot; ${esc(x.source)}</div><div class="pbsmall">${esc(x.terms)}</div><div class="pbsmall mute">${esc(x.notes)}</div>
   <div class="pbrow"><button class="pbtn" data-pb-dsug="${i}">Add to my list</button></div></div>`).join(""):emptyBox("All the known contests from the report are already on your list.");
  return`<div class="ov pb">${card("Your contracts and contests",list,7)}${card(f.id?"Edit entry":"Add an entry",form,5)}${card("Known from the research report",note("Dates and terms come from the report's own reading of the site (graded where it could not confirm). Check the site's current rules before entering anything.")+sug,12)}</div>`},
 after(root,n,d){const s=st("dl"),f=s.f;
  const KEYS=["kind","platform","status","name","start","deadline","terms","notes","url"],read=()=>({kind:root.querySelector("#pbDKind").value,platform:root.querySelector("#pbDPlat").value,status:root.querySelector("#pbDStatus").value,name:root.querySelector("#pbDName").value,start:root.querySelector("#pbDStart").value,
   deadline:root.querySelector("#pbDEnd").value,terms:root.querySelector("#pbDTerms").value,notes:root.querySelector("#pbDNotes").value,url:root.querySelector("#pbDUrl").value});
  /* typed text survives a redraw (the core keeps it); the two menus are kept here */
  ["#pbDKind","#pbDStatus"].forEach(q=>OA.q(root,q).onchange=()=>{const v=read();f.kind=v.kind;f.status=v.status});
  const free=async()=>{const v=read();return!KEYS.slice(3).concat("platform").some(k=>v[k].trim()&&v[k]!==((s.was||{})[k]||""))||await OA.confirm("Replace what you typed in the form? It is not saved yet.",{ok:"Replace",danger:true})};
  const put=x=>{s.f=Object.assign({kind:"contract",status:"idea"},x);s.was=Object.assign({},x);drop(root,...["Kind","Plat","Status","Name","Start","End","Terms","Notes","Url"].map(k=>"pbD"+k));redraw()};
  const save=async item=>{const r=await call("pub.deal_save",{kind:item.kind,item});if(fail(r))return false;Object.assign(d,r);return true};
  OA.q(root,"#pbDSave").onclick=e=>busy(e.currentTarget,async()=>{Object.assign(f,read());if(await save(f)){OA.toast("Saved","ok");put({kind:f.kind})}});
  const nw=root.querySelector("#pbDNew");if(nw)nw.onclick=async()=>{if(await free())put({})};
  root.querySelectorAll("[data-pb-ded]").forEach(b=>b.onclick=async()=>{if(await free())put(d.items.find(x=>x.id===b.dataset.pbDed))});
  root.querySelectorAll("[data-pb-ddel]").forEach(b=>b.onclick=async()=>{if(!await OA.confirm("Delete this entry?",{ok:"Delete",danger:true}))return;const r=await call("pub.deal_delete",{id:b.dataset.pbDdel});if(fail(r))return;Object.assign(d,r);redraw()});
  root.querySelectorAll("[data-pb-dst]").forEach(b=>b.onchange=async()=>{const x=d.items.find(i=>i.id===b.dataset.pbDst);if(x&&await save(Object.assign({},x,{status:b.value})))redraw()});
  root.querySelectorAll("[data-pb-dsug]").forEach(b=>b.onclick=()=>busy(b,async()=>{const x=d.suggestions[+b.dataset.pbDsug];if(await save({kind:x.kind,platform:x.platform,name:x.name,status:"planned",start:x.start,deadline:x.deadline,terms:x.terms,notes:x.notes,url:"",key:x.key})){OA.toast("Added","ok");redraw()}}))}});
})();
