/* Stats group (package A): Readers, What works, Feedback, Goals, Writing. Actions: features/stats.py.
   Never invents numbers: every chart says where its data comes from, and small samples are shown with their size,
   unranked. Web text (comments, reviews, titles) always goes through esc(). */
(function(){
"use strict";
const esc=OA.esc,fk=OA.fk,C=OA.chart;
const pct=x=>x==null?"-":(x*100).toFixed(Math.abs(x)<0.1?1:0)+"%";
const num=x=>x==null?"-":fk(x);
const S={cat:"all",theoryOnly:false};
const card=(title,body,span,head)=>`<section class="card span${span||6} m12 oast"><div class="chead"><h3>${esc(title)}</h3>${head?`<div class="oastbar">${head}</div>`:""}</div>${body}</section>`;
const kpi=(label,value,sub)=>`<div class="kpi oastk"><span>${esc(label)}</span><b>${value}</b>${sub?`<i>${sub}</i>`:""}</div>`;
const src=t=>`<p class="oastsrc mute">${t}</p>`;
const empty=t=>`<div class="empty">${t}</div>`;
const ALL=["Readers","What works","Feedback","Goals","Writing"];
/* one click, one save: the button sleeps until the answer is back */
const once=(b,f)=>b.onclick=async e=>{if(b.disabled)return;b.disabled=true;try{return await f(e)}finally{b.disabled=false}};
const refresh=()=>ALL.forEach(v=>OA.invalidate(v));
/* views whose data depends on the slider reload when it moves (load runs once per view+book otherwise) */
function follow(view,d,n){if(d&&d.req!==n&&!OA.loading())OA.invalidate(view)}
const loadN=(action,view)=>async({book,n})=>{const r=await OA.call(action,{book,n});if(r&&!r.error)r.req=n;return r};

/* ======================================================= Readers */
function trackCard(d){
 const lr=d.last_run||{},t=d.track||{},lk=d.lock||{};
 const when=x=>x?`${esc(x.date)} <span class="mute">${esc(x.state||x.status||"")}${x.note?" &middot; "+esc(x.note):""}</span>`:'<span class="mute">never</span>';
 let st="";
 if(t.running)st=`<p class="oastlive">Running for ${t.seconds}s. Chrome may open in the background.</p>`;
 else if(t.job)st=`<p class="mute">Last update from here ended ${t.exit===0?"fine":`<span title="Exit code ${esc(String(t.exit))}">${t.exit===2?"only partly done":"with an error"}</span>`}.</p>`;
 const con=t.console&&t.console.length?`<pre class="oastcon">${esc(t.console.slice(-12).join("\n"))}</pre>`:"";
 const body=`<div class="oastgrid2"><div><div class="oastrow"><span>webnovel (own novels)</span><span>${when(lr.webnovel_track)}</span></div>
  <div class="oastrow"><span>Royal Road (own novels)</span><span>${when(lr.royalroad_track)}</span></div>
  <div class="oastrow"><span>Daily market run</span><span>${when(lr.webnovel)}</span></div></div>
  <div><p class="mute" style="margin:0">Update my stats reads your novels' public pages (and your watchlist) with the scraper's <code>track</code> command. It opens your Chrome. Book totals only: per-chapter numbers sit behind your author login, so import those below.</p>
  ${lk.fresh?`<p class="oastwarn">Another collector is running (lock ${lk.minutes} min old). Wait for it to finish.</p>`:""}${d.dry?'<p class="mute">Test mode: the button will not start anything.</p>':""}</div></div>${st}${con}`;
 const btns=t.running?`<button class="pbtn" id="oastStop">Stop</button>`:`<button class="pbtn pri" id="oastTrack"${lk.fresh?" disabled":""}>Update my stats</button>`;
 return card("Update my stats",body,12,btns)}

function readersRender(n,d){
 const tb=d.table||{rows:[]},rows=(tb.rows||[]).filter(r=>r.ch<=n),vr=rows.filter(r=>r.views!=null);
 const tot=k=>{const v=rows.map(r=>r[k]).filter(x=>x!=null);return v.length?v.reduce((a,b)=>a+b,0):null};
 const first=vr[0],last=vr[vr.length-1];
 const k=`<div class="kpis oastkpis">${kpi("Chapters with views",String(vr.length),tb.rows.length>rows.length?`${tb.rows.length-rows.length} past the slider`:"")}
  ${kpi("Views, all chapters",num(tot("views")))}${kpi("Comments",num(tot("comments")))}
  ${kpi(first&&last&&first!==last?`Ch ${first.ch} to ${last.ch} kept`:"Kept, first to latest",first&&last&&first!==last&&first.views?pct(last.views/first.views):"-")}
  ${kpi("Usual drop per chapter",tb.median_drop==null?"-":pct(tb.median_drop),tb.median_drop==null?"needs 3+ chapters":"median from ch 3")}</div>`;
 const imp=`<button class="pbtn" id="oastPaste">Paste numbers</button><button class="pbtn" id="oastFile">Import file</button>`;
 let per;
 if(!vr.length)per=empty(`No per-chapter reader numbers yet. Copy the chapter table from your author dashboard (or export it as CSV or .xlsx) and use <b>Paste numbers</b> or <b>Import file</b>. You see a preview before anything is saved into <code>${esc(tb.path||"metrics/chapters.csv")}</code>.`);
 else{
  const views=C.line([{name:"Views",ys:vr.map(r=>r.views)}],{xs:vr.map(r=>"Ch "+r.ch),height:170});
  const ret=C.bars(vr.filter(r=>r.retention!=null).map(r=>({label:"Ch "+r.ch,value:Math.round(r.retention*1000)/10,ch:r.ch,color:r.drop?"var(--badfg)":undefined,
    tip:`<b>Ch ${r.ch}</b><span class="sep">|</span>kept <b>${pct(r.retention)}</b> of ch ${r.ch-1}${r.drop?'<span class="sep">|</span>steeper than usual':""}`})),{vertical:true,height:140,fmt:x=>x+"%",empty:"Retention needs two chapters in a row with views."});
  const drops=vr.filter(r=>r.drop);
  per=`<div class="oastgrid2"><div><h4 class="oasth">Views per chapter</h4>${views}</div><div><h4 class="oasth">Kept from the chapter before</h4>${ret}</div></div>
   ${drops.length?`<p class="oastwarn">Steeper drop than usual after ${drops.map(r=>`<a class="clk oastlink" data-ch="${r.ch-1}">ch ${r.ch-1}</a>`).join(", ")}: read the ending of each.</p>`:vr.length>=4?'<p class="mute">No chapter lost clearly more readers than usual.</p>':""}
   ${src(`From <code>${esc(tb.path)}</code>. Views keep growing after release: log every chapter at the same age (about 7 days) so they compare. Red bars lose more than the usual drop + 5 points.`)}
   <div class="sheet oastsheet"><table><tr><th>Ch</th><th>Views</th><th>Kept</th><th>Comments</th><th>Per 100 views</th><th>Likes</th><th>Follows</th><th>Rating</th><th>Logged</th></tr>
   ${rows.slice().reverse().slice(0,400).map(r=>`<tr class="clk" data-ch="${r.ch}"><td>${r.ch}</td><td>${num(r.views)}</td><td class="${r.drop?"oastbad":""}">${pct(r.retention)}</td><td>${num(r.comments)}</td><td>${r.per100==null?"-":r.per100}</td><td>${num(r.likes)}</td><td>${num(r.follows)}</td><td>${r.rating==null?"-":esc(r.rating)}</td><td class="mute">${esc(r.logged||"")}</td></tr>`).join("")}</table></div>`}
 const s=d.series||{};
 let over;
 if(s.empty)over=empty(esc(s.empty));
 else{const plats=[...new Set((s.rows||[]).map(r=>r.platform))];
  over=plats.map(p=>{const rs=s.rows.filter(r=>r.platform===p),f=s.fields[p]||[];
   const ser=["views","followers","favorites","rating_count","review_count"].filter(x=>f.includes(x)).map(x=>({name:x.replace("_"," "),ys:rs.map(r=>r[x])}));
   return`<h4 class="oasth">${esc(p)}</h4>${ser.length?C.line(ser,{xs:rs.map(r=>r.date),height:160,legend:true}):empty("No numbers collected for this platform yet.")}`}).join("")
   +src(`${plural((s.rows||[]).length,"reading")} from the scraper's own-novel exports. Exactly what the public page showed; nothing is estimated.`)}
 const rk=d.ranks||{};
 const ranks=rk.empty?empty(esc(rk.empty)):`<div class="sheet oastsheet"><table><tr><th>Platform</th><th>Board</th><th>Now</th><th>Best</th><th>Days on</th><th>First seen</th></tr>
  ${(rk.boards||[]).map(b=>`<tr><td>${esc(b.platform)}</td><td>${esc(b.board)}${b.filter?` <span class="mute">${esc(b.filter)}</span>`:""}</td><td>${b.current_rank==null?'<span class="mute">off</span>':"#"+esc(b.current_rank)}</td><td>${b.best_rank==null?"-":"#"+b.best_rank+` <span class="mute">${esc(b.best_date||"")}</span>`}</td><td>${esc(b.days_on)}</td><td class="mute">${esc(b.first_date||"")}</td></tr>`).join("")}</table></div>`
  +rankChart(rk);
 const co=d.cohort||{};
 const coh=co.empty?empty(esc(co.empty)):(co.groups||[]).map(g=>{if(g.empty)return`<h4 class="oasth">${esc(g.platform)}</h4>`+empty(esc(g.empty));
  const o=g.own||{},m=g.median||{},row=(l,a,b)=>`<tr><td>${l}</td><td><b>${a==null?"-":esc(fk(a))}</b></td><td>${b==null?"-":esc(fk(b))}</td></tr>`;
  return`<h4 class="oasth">${esc(g.platform)}: day ${esc(g.age_days)} since launch</h4><div class="sheet oastsheet"><table><tr><th></th><th>Yours</th><th>Median of ${plural(g.peers.length,"peer")}</th></tr>
   ${row("Views",o.views,m.views)}${row("Views a day",o.views_per_day,m.views_per_day)}${row("Chapters",o.chapters,m.chapters)}${row("Followers",o.followers,m.followers)}${row("Rating",o.rating,m.rating)}</table></div>
   ${src(`Peers launched within ${esc(g.window_days)} days of yours, read within ${esc(g.same_age_days)} days of the same age. ${esc(g.no_reading_at_age)} more had no reading at that age and are left out.${g.peers.length<5?" Fewer than 5 peers: a rough comparison only.":""}`)}`}).join("");
 return`<div class="ov oastv">${trackCard(d)}<section class="card span12 m12 oast">${k}</section>${card("Reader numbers per chapter",per,12,imp)}${OA.comfort.compareCard(d.cmp,n)}${card("Totals over time",over,6)}${card("Board ranks",ranks,6)}${card("Novels launched near yours",coh,12)}</div>`}

function rankChart(rk){const rows=(rk.rows||[]).filter(r=>r.rank!=null&&r.event!=="left");if(!rows.length)return"";
 const dates=[...new Set(rows.map(r=>r.date))].sort(),keys=[...new Set(rows.map(r=>r.platform+": "+r.board))].slice(0,6);
 const ser=keys.map(k=>({name:k,ys:dates.map(d=>{const r=rows.find(x=>x.date===d&&x.platform+": "+x.board===k);return r?-r.rank:null})}));
 return`<h4 class="oasth">Position over time <span class="mute">(higher is better)</span></h4>`+C.line(ser,{xs:dates,height:150,legend:true,min:Math.min(-2,...ser.flatMap(s=>s.ys).filter(v=>v!=null)),max:-1,fmt:v=>"#"+Math.abs(Math.round(v))})}

/* import: paste box or file, always a preview first, Save writes metrics/chapters.csv */
function importModal(mode){
 const m=OA.modal(`<p class="mute" style="margin:0 0 10px">${mode==="file"?"Pick a CSV, tab-separated text or .xlsx file (5 MB at most).":"Paste the table from your author dashboard or a spreadsheet. The first row must be the headers and one of them the chapter."} Columns it reads: chapter, views, comments, likes, follows, favorites, rating, published, notes. Nothing is saved until you press Save.</p>
  ${mode==="file"?'<input type="file" id="oastIF" aria-label="File with reader numbers" accept=".csv,.tsv,.txt,.xlsx">':'<textarea id="oastIT" class="oastta" aria-label="Table with reader numbers" rows="9" placeholder="chapter,views,comments&#10;1,1200,14&#10;2,950,9"></textarea>'}
  <div class="oastbar" style="margin-top:10px"><button class="pbtn" id="oastIP">Preview</button><button class="pbtn pri" id="oastIS" disabled>Save</button></div><div id="oastIR"></div>`,{title:mode==="file"?"Import reader numbers":"Paste reader numbers",wide:true});
 let payload=null;const el=m.el,res=el.querySelector("#oastIR"),save=el.querySelector("#oastIS");
 const getPayload=()=>new Promise(ok=>{if(mode!=="file"){ok({text:el.querySelector("#oastIT").value});return}
  const f=el.querySelector("#oastIF").files[0];if(!f){ok(null);return}if(f.size>5*1024*1024){OA.toast("That file is bigger than 5 MB","error");ok(null);return}
  const fr=new FileReader();fr.onload=()=>{const s=String(fr.result),i=s.indexOf(",");ok({b64:i>=0?s.slice(i+1):"",filename:f.name})};fr.onerror=()=>ok(null);fr.readAsDataURL(f)});
 const invalidateSave=()=>{payload=null;save.disabled=true};
 el.addEventListener("input",invalidateSave);el.addEventListener("change",e=>{if(e.target.id==="oastIF")invalidateSave()});
 el.querySelector("#oastIP").onclick=async()=>{const p=await getPayload();if(!p){OA.toast(mode==="file"?"Pick a file first":"Paste something first","warn");return}
  const r=await OA.call("stats.import_preview",{book:OA.cur(),...p});if(r.error){res.innerHTML=`<p class="oastwarn">${esc(r.error)}</p>`;return}
  if(r.fatal){res.innerHTML=`<p class="oastwarn">${esc(r.fatal)}</p>`;save.disabled=true;return}
  payload=p;save.disabled=false;const c=r.counts;
  res.innerHTML=`<p><b>${c.rows}</b> chapter${c.rows===1?"":"s"}: ${c.new} new, ${c.update} changed, ${c.same} unchanged. Saves into <code>${esc(r.target)}</code> (the old file is kept as a version you can restore in Settings).</p>
   <p class="mute">Columns: ${r.columns.map(x=>x.to?`${esc(x.header)} &rarr; <b>${esc(x.to)}</b>`:`<s>${esc(x.header)}</s>`).join(", ")}</p>
   ${r.duplicates.length||r.problems.length?`<div class="oastprob">${[...r.duplicates,...r.problems].slice(0,40).map(x=>`<div>${esc(x)}</div>`).join("")}${r.problems.length+r.duplicates.length>40?`<div class="mute">and ${r.problems.length+r.duplicates.length-40} more</div>`:""}</div>`:""}
   <div class="sheet oastsheet oastprev"><table><tr><th>Ch</th><th>Status</th><th>Values</th></tr>${r.rows.slice(0,200).map(x=>`<tr><td>${x.ch}</td><td>${x.status==="new"?"new":x.status==="update"?'<b>changed</b>':'<span class="mute">same</span>'}</td><td>${Object.entries(x.values).map(([k,v])=>{const ch=x.changes&&x.changes[k];return`${esc(k)} ${ch?`<s class="mute">${esc(ch[0]||"empty")}</s> &rarr; `:""}<b>${esc(v)}</b>`}).join(" &middot; ")}</td></tr>`).join("")}</table></div>`};
 save.onclick=async()=>{if(!payload)return;save.disabled=true;const r=await OA.call("stats.import_save",{book:OA.cur(),...payload});
  if(r.error){OA.toast("Not saved: "+r.error,"error");save.disabled=false;return}
  OA.toast(`Saved reader numbers for ${plural(r.count,"chapter")}`,"ok");m.close("saved");refresh()}}

async function startTrack(){
 if(!await OA.confirm("Update my stats opens your Chrome (minimised) and reads your novels' public pages and your watchlist, one page at a time. It can take a few minutes. Start it?",{ok:"Open Chrome and update",title:"Update my stats"}))return;
 const r=await OA.call("stats.track_start",{confirmed:true});
 if(r.error){OA.toast(r.error,"error");return}
 if(r.dry){OA.toast(r.note||"Test mode: nothing was started.","warn");return}
 OA.toast("Started. This view updates while it runs.","ok");poll()}
let pollT=null;
function poll(){clearTimeout(pollT);pollT=setTimeout(async()=>{const r=await OA.call("stats.track_status");
 if(OA.tab()==="Readers")OA.invalidate("Readers");if(r&&r.running)poll();else pollT=null},3000)}
window.addEventListener("beforeunload",()=>clearTimeout(pollT));

function readersAfter(root,n,d){if(!d)return;
 const p=root.querySelector("#oastPaste");if(p)p.onclick=()=>importModal("paste");
 const f=root.querySelector("#oastFile");if(f)f.onclick=()=>importModal("file");
 const t=root.querySelector("#oastTrack");if(t)t.onclick=startTrack;
 const s=root.querySelector("#oastStop");if(s)s.onclick=async()=>{if(!await OA.confirm("Stop the update? Pages read so far stay saved.",{ok:"Stop",danger:true}))return;const r=await OA.call("stats.track_stop");if(r.error)OA.toast("Not stopped: "+r.error,"error");OA.invalidate("Readers")};
 if(d.track&&d.track.running&&!pollT)poll()}

/* ======================================================= What works */
function groupCard(title,g,fmtv,what,minG){
 const items=g.groups.map(x=>({label:`${x.label} (${x.n})`,value:fmtv(x.mean),color:x.ranked?undefined:"var(--mute)",
  tip:`<b>${esc(x.label)}</b><span class="sep">|</span>${esc(what)} <b>${esc(String(fmtv(x.mean)))}${what.includes("kept")?"%":""}</b><span class="sep">|</span>${x.n} chapter${x.n===1?"":"s"}${x.ranked?"":"<span class=\"sep\">|</span>too few to rank"}`}));
 const note=g.why?`<p class="oastwarn">Not enough data to say what works: ${esc(g.why)}. Grey bars are shown for reference, not as a result.</p>`
  :`<p class="mute">Bars in colour have at least ${minG} chapters. Grey ones have fewer and are not ranked. Differences of a few points are noise at this size.</p>`;
 return card(title,(g.groups.length?C.bars(items,{fmt:v=>v+(what.includes("kept")?"%":"")}):empty("No chapters have this field and reader numbers yet."))+note,6)}

function worksRender(n,d){follow("What works",d,n);
 const head=`<section class="card span12 m12 oast"><p style="margin:0">Which choices kept readers. <b>${d.with_views}</b> chapter${d.with_views===1?" has":"s have"} views; <b>${d.hook.total}</b> ${d.hook.total===1?"has":"have"} a hook type and next-chapter retention (up to chapter ${d.upto}). Groups are ranked only with ${d.min_total}+ chapters in all and ${d.min_group}+ in the group. The hook and payoff types come from the fact files, else the plan.</p></section>`;
 const corr=d.corr.length?card("Does anything we measure track retention?",d.corr.map(c=>`<div class="oastrow"><span>${esc(c.label)}</span><span><b>${c.rho>0?"+":""}${c.rho.toFixed(2)}</b> <span class="mute">over ${plural(c.n,"chapter")}</span></span></div>`).join("")+src("Spearman, from -1 to 1. Treat anything under 0.3 either way as noise."),12)
  :card("Does anything we measure track retention?",empty(`Needs 10 chapters with next-chapter retention (have ${d.pairs}).`),12);
 const strip=C.strip(d.chapters.map(c=>({ch:c.ch,value:c.next_retention==null?null:c.next_retention*100,short:(c.hook_type||"").slice(0,2),
  tip:`<b>Ch ${c.ch}</b><span class="sep">|</span>hook ${esc(c.hook_type||"none")}<span class="sep">|</span>payoff ${esc(c.payoff_type||"none")}<span class="sep">|</span>next kept <b>${c.next_retention==null?"-":pct(c.next_retention)}</b>`})),{labels:true,empty:"No chapters with reader numbers up to here."});
 return`<div class="ov oastv">${head}${groupCard("Hook type → kept into the next chapter",d.hook,v=>Math.round(v*1000)/10,"kept",d.min_group)}${groupCard("Payoff type → comments per 100 views",d.payoff,v=>Math.round(v*10000)/100,"comments per 100 views",d.min_group)}
  ${groupCard("Chapter length → kept into the next chapter",d.length,v=>Math.round(v*1000)/10,"kept",d.min_group)}${card("Each chapter",strip+src("Darker = more readers kept into the next chapter. Letters are the hook type. Click a cell to read the chapter."),6)}${corr}</div>`}

/* ======================================================= Feedback */
const CATN={praise:"Praise",complaint:"Complaint",theory:"Theory",typo:"Typo",other:"Other"};
function fbRender(n,d){follow("Feedback",d,n);
 const cats=["all","praise","complaint","theory","typo","other"];
 const seg=`<div class="seg2" id="oastCat">${cats.map(c=>`<button data-c="${c}" class="${S.cat===c?"on":""}">${c==="all"?"All":CATN[c]} <span class="mute">${d.items.filter(i=>(c==="all"||i.cat===c)&&OA.outreach.shows(i)).length}</span></button>`).join("")}</div>`;
 const OR=OA.outreach,items=d.items.filter(i=>(S.cat==="all"||i.cat===S.cat)&&OR.shows(i));
 const list=items.length?items.slice(0,300).map(i=>`<div class="oastc" data-id="${esc(i.id)}"><div class="oastch"><span class="oastpill c-${i.cat}">${CATN[i.cat]}</span>
   <span class="mute">${esc(i.source)}${i.author?" &middot; "+esc(i.author):""}${i.chapter?" &middot; ch "+(+i.chapter):""}${i.date?" &middot; "+esc(i.date):""}</span>
   <span class="oastwhy mute">${i.corrected?"you corrected it":i.why?`matched &ldquo;${esc(i.why)}&rdquo;`:"no rule matched"}</span>
   <span class="oastbar"><select class="oastsel" data-id="${esc(i.id)}" title="Correct the category" aria-label="Category of this comment">${["auto",...Object.keys(CATN)].map(c=>`<option value="${c}" ${(!i.corrected&&c==="auto")||(i.corrected&&c===i.cat)?"selected":""}>${c==="auto"?"Auto ("+CATN[i.auto]+")":CATN[c]}</option>`).join("")}</select>${i.source==="pasted"?`<button class="pbtn oastdel" data-id="${esc(i.id)}">Delete</button>`:""}</span></div>
   <div class="oastct">${esc(i.text)}</div>${OR.row(i)}</div>`).join("")+(items.length>300?`<p class="mute">Showing the newest 300 of ${items.length}.</p>`:"")
  :empty(d.items.length?"Nothing in this group.":`No comments yet. Paste reader comments (one per paragraph) with <b>Paste comments</b>. Public reviews of your novel appear here once Update my stats has read them${d.reviews_note?` (${esc(d.reviews_note)})`:""}.`);
 const inbox=card("Comment inbox",`${seg}${OR.states(d.items.filter(i=>S.cat==="all"||i.cat===S.cat))}<p class="mute">Sorted by keyword rules you can see and change: typo first, then theory, complaint, praise, else other. Pick a category on any comment to correct it.</p>${list}`,12,
  `<button class="pbtn" id="oastAddC">Paste comments</button><button class="pbtn" id="oastRules">Sorting rules</button>`);
 const linked=new Set(d.theories.filter(t=>t.secret).map(t=>t.id));
 const byId=Object.fromEntries(d.items.map(i=>[i.id,i]));
 const secs=d.secrets.length?d.secrets.map(s=>`<div class="oastsec"><div><span class="oastpill r-${esc(s.reader)}">${s.reader==="knows"?"readers know":s.reader==="suspects"?"readers suspect":"hidden from readers"}</span> <span class="mute">from ch ${s.created}</span></div>
  <div class="oastst">${esc(s.text)}</div>${s.theories.filter(id=>byId[id]).map(id=>`<div class="oastth">&ldquo;${esc(byId[id].text.slice(0,240))}${byId[id].text.length>240?"…":""}&rdquo;</div>`).join("")||'<div class="mute" style="font-size:12px">No reader theory linked.</div>'}</div>`).join("")
  :empty("No secrets recorded up to this chapter.");
 const open=d.theories.filter(t=>!linked.has(t.id));
 const th=open.length?open.slice(0,100).map(t=>`<div class="oastc"><div class="oastct">${esc(t.text)}</div><div class="oastbar" style="margin-top:6px"><select class="oastlinksel" data-id="${esc(t.id)}" aria-label="Secret this theory is about"><option value="">Link to a secret…</option>${d.secrets.map(s=>`<option value="${esc(s.id)}">${esc(s.text.slice(0,70))}</option>`).join("")}</select></div></div>`).join("")
  :empty(d.theories.length?"Every theory is linked to a secret.":"No comments sorted as theories yet.");
 return`<div class="ov oastv">${inbox}${card("Your secrets and what readers guess",`<p class="mute">Your own app, so hidden secrets are shown. Up to chapter ${n}.</p>${secs}`,6)}${card("Reader theories not linked yet",th,6)}${OA.comfort.pollsCard(d.polls)}</div>`}

function fbAfter(root,n,d){if(!d||!d.items)return;const b=OA.cur();OA.outreach.after(root,d,b);
 root.querySelectorAll("#oastCat button").forEach(x=>x.onclick=()=>{S.cat=x.dataset.c;OA.invalidate("Feedback")});
 root.querySelectorAll(".oastsel:not(.or-set)").forEach(s=>s.onchange=async()=>{const r=await OA.call("stats.comment_set",{book:b,id:s.dataset.id,cat:s.value});if(r.error)OA.toast(r.error,"error");OA.invalidate("Feedback")});
 root.querySelectorAll(".oastlinksel").forEach(s=>s.onchange=async()=>{if(!s.value)return;const r=await OA.call("stats.comment_set",{book:b,id:s.dataset.id,secret:s.value});if(r.error)OA.toast(r.error,"error");OA.invalidate("Feedback")});
 root.querySelectorAll(".oastdel").forEach(x=>x.onclick=async()=>{if(!await OA.confirm("Delete this pasted comment?",{ok:"Delete",danger:true}))return;const r=await OA.call("stats.comment_set",{book:b,id:x.dataset.id,delete:true});if(r.error)OA.toast("Not deleted: "+r.error,"error");OA.invalidate("Feedback")});
 const a=root.querySelector("#oastAddC");if(a)a.onclick=()=>{const m=OA.modal(`<p class="mute" style="margin:0 0 8px">One comment per paragraph (leave a blank line between comments). They stay in this book's <code>app/comments.json</code>.</p>
  <textarea class="oastta" id="oastCT" aria-label="Reader comments, one per paragraph" rows="9"></textarea><div class="oastbar" style="margin-top:8px"><label class="mute">Chapter <input type="number" min="1" id="oastCN" class="oastin" style="width:80px"></label><label class="mute">From <input type="text" id="oastCA" class="oastin" maxlength="80" placeholder="optional"></label><button class="pbtn pri" id="oastCS">Add</button></div>`,{title:"Paste reader comments",wide:true});
  once(m.el.querySelector("#oastCS"),async()=>{const r=await OA.call("stats.comments_add",{book:b,text:m.el.querySelector("#oastCT").value,chapter:m.el.querySelector("#oastCN").value||null,author:m.el.querySelector("#oastCA").value});
   if(r.error){OA.toast(r.error,"error");return}OA.toast(`Added ${r.added} comment${r.added===1?"":"s"}`,"ok");m.close("ok");OA.invalidate("Feedback")})};
 const ru=root.querySelector("#oastRules");if(ru)ru.onclick=()=>{const m=OA.modal(`<p class="mute" style="margin:0 0 8px">Words and phrases, separated by commas. A comment goes to the first group (top to bottom) with a match. Whole words only, any case.</p>
  ${d.order.map(c=>`<label class="oastlab">${CATN[c]}</label><textarea class="oastta" rows="2" data-rc="${c}" aria-label="Words for ${CATN[c]}">${esc((d.rules[c]||[]).join(", "))}</textarea>`).join("")}
  <div class="oastbar" style="margin-top:10px"><button class="pbtn" id="oastRD">Put defaults back</button><button class="pbtn pri" id="oastRS">Save rules</button></div>`,{title:"Sorting rules",wide:true});
  m.el.querySelector("#oastRS").onclick=async()=>{const rules={};m.el.querySelectorAll("[data-rc]").forEach(t=>rules[t.dataset.rc]=t.value.split(",").map(s=>s.trim()).filter(Boolean));
   const r=await OA.call("stats.rules_set",{book:b,rules});if(r.error){OA.toast(r.error,"error");return}OA.toast("Rules saved","ok");m.close("ok");OA.invalidate("Feedback")};
  m.el.querySelector("#oastRD").onclick=async()=>{if(!await OA.confirm("Replace your rules with the defaults?",{ok:"Put defaults back"}))return;const r=await OA.call("stats.rules_set",{book:b,rules:null});if(r.error){OA.toast(r.error,"error");return}m.close("ok");OA.invalidate("Feedback")}}}

/* ======================================================= Goals */
function goalsRender(n,d){
 const g=d.goals.map(x=>{const p=x.current==null?0:Math.min(1,x.current/x.target);
  return`<div class="oastgoal"><div class="oastrow"><span><b>${esc(x.label||`${fk(x.target)} ${d.metrics[x.metric]}`)}</b>${x.auto?' <span class="mute">next milestone</span>':""}${x.by?` <span class="mute">by ${esc(x.by)}</span>`:""}</span>
   <span>${x.current==null?'<span class="mute">no data</span>':`${fk(x.current)} of ${fk(x.target)}`}${x.auto?"":` <button class="pbtn oastgdel" data-id="${esc(x.id)}">Remove</button>`}</span></div>
   <div class="oastprog"><i style="width:${(p*100).toFixed(1)}%"></i></div>
   <div class="mute oastsmall">${x.done?"Reached.":x.eta?`Estimate: <b>${esc(x.eta)}</b>${x.on_track===false?' <span class="oastbadtxt">later than your date</span>':x.on_track?" (in time)":""}. Based on ${esc(x.basis)}.`:esc(x.basis||"")}. Current value from ${esc(x.source)}.</div></div>`}).join("");
 const goalForm=`<div class="oastbar oastform"><select id="oastGM" aria-label="What to count">${Object.entries(d.metrics).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join("")}</select><input id="oastGT" aria-label="Target" class="oastin" type="number" min="1" placeholder="target" style="width:110px"><input id="oastGB" aria-label="Reach it by (optional)" class="oastin" type="date" title="by (optional)"><button class="pbtn" id="oastGA">Add goal</button></div>`;
 const ex=d.experiments.length?d.experiments.map(x=>{const r=x.result;
  return`<div class="oastgoal"><div class="oastrow"><span><b>${esc(x.title)}</b> <span class="mute">ch ${x.start}${x.end?"-"+x.end:" on"}</span></span><span><button class="pbtn oastxdel" data-id="${esc(x.id)}">Remove</button></span></div>
   ${x.change?`<div class="oastsmall">${esc(x.change)}</div>`:""}${x.expect?`<div class="mute oastsmall">Expected: ${esc(x.expect)}</div>`:""}
   <div class="oastsmall">${r.enough?`Kept per chapter: <b>${pct(r.during)}</b> during (${r.during_n} ch) vs <b>${pct(r.before)}</b> before (${r.before_n} ch), ${r.diff>=0?"+":""}${(r.diff*100).toFixed(1)} points. Small samples swing; one change rarely explains it alone.`
    :`Too few chapters to tell: ${r.during_n} during and ${r.before_n} before have reader numbers (needs ${d.min_group} each).`}</div>${x.note?`<div class="mute oastsmall">${esc(x.note)}</div>`:""}</div>`}).join("")
  :empty("No experiments yet. Log a change you try (a new hook style, a release time, longer chapters) with the chapters it covers; the result compares reader retention before and during.");
 const it=d.income_totals,curs=Object.keys(it);
 const inc=(curs.length?curs.map(c=>{const t=it[c];return`<div class="kpis oastkpis">${kpi("Total ("+esc(c)+")",esc(t.total.toLocaleString("en-US")))}${kpi("Platforms",String(Object.keys(t.platforms).length))}${kpi("Months",String(Object.keys(t.months).length))}</div>
   <div class="oastgrid2"><div><h4 class="oasth">Per platform</h4>${C.bars(Object.entries(t.platforms).map(([k,v])=>({label:k,value:v})),{fmt:v=>v.toLocaleString("en-US")+" "+c})}</div>
   <div><h4 class="oasth">Per month</h4>${C.bars(Object.entries(t.months).sort().map(([k,v])=>({label:k,value:v})),{vertical:true,height:130,fmt:v=>v.toLocaleString("en-US")+" "+c})}</div></div>`}).join("")
   :empty("No income logged. Add what each platform paid per month. It stays in this book's app folder on this computer only."))
  +(d.income.length?`<div class="sheet oastsheet"><table><tr><th>Month</th><th>Platform</th><th>Amount</th><th>Note</th><th></th></tr>${d.income.slice(0,120).map(i=>`<tr><td>${esc(i.month)}</td><td>${esc(i.platform)}</td><td>${esc(i.amount.toLocaleString("en-US"))} ${esc(i.currency)}</td><td class="mute">${esc(i.note||"")}</td><td><button class="pbtn oastidel" data-id="${esc(i.id)}">Remove</button></td></tr>`).join("")}</table></div>`:"")
  +`<div class="oastbar oastform"><input id="oastIM" aria-label="Month" class="oastin" type="month"><input id="oastIPl" aria-label="Platform" class="oastin" type="text" placeholder="platform" maxlength="60"><input id="oastIA" aria-label="Amount" class="oastin" type="number" step="0.01" placeholder="amount" style="width:110px"><input id="oastIC" aria-label="Currency" class="oastin" type="text" value="USD" maxlength="3" style="width:60px" title="currency"><button class="pbtn" id="oastIAdd">Add</button></div>`;
 const pace=d.pace?`Pace: ${d.pace.words.toFixed(0)} words and ${d.pace.chapters.toFixed(2)} chapters a day, from ${esc(d.pace.basis)}.`:"No pace yet: the daily word log starts the first day you open Stats and needs a few days.";
 return`<div class="ov oastv">${card("Milestones and goals",g+goalForm+src("Dates are estimates from your recent pace, not promises. "+pace),6)}${card("Experiment log",ex,6,'<button class="pbtn" id="oastXA">Log an experiment</button>')}${card("Income",inc,12)}</div>`}

function goalsAfter(root,n,d){if(!d||!d.goals)return;const b=OA.cur();
 const save=async(kind,item)=>{const r=await OA.call("stats.item_save",{book:b,kind,item});if(r.error){OA.toast(r.error,"error");return false}OA.invalidate("Goals");return true},sent=(...ids)=>ids.forEach(i=>{OA.forget(i);const e=root.querySelector("#"+i);if(e)e.value=e.defaultValue});
 const del=kind=>async e=>{const id=e.currentTarget.dataset.id;if(!await OA.confirm("Remove this entry?",{ok:"Remove",danger:true}))return;const r=await OA.call("stats.item_delete",{book:b,kind,id});if(r.error)OA.toast("Not removed: "+r.error,"error");OA.invalidate("Goals")};
 root.querySelectorAll(".oastgdel").forEach(x=>x.onclick=del("goals"));root.querySelectorAll(".oastxdel").forEach(x=>x.onclick=del("experiments"));root.querySelectorAll(".oastidel").forEach(x=>x.onclick=del("income"));
 const v=id=>root.querySelector(id).value;
 const ga=root.querySelector("#oastGA");if(ga)once(ga,async()=>{if(await save("goals",{metric:v("#oastGM"),target:v("#oastGT"),by:v("#oastGB")}))sent("oastGT","oastGB")});
 const ia=root.querySelector("#oastIAdd");if(ia)once(ia,async()=>{if(await save("income",{month:v("#oastIM"),platform:v("#oastIPl"),amount:v("#oastIA"),currency:v("#oastIC")}))sent("oastIM","oastIPl","oastIA","oastIC")});
 const xa=root.querySelector("#oastXA");if(xa)xa.onclick=()=>{const m=OA.modal(`<div class="oastformcol"><label class="oastlab" for="oastXT">Name</label><input class="oastin" id="oastXT" maxlength="120" placeholder="e.g. Cliffhanger every chapter">
  <div class="oastbar"><label class="mute">From chapter <input class="oastin" id="oastXS" type="number" min="1" style="width:80px" value="${Math.max(1,n)}"></label><label class="mute">to <input class="oastin" id="oastXE" type="number" min="1" style="width:80px" placeholder="ongoing"></label></div>
  <label class="oastlab" for="oastXC">What you changed</label><textarea class="oastta" id="oastXC" rows="2"></textarea><label class="oastlab" for="oastXX">What you expect</label><textarea class="oastta" id="oastXX" rows="2"></textarea>
  <div class="oastbar" style="margin-top:8px"><button class="pbtn pri" id="oastXSave">Save</button></div></div>`,{title:"Log an experiment"});
  once(m.el.querySelector("#oastXSave"),async()=>{const q=id=>m.el.querySelector(id).value;if(await save("experiments",{title:q("#oastXT"),start:q("#oastXS"),end:q("#oastXE")||null,change:q("#oastXC"),expect:q("#oastXX")}))m.close("ok")})}}

/* ======================================================= Writing */
function writingRender(n,d){follow("Writing",d,n);
 const days=d.days||[],today=days.find(x=>x.date===d.today),tw=today&&today.delta!=null&&today.span===1?today.delta:null;
 const goal=d.goal>0?(tw==null?"no record for yesterday yet":`${Math.min(100,Math.round(Math.max(0,tw)/d.goal*100))}% of your ${fk(d.goal)} goal`):"set a daily goal in Settings";
 const k=`<div class="kpis oastkpis">${kpi("Words today",tw==null?"-":fk(tw),goal)}${kpi("Streak",String(d.streak.current),d.streak.current===1?"day":"days in a row")}${kpi("Best streak",String(d.streak.best),d.streak.best===1?"day":"days")}
  ${kpi("Words in the book",fk(d.totals.words),plural(d.totals.chapters,"chapter"))}</div>`;
 const recs=days.filter(x=>x.delta!=null);
 const heat=recs.length?C.heat(recs.filter(x=>x.delta>0).map(x=>({date:x.date,value:x.delta})),{unit:"words",start:days[0].date,end:d.today,empty:"No growth recorded yet."}):"";
 const bars=recs.length?C.bars(recs.slice(-60).map(x=>({label:x.date,value:x.delta,color:x.delta<0?"var(--badfg)":undefined,
  tip:`<b>${esc(x.date)}</b><span class="sep">|</span><b>${x.delta.toLocaleString("en-US")}</b> words${x.span>1?`<span class="sep">|</span>over ${x.span} days (no record in between)`:""}`})),{vertical:true,height:120,fmt:v=>v.toLocaleString("en-US")}):"";
 const logBody=recs.length?heat+`<h4 class="oasth">Words per recorded day</h4>`+bars+src(`From this book's daily word log (<code>app/wordlog.json</code>), kept since ${esc(d.started||d.today)}. The app records the book's word count each day you open Stats; a bar that covers several days says so. Cuts show as red.`)
  :empty(`The daily word log started ${esc(d.started||d.today)}. Words per day appear from the next day you open the app.`)
   +(d.files.length?`<h4 class="oasth">Until then: chapters by file date <span class="mute">(rough)</span></h4>`+C.heat(d.files.map(x=>({date:x.date,value:x.words})),{unit:"words in chapters last changed that day"})+src("From the dates the chapter files last changed. A bulk revision moves every date to that day, so this is not a writing record."):"");
 const f=d.forecast;
 const fc=f?(f.date?`<p style="margin:0">Estimate: chapter ${f.target} around <b>${esc(f.date)}</b> (${f.left} to go at ${f.per_day} a day).</p>`:`<p style="margin:0">${f.left?`${plural(f.left,"chapter")} to go to ${f.target}.`:`All ${f.target} planned chapters are written.`}</p>`)
   +src(`Target from ${esc(f.target_source)}. Basis: ${esc(f.basis)}. An estimate, not a promise.`)
  :empty("No planned length. Add <code>target_chapters: 300</code> to book.yaml, or plan chapters in the outline, to get a finish estimate.");
 const q=d.quality||[];
 const qual=q.length?C.line([{name:"audit flags",ys:q.map(x=>x.flags)},{name:"stock phrases per 1k",ys:q.map(x=>x.phrase)},{name:"judge score / 10",ys:q.map(x=>x.judge==null?null:x.judge/10)}],{xs:q.map(x=>"Ch "+x.ch),height:170,legend:true})
   +src("Audit numbers are measured here from the chapter text (cached until a chapter changes). Judge scores come from metrics/chapters.csv. Lower flags and phrases are better.")
  :empty("No chapters up to here.");
 const dr=d.drift;
 const drift=!dr.enough?empty(`Not enough chapters: style drift needs ${dr.need} measured chapters (have ${dr.measured}).`)
  :`<div class="sheet oastsheet"><table><tr><th>Measure</th><th>Ch ${dr.first[0]}-${dr.first[1]}</th><th>Ch ${dr.recent[0]}-${dr.recent[1]}</th><th>Change</th></tr>${dr.rows.map(r=>`<tr><td>${esc(r.label)}</td><td>${r.first}</td><td>${r.recent}</td><td class="${r.moved?"oastbad":""}">${r.change==null?(r.moved?"new":"-"):(r.change>=0?"+":"")+Math.round(r.change*100)+"%"}${r.moved?" moved a lot":""}</td></tr>`).join("")}</table></div>`
   +src("Average of the first 5 measured chapters against the latest 5. \"Moved a lot\" means 30% or more: worth a look, not always wrong.");
 const more=d.missing>0?`<p class="oastwarn">${plural(d.missing,"chapter")} not measured yet (the view stops after half a second). <button class="pbtn" id="oastMeasure">Measure the rest</button></p>`:"";
 const note=d.note?src(esc(d.note)):"";
 return`<div class="ov oastv"><section class="card span12 m12 oast">${k}</section>${card("Words per day",logBody,12)}${card("Finish estimate",fc,6)}${card("Style drift",drift,6)}${card("Quality trend",more+qual+note,12)}${OA.comfort.mixCard(d.mix)}</div>`}

function writingAfter(root,n,d){const m=root.querySelector("#oastMeasure");if(m)m.onclick=async()=>{m.disabled=true;m.textContent="Measuring…";
 const r=await OA.call("stats.measure",{book:OA.cur(),seconds:30});if(r.error)OA.toast(r.error,"error");else OA.toast(r.missing?`${r.missing} still left; press again`:"Every chapter measured","ok");OA.invalidate("Writing")}}

OA.view({name:"Readers",group:"Stats",order:10,load:async({book})=>{const d=await OA.call("stats.readers",{book});if(d&&!d.error)d.cmp=await OA.call("comfort.compare",{book,other:OA.comfort.other(book)});return d},render:readersRender,after:readersAfter});
OA.view({name:"What works",group:"Stats",order:20,load:loadN("stats.works"),render:worksRender});
OA.view({name:"Feedback",group:"Stats",order:30,load:async a=>{const d=await loadN("stats.feedback")(a);if(d&&!d.error)d.polls=await OA.call("comfort.polls",{book:a.book});return d},render:fbRender,after:fbAfter});
OA.view({name:"Goals",group:"Stats",order:40,load:async({book})=>OA.call("stats.goals",{book}),render:goalsRender,after:goalsAfter});
OA.view({name:"Writing",group:"Stats",order:50,load:async a=>{const d=await loadN("stats.writing")(a);if(d&&!d.error)d.mix=await OA.call("comfort.mix",{book:a.book,n:a.n});return d},render:writingRender,after:writingAfter});
})();
