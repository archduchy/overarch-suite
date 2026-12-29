/* Research group extras (package G): Watchlist, Gaps, Weekly brief, Other sites. Actions: features/market.py.
   All four read saved files only; nothing here starts a collection. Web text (titles, tags) always goes through esc(). */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk,C=OA.chart;
const num=x=>x==null?"-":fk(x);
/* "1 chapter", "2 chapters"; shown = how the number is written */
const pl=(v,w,shown)=>`${shown==null?esc(v):shown} ${w}${+v===1?"":"s"}`;
const card=(title,body,span,head)=>`<section class="card span${span||6} m12 oamk"><div class="chead"><h3>${esc(title)}</h3>${head?`<div class="oamkbar">${head}</div>`:""}</div>${body}</section>`;
const empty=t=>`<div class="empty">${esc(t)}</div>`;
const PLAT={webnovel:"WebNovel",royalroad:"Royal Road"};
const S={sort:"score",dir:-1,kind:"all",thin:true};

/* ======================================================= Watchlist */
async function loadWatch({book}){return OA.call("market.watch",{book:OA.cur()||""})}
function pace(p){
 const bits=[];
 if(p.views_per_day!=null)bits.push(`${pl(p.views_per_day,"view",`<b>${fk(p.views_per_day)}</b>`)} a day`);
 if(p.followers_per_day!=null)bits.push(`${pl(p.followers_per_day,"follower",`<b>${esc(p.followers_per_day)}</b>`)} a day`);
 if(p.chapters_per_week!=null)bits.push(`${pl(p.chapters_per_week,"chapter",`<b>${esc(p.chapters_per_week)}</b>`)} a week`);
 return bits.length?bits.join(" &middot; "):'<span class="mute">Needs two readings on different days</span>'}
function spark(ys){ys=(ys||[]).filter(v=>v!=null);return ys.length>=2?C.line([{name:"views",ys}],{height:54,area:true,legend:false,fmt:fk}):""}
function ownCard(own){
 if(!own||own.empty)return card("Your novel",empty(own&&own.empty||"No numbers for your novel yet."),12);
 const rows=Object.entries(own.platforms||{}).map(([k,p])=>`<div class="oamkrow"><span><b>${esc(PLAT[k]||k)}</b> <span class="mute">${esc(own.title||"")}</span></span><span>${pace(p)}</span><span class="mute">${p.views!=null?pl(p.views,"view",fk(p.views)):""}${p.chapters!=null?" &middot; "+pl(p.chapters,"chapter"):""}${p.followers!=null?" &middot; "+pl(p.followers,"follower",fk(p.followers)):""}</span></div>`).join("");
 return card("Your novel, measured the same way",rows||empty("No readings yet."),12)}
function watchRender(n,d){
 const items=d.items||[];
 const add=`<div class="oamkadd"><input type="text" id="oamkUrl" class="oafield" aria-label="Link to the novel" placeholder="Paste a webnovel.com/book/... or royalroad.com/fiction/... link" maxlength="300"><input type="text" id="oamkTitle" class="oafield" aria-label="Name (optional)" placeholder="Name (optional)" maxlength="120"><button class="pbtn pri" id="oamkAdd">Follow</button><button class="pbtn" id="oamkPick">Pick from books the scraper knows</button></div>`
  +(d.problems&&d.problems.length?`<p class="mute">${d.problems.length} entr${d.problems.length>1?"ies":"y"} in the watchlist file could not be read: ${esc(d.problems.map(p=>p.reason).join("; "))}</p>`:"");
 let list;
 if(!items.length)list=empty(d.empty||"Your watchlist is empty.");
 else list=`<div class="oamkgrid">${items.map((it,i)=>`<div class="oamkitem"><div class="oamkhead"><div><b>${esc(it.title)}</b><div class="mute">${esc(PLAT[it.platform]||it.platform)} &middot; id ${esc(it.book_id)}</div></div><button class="pbtn" data-oamk-rm="${i}">Unfollow</button></div>
  <div class="oamkrow"><span>Growth</span><span>${pace(it)}</span></div>
  <div class="oamkrow"><span>Totals</span><span>${it.views!=null?pl(it.views,"view",fk(it.views)):"-"}${it.chapters!=null?" &middot; "+pl(it.chapters,"chapter"):""}${it.followers!=null?" &middot; "+pl(it.followers,"follower",fk(it.followers)):""}${it.rating!=null?" &middot; "+esc(it.rating)+" rating":""}</span></div>
  <div class="oamkrow"><span>Last update</span><span>${it.since_update!=null?(it.since_update===0?"today":pl(it.since_update,"day")+" ago"):"-"}</span></div>
  <div class="oamkrow"><span>Boards</span><span>${it.on_boards?`on ${esc(it.on_boards)} board${it.on_boards>1?"s":""} now`:"not on a board now"}${it.best_rank?` &middot; best #${esc(it.best_rank)}${it.best_board?" on "+esc(it.best_board):""}`:""}</span></div>
  <div class="oamkrow"><span>Readings</span><span class="mute">${esc(it.readings)}${it.first?" from "+esc(it.first)+" to "+esc(it.last):""}</span></div>${spark(it.history)}</div>`).join("")}</div>`;
 return`<div class="ov oamkv">${card("Follow a rival novel",add+`<p class="note">${esc(d.note||"")} Public pages only: book totals, never chapters.</p>`,12)}${ownCard(d.own)}${card("Watchlist ("+items.length+")",list,12)}</div>`}
async function pickKnown(){
 const m=OA.modal(`<div class="oamkadd"><input type="text" id="oamkQ" class="oafield" aria-label="Search by title" placeholder="Search by title" maxlength="80"></div><div id="oamkKnown" class="oamkknown"><div class="empty">Loading...</div></div>`,{title:"Books the scraper knows",wide:true,quick:true});
 const box=m.el.querySelector("#oamkKnown"),q=m.el.querySelector("#oamkQ");let seq=0,t=null;
 async function run(){const my=++seq,r=await OA.call("market.watch_known",{query:q.value,limit:30});if(my!==seq||!box.isConnected)return;
  if(r.error){box.innerHTML=empty(r.error);return}
  if(!r.books.length){box.innerHTML=empty(r.empty||"No books match.");return}
  box.innerHTML=r.books.map((b,i)=>`<div class="oamkrow"><span><b>${esc(b.title)}</b> <span class="mute">${esc(PLAT[b.platform]||b.platform)}${b.views!=null?" &middot; "+pl(b.views,"view",fk(b.views)):""}${b.chapters!=null?" &middot; "+pl(b.chapters,"chapter"):""}</span></span><button class="pbtn" data-i="${i}" ${b.watching?"disabled":""}>${b.watching?"Following":"Follow"}</button></div>`).join("")+(r.total>r.books.length?`<p class="mute">Showing ${r.books.length} of ${esc(r.total)}. Search to narrow it down.</p>`:"");
  box.querySelectorAll("button[data-i]").forEach(bt=>bt.onclick=async()=>{if(bt.disabled)return;bt.disabled=true;const b=r.books[+bt.dataset.i];const url=b.platform==="royalroad"?"https://www.royalroad.com/fiction/"+b.book_id:"https://www.webnovel.com/book/"+b.book_id;
   const x=await OA.call("market.watch_add",{url,title:b.title});if(x.error){OA.toast(x.error,"error");bt.disabled=false;return}OA.toast(x.message,"ok");bt.textContent="Following";OA.invalidate("Watchlist")})}
 q.oninput=()=>{clearTimeout(t);t=setTimeout(run,200)};run()}
function watchAfter(root,n,d){
 const add=root.querySelector("#oamkAdd");
 if(add)add.onclick=async()=>{const u=root.querySelector("#oamkUrl"),t=root.querySelector("#oamkTitle");if(!u.value.trim()){OA.toast("Paste a link first","warn");return}
  add.disabled=true;const r=await OA.call("market.watch_add",{url:u.value.trim(),title:t.value});add.disabled=false;
  if(r.error){OA.toast(r.error.replace(/^ValueError: /,""),"error");return}OA.toast(r.message,r.added?"ok":"warn");OA.invalidate("Watchlist")};
 const pk=root.querySelector("#oamkPick");if(pk)pk.onclick=pickKnown;
 root.querySelectorAll("[data-oamk-rm]").forEach(b=>b.onclick=async()=>{const it=d.items[+b.dataset.oamkRm];
  if(!await OA.confirm(`Stop following ${it.title}? Its saved readings stay in the scraper's files.`,{ok:"Unfollow"}))return;
  const r=await OA.call("market.watch_remove",{platform:it.platform,book_id:it.book_id});if(r.error){OA.toast(r.error,"error");return}OA.invalidate("Watchlist")})}
OA.view({name:"Watchlist",group:"Research",global:true,order:20,load:loadWatch,render:watchRender,after:watchAfter});

/* ======================================================= Gaps */
const COLS=[["name","Niche"],["kind","Kind"],["books","Books"],["season","Rising"],["rpb","Readers per book"],["median_vpd","Views a day"],["heat","Heat"],["score","Score"]];
async function loadGaps(){return OA.call("market.gaps",{kind:"all",min_books:3,limit:300})}
function gapsRender(n,d){
 if(d.empty&&!(d.rows||[]).length)return`<div class="ov">${card("Gap finder",empty(d.empty),12)}</div>`;
 let rows=(d.rows||[]).filter(r=>(S.kind==="all"||r.kind===S.kind)&&(S.thin||!r.thin));
 const k=S.sort,dir=S.dir;rows=rows.slice().sort((a,b)=>{const x=a[k],y=b[k];if(typeof x==="string"||typeof y==="string")return dir*String(x).localeCompare(String(y));return dir*((x==null?-1e18:x)-(y==null?-1e18:y))});
 const head=`<div class="seg2" id="oamkKind">${["all","tag","pair","genre"].map(x=>`<button data-k="${x}" class="${S.kind===x?"on":""}">${x==="all"?"All":x==="tag"?"Tags":x==="pair"?"Pairs":"Genres"}</button>`).join("")}</div><label class="oamklab"><input type="checkbox" id="oamkThin" ${S.thin?"checked":""}> Show thin niches</label>`;
 const th=COLS.map(([c,t])=>`<th data-oamk-s="${c}" class="oamksort${S.sort===c?" on":""}">${esc(t)}${S.sort===c?(S.dir<0?" "+lu("down"):" "+lu("chevup")):""}</th>`).join("")+"<th>Top books</th>";
 const tr=rows.map(r=>`<tr title="${esc(r.why||"")}"><td><b>${esc(r.name)}</b>${r.thin?' <span class="pill">thin</span>':""}</td><td>${esc(r.kind)}</td><td>${esc(r.books)}</td><td>${esc(r.season)}</td><td>${esc(r.rpb)}x</td><td>${num(r.median_vpd)}</td><td>${r.heat>0?"+":""}${esc(r.heat)}</td><td><b>${esc(r.score)}</b></td><td class="mute">${esc(r.examples.slice(0,2).join("; "))}</td></tr>`).join("");
 const sample=`Based on <b>${esc(d.sample)}</b> ranked novels with tags and view counts, market data of ${esc(d.date||"?")}${d.filter?" &middot; "+esc(d.filter):""}.`;
 return`<div class="ov oamkv">${card("What is under-served",`<p class="note">${sample}</p><p class="note">${esc(d.explain||"")}</p><p class="note">${esc(d.limits||"")}</p>`,12,head)}
 ${card("Niches ("+rows.length+")",rows.length?`<div class="sheet"><table><tr>${th}</tr>${tr}</table></div>`:empty("No niche matches this filter."),12)}</div>`}
function gapsAfter(root){
 root.querySelectorAll("[data-oamk-s]").forEach(h=>h.onclick=()=>{const c=h.dataset.oamkS;if(S.sort===c)S.dir=-S.dir;else{S.sort=c;S.dir=(c==="name"||c==="kind")?1:-1}render()});
 root.querySelectorAll("#oamkKind button").forEach(b=>b.onclick=()=>{S.kind=b.dataset.k;render()});
 const t=root.querySelector("#oamkThin");if(t)t.onchange=()=>{S.thin=t.checked;render()}}
OA.view({name:"Gaps",group:"Research",global:true,order:30,load:loadGaps,render:gapsRender,after:gapsAfter});

/* ======================================================= Weekly brief */
function mdTables(src){const L=String(src||"").replace(/\r/g,"").split("\n"),out=[];let buf=[],i=0;
 const flush=()=>{if(buf.length){out.push(OA.md(buf.join("\n")));buf=[]}};
 while(i<L.length){if(/^\s*\|/.test(L[i])){flush();const t=[];while(i<L.length&&/^\s*\|/.test(L[i]))t.push(L[i++]);
   const cells=l=>l.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(c=>esc(c.trim().replace(/\*\*/g,"")));
   const rows=t.filter(l=>!/^\s*\|?[\s:|-]+\|?\s*$/.test(l)||!/-/.test(l)).map(cells);
   out.push(`<div class="sheet"><table><tr>${rows[0].map(c=>"<th>"+c+"</th>").join("")}</tr>${rows.slice(1).map(r=>"<tr>"+r.map(c=>"<td>"+c+"</td>").join("")+"</tr>").join("")}</table></div>`)}
  else buf.push(L[i++])}
 flush();return out.join("")}
function briefRender(n,d){
 if(d.empty)return`<div class="ov">${card("Weekly brief",empty(d.empty),12)}</div>`;
 const age=d.age_days==null?"":d.age_days===0?"today":pl(d.age_days,"day")+" ago";
 return`<div class="ov oamkv">${card("What to write next",`<p class="note">${esc(d.name)} &middot; saved ${esc(d.date)}${age?" ("+age+")":""}. The market lab writes a new one every Sunday; this page only shows the saved file.</p><div class="oamkmd md">${mdTables(d.text)}</div>`,12)}</div>`}
OA.view({name:"Weekly brief",group:"Research",global:true,order:40,load:()=>OA.call("market.brief"),render:briefRender});

/* ======================================================= Other sites */
function sitesRender(n,d){
 const cards=(d.sites||[]).map(s=>{
  if(s.empty)return card(s.label,empty(s.empty),6);
  const top=s.top.length?`<div class="sheet"><table><tr><th>#</th><th>Title</th><th>Followers</th><th>Views</th><th>Chapters</th></tr>${s.top.map(t=>`<tr><td>${esc(t.rank??"-")}</td><td>${esc(t.title)}</td><td>${num(t.followers)}</td><td>${num(t.views)}</td><td>${num(t.chapters)}</td></tr>`).join("")}</table></div>`:"";
  const tags=s.tags.length?`<div class="oamktags">${s.tags.map(([t,c])=>`<span class="pill">${esc(t)} <b>${c}</b></span>`).join("")}</div>`:"";
  return card(s.label,`<p class="note">Numbers of <b>${esc(s.date)}</b>${s.age_days>1?` (${esc(s.age_days)} days old)`:""} &middot; ${pl(s.rows,"row")}${s.list?` &middot; list: ${esc(s.list)}`:""}</p>${top}<h4 class="oamkh">Most common tags</h4>${tags}`,12)}).join("");
 return`<div class="ov oamkv">${d.none?card("Other sites",empty("No saved numbers yet. The daily platform run saves them for Royal Road, NovelUpdates and Tapas."),12):""}${cards}</div>`}
OA.view({name:"Other sites",group:"Research",global:true,order:50,load:()=>OA.call("market.sites"),render:sitesRender});
})();
