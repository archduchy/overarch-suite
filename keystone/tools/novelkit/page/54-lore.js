/* People, things, places and time (features/lore.py): Cast > Families, World > Power plan, and the Tracker tab
   (Items and debts, Travel, Calendar). Everything is shown "as of" the slider's chapter; canon is never written. */
(function(){
"use strict";
const esc=OA.esc,cur=()=>OA.cur()||"";
const plural=(n,w,many)=>n+" "+(n===1?w:many||w+"s");
const PER={},FRESH=()=>({tree:"family",all:false,seg:"ledger",item:"",person:"",allRows:{},cal:"",field:""});
const S=()=>PER[cur()]||(PER[cur()]=FRESH());
const seg=(attr,opts,on)=>`<span class="seg2 lo-seg" role="group">${opts.map(([v,l])=>`<button class="${v===on?"on":""}" aria-pressed="${v===on}" ${attr}="${esc(v)}">${esc(l)}</button>`).join("")}</span>`;
const opt=(v,l,on)=>`<option value="${esc(v)}"${String(v)===String(on)?" selected":""}>${esc(l)}</option>`;
const chLink=c=>+c>0?`<span class="clk chn" data-ch="${+c}">ch ${+c}</span>`:'<span class="chn">start</span>';
const who=(id,name)=>E[id]?`<a class="oaw-nm" data-go="e:${esc(id)}" title="Show ${esc(name)}">${esc(name)}</a>`:`<b>${esc(name)}</b>`;
const head=t=>`<h4 class="oaw-h">${esc(t)}</h4>`;
const upTo=n=>+n?"up to chapter "+n:"at the start of the book (move the chapter slider to see later ones)";
const note=t=>`<p class="mute oaw-p">${t}</p>`;
const empty=t=>`<div class="empty">${t}</div>`;
const fail=r=>{if(r&&r.error){OA.toast(r.error,"error");return true}return false};
/* run an action from a button: it is disabled and says so while it runs, then the view is asked for again */
async function send(el,busy,action,args,view){const book=cur(),label=el&&el.tagName==="BUTTON"?el.textContent:null;
 if(el){el.disabled=true;if(label!==null&&busy)el.textContent=busy}
 const r=await OA.call(action,Object.assign({path:book},args));
 if(el){el.disabled=false;if(label!==null&&busy)el.textContent=label}
 if(fail(r))return null;if(cur()===book&&view)OA.invalidate(view);return r}
const all=(root,sel,fn)=>root.querySelectorAll(sel).forEach(fn);

/* ---------- Cast: families and factions ---------- */
const UX=172,UY=118,BW=152,BH=56;
const TREES=[["family","Families"],["faction","Factions"]];
const COL={parent:"var(--blue)",grandparent:"var(--blue)",uncle:"var(--teal)",sibling:"var(--green)",cousin:"var(--orange)",spouse:"var(--pink)","in-law":"var(--gray)",kin:"var(--gray)",
 master:"var(--purple)",leader:"var(--orange)",member:"var(--blue)",branch:"var(--teal)",sworn:"var(--pink)"};
const KINDS={parent:"parent and child",grandparent:"grandparent",uncle:"uncle or aunt",sibling:"brother or sister",cousin:"cousin",spouse:"couple","in-law":"in-law",kin:"related",
 master:"master and disciple",leader:"leader",member:"member",branch:"part of",sworn:"sworn"};
const TOP={parent:"is the parent",grandparent:"is the grandparent",uncle:"is the uncle or aunt",master:"is the master",leader:"leads"};
function treeSvg(g){const at=Object.fromEntries(g.nodes.map(p=>[p.id,{x:p.x*UX+BW/2+2,y:p.row*UY+30}])),w=Math.round((g.width-1)*UX+BW+4),h=(g.rows-1)*UY+BH+36;
 const lines=g.lines.map(t=>{let a=at[t.a],b=at[t.b];if(!a||!b)return"";if(a.y>b.y)[a,b]=[b,a];let d;
  if(a.y===b.y){if(a.x>b.x)[a,b]=[b,a];
   d=b.x-a.x<UX*1.2?`M${a.x+BW/2} ${a.y+BH/2}L${b.x-BW/2} ${b.y+BH/2}`:`M${a.x} ${a.y}C${a.x} ${a.y-26} ${b.x} ${b.y-26} ${b.x} ${b.y}`}
  else{const y0=a.y+BH,m=(y0+b.y)/2;d=`M${a.x} ${y0}C${a.x} ${m} ${b.x} ${m} ${b.x} ${b.y}`}
  return`<path d="${d}" class="lo-line${t.ended||t.earlier?" was":""}" style="stroke:${COL[t.kind]||"var(--gray)"}"><title>${esc(t.label)}${t.ch?" (ch "+t.ch+")":""}</title></path>`}).join("");
 const boxes=g.nodes.map(p=>{const pos=`left:${Math.round(at[p.id].x-BW/2)}px;top:${at[p.id].y}px`;
  if(p.type==="fold")return`<button class="lo-node fold" data-lo-all style="${pos}">+${esc(p.name)}</button>`;
  return`<${p.card?`a data-go="e:${esc(p.id)}"`:"span"} class="lo-node${p.dead?" dead":""}${p.type==="faction"?" fac":""}" style="${pos}" title="${esc(p.name)}${p.dead?" (dead)":""}"><b>${esc(p.name)}</b>${p.dead?"<i>dead</i>":p.type==="faction"?"<i>faction</i>":""}</${p.card?"a":"span"}>`}).join("");
 return`<div class="lo-pan" tabindex="0" aria-label="Tree. Scroll sideways to see all of it."><div class="lo-tree" style="width:${w}px;height:${h}px"><svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${lines}</svg>${boxes}</div></div>`}
async function loadTrees({book,n}){const s=S(),tree=s.tree,full=s.all,r=await OA.call("lore.trees",{path:book,n,tree,all:full});if(r&&!r.error)r.full=full;return r}
function renderTrees(n,d){const s=S(),fam=s.tree==="family",bar=`<div class="oaw-bar">${seg("data-lo-tree",TREES,s.tree)}<span class="oaw-sp"></span>${s.all?'<button class="pbtn" data-lo-less>Fold long lists</button>':d.folded?`<button class="pbtn" data-lo-all>Show all ${d.people}</button>`:""}</div>`;
 if(d.tree!==s.tree||d.full!==s.all)return bar+'<div class="empty oa-loading">Loading…</div>';
 const rest=d.neither?`<p class="mute oaw-p">${plural(d.neither,"other relationship")} ${d.neither===1?"is":"are"} about something else (friends, rivals, strangers). <button class="lo-link" data-lo-graph>See them in the Graph</button></p>`:"";
 const how=fam?"A line appears when the facts of a chapter say how two people are related, such as “father of”, “twin sister” or “married”, or when a character's card names a relative."
  :"A line appears when the facts of a chapter say “master of”, “disciple of”, “leader of”, “member of” or “sworn brothers”, or when a character's card names a faction or a sect.";
 if(!d.groups.length)return bar+empty(`${fam?"No family ties":"No factions, masters or sworn ties"} recorded ${upTo(d.n)}. ${how}`)+rest;
 const kinds=[...new Set(d.groups.flatMap(g=>g.lines.map(t=>t.kind)))].filter(k=>k!=="more"),was=d.groups.some(g=>g.lines.some(t=>t.ended||t.earlier));
 const name=Object.fromEntries(d.groups.flatMap(g=>g.nodes.map(p=>[p.id,p.name])));
 const words=d.groups.flatMap(g=>g.lines).filter(t=>!t.a.startsWith("fold:"));
 return`${bar}<div class="oaw-leg">${kinds.map(k=>`<span><i style="background:${COL[k]||"var(--gray)"}"></i>${esc(KINDS[k]||k)}</span>`).join("")}${was?'<span><i class="lo-was"></i>earlier, or ended</span>':""}</div>
 ${d.groups.map(treeSvg).join("")}
 ${d.left_out?note(`${plural(d.left_out,"more person","more people")} not drawn: the tree stops at 500 boxes.`):""}
 ${d.unclear.length?`${head("Who is above whom?")}${note(`${d.unclear_total===1?"One tie does":d.unclear_total+" ties do"} not say it, so ${d.unclear_total===1?"it is":"they are"} drawn on one row. Pick it here; the book's files stay as they are.${d.unclear_total>d.unclear.length?" The first "+d.unclear.length+" are listed.":""}`)}
 <div class="lo-list">${d.unclear.map((u,i)=>`<div class="lo-row"><span class="lo-grow">${who(u.a,u.a_name)} and ${who(u.b,u.b_name)} <span class="mute">${esc(u.label)}</span> ${chLink(u.ch)}</span><select id="lo-top-${i}" data-lo-top="${i}" aria-label="Who is above">${opt("","Not said",u.top)}${opt(u.a,u.a_name+" "+(TOP[u.kind]||"is above"),u.top)}${opt(u.b,u.b_name+" "+(TOP[u.kind]||"is above"),u.top)}</select></div>`).join("")}</div>`:""}
 <details><summary>${plural(words.length,"tie")} in words</summary><div class="lo-list">${words.slice(0,200).map(t=>`<div class="lo-row"><span class="lo-grow">${who(t.a,name[t.a])} and ${who(t.b,name[t.b])}: ${esc(t.label)}${t.ended?' <span class="mute">(ended)</span>':""}${t.now?` <span class="mute">now: ${esc(t.now)}</span>`:""}</span>${chLink(t.ch)}</div>`).join("")}${words.length>200?note("The first 200 are listed."):""}</div></details>
 ${rest}`}
const PAN={};
function afterTrees(root,n,d){const s=S(),again=()=>OA.invalidate("Cast");
 /* a tree wider than its window opens with the top person in the middle, then stays where he scrolled it */
 all(root,".lo-pan",(p,i)=>{const k=cur()+s.tree+i,at=PAN[k],top=p.querySelector(".lo-node[style*='top:30px']");
  p.scrollLeft=at!=null?at:top?top.offsetLeft+top.offsetWidth/2-p.clientWidth/2:0;p.addEventListener("scroll",()=>{PAN[k]=p.scrollLeft},{passive:true})});
 all(root,"[data-lo-tree]",b=>b.onclick=()=>{if(s.tree!==b.dataset.loTree){s.tree=b.dataset.loTree;again()}});
 all(root,"[data-lo-all]",b=>b.onclick=()=>{s.all=true;again()});
 all(root,"[data-lo-less]",b=>b.onclick=()=>{s.all=false;again()});
 all(root,"[data-lo-graph]",b=>b.onclick=()=>OA.go("Graph"));
 all(root,"[data-lo-top]",x=>x.onchange=async()=>{const u=d.unclear[+x.dataset.loTop];await send(x,"","lore.tie_set",{tree:d.tree,a:u.a,b:u.b,top:x.value},"Cast")})}
OA.worldSide("Cast","families","Families",{load:loadTrees,render:renderTrees,after:afterTrees},"relations");

/* ---------- Tracker: shared ---------- */
const card=(title,body,extra)=>`<section class="card"><div class="chead"><h3>${esc(title)}</h3>${extra||""}</div>${body}</section>`;
const SEGS=[["ledger","Items and debts"],["travel","Travel"],["calendar","Calendar"]];
const WANT={};
function stale(n,d){const k=cur();if(d.at===n){delete WANT[k];return""}
 if(WANT[k]!==n){if(OA.loading())setTimeout(()=>{if(OA.tab()==="Tracker")render()},300);else{WANT[k]=n;setTimeout(()=>OA.invalidate("Tracker"),0)}}
 return`<p class="note">Updating for chapter ${n}…</p>`}
const again=()=>OA.invalidate("Tracker");
const pill=(t,c)=>`<span class="pill lo-pill ${c||""}">${esc(t)}</span>`;
const hist=(rows,total)=>`<div class="lo-hist">${rows.length<total?`<div class="mute">The newest ${rows.length} of ${total}.</div>`:""}${rows.map(h=>`<div>${chLink(h.ch)}<span>${esc(h.text)}${h.note?` <span class="mute">${esc(h.note)}</span>`:""}</span></div>`).join("")}</div>`;
/* a long list shows its first rows, with a button for the rest; it always says how many there are */
function capped(key,rows,total,line,first){const s=S(),show=s.allRows[key]?rows:rows.slice(0,first||25);
 return`<div class="lo-list">${show.map(line).join("")}</div>${rows.length>show.length?`<button class="pbtn lo-more" data-lo-more="${key}">Show all ${rows.length}</button>`:""}${total>rows.length?note(`Only the first ${rows.length} of ${total} are listed.`):""}`}
const warnCard=(rows,total,title,none)=>card(title,rows.length?`<div class="lo-list">${rows.join("")}</div>${total>rows.length?note(`The first ${rows.length} of ${total}.`):""}`:`<div class="oaw-lack ok">${none}</div>`);

/* ---------- Tracker: items and debts ---------- */
const KINDW={oath:"Oath",vow:"Vow",promise:"Promise",contract:"Contract",bet:"Bet",wager:"Bet",pact:"Pact",deal:"Deal",bargain:"Bargain",debt:"Debt",loan:"Loan",iou:"Debt",favor:"Favor",favour:"Favour"};
const people=l=>l.map(p=>`${who(p.id,p.name)}${p.dead?' <span class="mute">(dead)</span>':""}`);
function itemLine(r){const at=r.gone?`<span class="mute">${esc(r.status)}</span>`:r.holder?`${who(r.holder,r.holder_name)}${r.holder_dead?' <span class="mute">(dead)</span>':""} <span class="mute">since</span> ${chLink(r.since)}`:r.place_name?`<span class="mute">kept at</span> ${r.place?who(r.place,r.place_name):esc(r.place_name)}`:'<span class="mute">holder not recorded</span>';
 return`<details class="lo-det"><summary><span class="lo-sum"><b>${esc(r.name)}</b><span>${at}${r.owner_name&&r.owner!==r.holder?` <span class="mute">owner</span> ${r.owner?who(r.owner,r.owner_name):esc(r.owner_name)}`:""}</span>${r.gaps.length?pill(plural(r.gaps.length,"gap"),"warn"):""}</span></summary>${hist(r.history,r.total)}</details>`}
function debtLine(r){const side=r.who?`${who(r.who,r.who_name)}${r.to?` <span class="mute">to</span> ${who(r.to,r.to_name)}`:""}`:people(r.people).join(' <span class="mute">and</span> ');
 const dead=r.people.filter(p=>p.dead).map(p=>p.name),st=r.state==="settled"?pill("settled ch "+r.end,"ok"):r.late?pill("late","warn"):r.state==="open"?pill(r.due!=null?"open, due by ch "+r.due:"open"):pill("no thread follows it","quiet");
 return`<details class="lo-det"><summary><span class="lo-sum"><b>${esc(KINDW[r.kind]||r.kind)}</b><span>${side}${side?"<br>":""}<span class="lo-q">${esc(r.title)}</span>${dead.length&&r.state!=="settled"?` <span class="mute">(${esc(dead.join(" and "))} ${dead.length===1?"is":"are"} dead)</span>`:""}</span>${chLink(r.ch)}${st}</span></summary>${hist(r.history,r.history.length)}</details>`}
function renderLedger(n,d){
 const g=d.gaps.map(x=>`<div class="lo-row"><span class="lo-grow">${x.of&&!x.text.includes(x.of)?`<b>${esc(x.of)}:</b> `:""}${esc(x.text)}</span>${x.ch?chLink(x.ch):""}</div>`);
 const any=d.items.length||d.loose.length||d.counts.length||d.debts.length;
 return(any||g.length?"":card("Gaps",empty("Nothing to check yet. Once the chapters hand things over or change a count, mistakes show up here.")))
 +(!any&&!g.length?"":warnCard(g,d.gaps_total,"Gaps","No gaps found: nobody uses a thing somebody else holds, no count is below zero and no dead character still holds anything."))
 +card("Items",(d.items.length?capped("items",d.items,d.items_total,itemLine):empty("No item is in the story yet. Items that have a card appear here once a chapter mentions them."))
  +(d.items.length&&!d.any_holder?note("No item says who holds it. When the facts of a chapter name an item's holder, hand-overs are tracked here."):""))
 +card("What people carry",d.loose.length?capped("loose",d.loose,d.loose_total,r=>`<details class="lo-det"><summary><span class="lo-sum">${who(r.id,r.name)}<span><span class="mute">${esc(r.field.replace(/_/g," "))}:</span> ${esc(r.value)}${r.dead?' <span class="mute">(dead)</span>':""}</span>${chLink(r.ch)}</span></summary>${hist(r.history,r.history.length)}</details>`):empty("What a character is carrying, a weapon or an inventory, shows up here once their card or a chapter's facts say so."))
 +card("Money and counts",d.counts.length?capped("counts",d.counts,d.counts_total,r=>`<details class="lo-det"><summary><span class="lo-sum">${who(r.id,r.name)}<span><span class="mute">${esc(r.field.replace(/_/g," "))}</span> <b>${esc(r.now)}</b></span>${r.gaps.length?pill("below zero","warn"):""}${chLink(r.ch)}</span></summary>${hist(r.history,r.total)}</details>`):empty("Counts such as gold or spirit stones show up here with every change."))
 +card("Debts and promises",(d.debts.length?capped("debts",d.debts,d.debts_total,debtLine):empty("Oaths, promises, contracts and bets show up here: quotes kept as a promise, threads about a debt or a vow, and favors between two people."))
  +(d.debts.length&&!d.any_debt_thread?note("To see when a promise is kept, open a thread for it, of the kind promise or debt, and close it when it is paid."):""))}

/* ---------- Tracker: travel ---------- */
const dayT=(a,b)=>a===b?"day "+a:`day ${a} to ${b}`;
const daysT=x=>x===1?"1 day":x+" days";
function tripLine(w,i){const p=people(w.people.slice(0,6)).join(", ")+(w.people.length>6?` and ${w.people.length-6} more`:"");
 const body=w.kind==="two"?`${p} ${w.people.length===1?"is":"are"} at <b>${esc(w.a.name)}</b> ${chLink(w.a.ch)} and at <b>${esc(w.b.name)}</b> ${chLink(w.b.ch)} on day ${w.b.day}, and no move is recorded.`
  :`${p}: <b>${esc(w.a.name)}</b> ${chLink(w.a.ch)} to <b>${esc(w.b.name)}</b> ${chLink(w.b.ch)} takes ${daysT(w.need)}, but only ${w.had===0?"the same day":daysT(w.had)} ${w.had===0?"is there for it":"passed"}.${w.route.length>2?` <span class="mute">Way: ${esc(w.route.join(", "))}.</span>`:""}`;
 return`<div class="lo-row"><span class="lo-grow">${body}</span>${w.kind==="two"?`<button class="pbtn" data-lo-close="${i}" title="Saves a trip of 0 days between them">They are close by</button>`:""}</div>`}
function renderTravel(n,d){
 if(!d.dated)return card("Travel",empty(`No chapter has a day yet ${upTo(n)}, so there is nothing to follow. Once the facts of each chapter hold a day and a place, this shows where everybody is and when.`));
 const none=d.roads.length?"Nobody is in two places on one day, and every trip in your table had enough days.":"Nobody is in two places on one day.";
 const places=x=>d.places.map(p=>opt(p.id,p.name,x)).join("");
 return warnCard(d.warnings.map(tripLine),d.warnings_total,"Check these",none+(d.roads.length?"":" Trip lengths are not checked yet: fill in how far places are apart below."))
 +card("Where they were",d.people.length?`<div class="lo-list">${d.stays.map(s=>`<div class="lo-row"><span class="lo-days">${esc(dayT(s.day,s.to_day))}</span><span class="lo-grow">${s.place?who(s.place,s.name):esc(s.name)}${s.notes.length?` <span class="mute">${esc(s.notes.join("; "))}</span>`:""}</span><span>${chLink(s.ch)}${s.to!==s.ch?" to "+chLink(s.to):""}</span></div>`).join("")}</div>${d.stays_total>d.stays.length?note(`The newest ${d.stays.length} of ${d.stays_total} stays.`):""}`:empty("No place is recorded for anybody yet. The place in a chapter's facts puts everybody who is present there."),
  d.people.length?`<select id="lo-who" aria-label="Whose places">${d.people.map(p=>opt(p.id,p.name,d.who)).join("")}</select>`:"")
 +card("How far apart",`${note("Fill in how many days a trip takes. Trips through several places are added up, both ways count the same, and 0 means close by.")}
  ${d.roads.length?`<div class="lo-list">${capped("roads",d.roads,d.roads.length,r=>`<div class="lo-row"><span class="lo-grow">${esc(r.a_name)} to ${esc(r.b_name)}</span><label class="mute"><input type="number" min="0" step="0.5" class="lo-num" id="lo-rd-${esc(r.a)}-${esc(r.b)}" value="${esc(r.days)}" data-lo-road="${esc(r.a)}|${esc(r.b)}" aria-label="Days from ${esc(r.a_name)} to ${esc(r.b_name)}"> days</label><button class="pbtn" data-lo-unroad="${esc(r.a)}|${esc(r.b)}">Remove</button></div>`)}</div>`:""}
  ${d.unknown.length?`${head("Trips in the chapters without a length")}<div class="lo-list">${d.unknown.map(u=>`<div class="lo-row"><span class="lo-grow">${esc(u.a_name)} to ${esc(u.b_name)} <span class="mute">${plural(u.count,"trip")}</span></span><label class="mute"><input type="number" min="0" step="0.5" class="lo-num" id="lo-un-${esc(u.a)}-${esc(u.b)}" data-lo-road="${esc(u.a)}|${esc(u.b)}" aria-label="Days from ${esc(u.a_name)} to ${esc(u.b_name)}"> days</label></div>`).join("")}</div>${d.unknown_total>d.unknown.length?note(`The ${d.unknown.length} most used of ${d.unknown_total}.`):""}`:""}
  ${d.places.length>1?`${head("Another trip")}<div class="oaw-bar"><select id="lo-ra" aria-label="From">${places(d.places[0].id)}</select><span class="mute">to</span><select id="lo-rb" aria-label="To">${places(d.places[1].id)}</select><label class="mute"><input type="number" min="0" step="0.5" class="lo-num" id="lo-rdays" aria-label="Days"> days</label><button class="pbtn pri" id="lo-radd">Add</button></div>`:""}`)
 +(d.no_day?note(`${plural(d.no_day,"chapter")} without a day ${d.no_day===1?"is":"are"} left out. Flashbacks are left out too.`):"")}
function afterTravel(root,n,d){const s=S();
 const w=root.querySelector("#lo-who");if(w)w.onchange=()=>{s.person=w.value;again()};
 all(root,"[data-lo-close]",b=>b.onclick=()=>{const x=d.warnings[+b.dataset.loClose];send(b,"Saving…","lore.travel_set",{a:x.a.place,b:x.b.place,days:0},"Tracker")});
 const save=async(el,a,b,v)=>{if(String(v).trim()===""){OA.toast("Write the number of days first","warn");return false}const r=await send(el,"Saving…","lore.travel_set",{a,b,days:+v},null);if(r){OA.toast("Saved","ok")}return!!r};
 all(root,"[data-lo-road]",x=>x.onchange=async()=>{const[a,b]=x.dataset.loRoad.split("|"),id=x.id,back=()=>{x.value=x.defaultValue;OA.forget(id)};   /* a number that was not saved never stays on screen */
  if(x.value.trim()===""){back();if(x.value)OA.toast("Kept. Press Remove to forget this trip","warn");return}
  if(await save(x,a,b,x.value)){OA.forget(id);again()}else back()});
 all(root,"[data-lo-unroad]",b=>b.onclick=()=>{const[x,y]=b.dataset.loUnroad.split("|");OA.forget(`lo-rd-${x}-${y}`);send(b,"Removing…","lore.travel_set",{a:x,b:y,days:null},"Tracker")});
 const add=root.querySelector("#lo-radd");if(add)add.onclick=async()=>{const v=root.querySelector("#lo-rdays").value;if(await save(add,root.querySelector("#lo-ra").value,root.querySelector("#lo-rb").value,v)){["lo-ra","lo-rb","lo-rdays"].forEach(OA.forget);again()}}}

/* ---------- Tracker: calendar ---------- */
/* the text check runs in slices of about half a second, so the app stays free; the result is kept per book and chapter */
const TXT={};
async function scan(book,n,stamp){const t=TXT[book]={n,stamp,rows:[],next:0,done:false,error:"",bad:""};
 while(t.next!=null){const r=await OA.call("lore.calendar_text",{path:book,n,frm:t.next});if(TXT[book]!==t)return;
  if(!r||r.error){t.error=r&&r.error||"no answer";break}t.rows.push(...r.warnings);t.next=r.next;t.bad=r.bad||t.bad}
 t.done=true;if(cur()===book&&OA.tab()==="Tracker"&&S().seg==="calendar")render()}
const ask=d=>JSON.stringify([d.calendar,d.people.map(p=>p.entry&&[p.id,p.entry]),d.token]);
function textCard(n,d){const t=TXT[cur()];
 if(!t||!t.done||t.n!==d.n)return card("Check these",`<p class="note">Reading the chapters…</p>`);
 const line=w=>`<div class="lo-row"><span class="lo-grow"><span class="lo-q">${esc(w.quote)}</span><br><span class="mute">${esc(w.why)}</span></span>${chLink(w.ch)}<button class="pbtn" data-lo-open="${esc(w.key)}">Open</button><button class="pbtn" data-lo-fine="${esc(w.key)}">${w.fine?"Not fine":"Fine"}</button></div>`;
 const open=t.rows.filter(w=>!w.fine),fine=t.rows.filter(w=>w.fine);
 return card("Check these",(t.error?`<div class="oaw-lack warn">${esc(t.error)}</div>`:"")+(open.length?capped("text",open,open.length,line):t.error?"":!d.chapters.some(c=>c.day!=null)?empty("No chapter up to here has a day yet, so there is nothing to compare."):`<div class="oaw-lack ok">${"No sentence about ages or days passed goes against the days of the chapters."}</div>`)
  +(t.bad?note(esc(t.bad)):"")+note("Looks for sentences such as “Three days later” at the start of a paragraph and “Ann was nineteen years old”. When a sentence can mean something else, it is left alone.")
  +(fine.length?`<details><summary>Marked fine (${fine.length})</summary>${capped("fine",fine,fine.length,line)}</details>`:""))}
function calForm(c){const mm=c.months;
 return`<div class="lo-form" id="lo-cal"><div class="oaw-bar"><label class="mute">Day <input type="number" class="lo-num" id="lo-c-zero" value="${esc(c.start_day)}"> of the book is</label><input type="number" class="lo-num" id="lo-c-day" min="1" value="${esc(c.start.day)}" aria-label="Day of the month"><select id="lo-c-month" aria-label="Month">${mm.map((m,i)=>opt(i+1,m.name||"Month "+(i+1),c.start.month)).join("")}</select><label class="mute">year <input type="number" class="lo-num" id="lo-c-year" value="${esc(c.start.year)}"></label></div>
 <div class="lo-months"><div class="lo-mhead"><span>Month</span><span>Days</span><span>Season</span></div></div>
 <div class="lo-months">${mm.map((m,i)=>`<div class="lo-month"><input id="lo-m-n${i}" maxlength="40" value="${esc(m.name)}" title="${esc(m.name)}" aria-label="Name of month ${i+1}"><input id="lo-m-d${i}" type="number" min="1" max="1000" value="${esc(m.days)}" aria-label="Days of month ${i+1}"><input id="lo-m-s${i}" maxlength="40" value="${esc(m.season)}" placeholder="season" aria-label="Season of month ${i+1}"></div>`).join("")}</div>
 <div class="oaw-bar"><button class="pbtn" id="lo-m-add">Add a month</button><button class="pbtn" id="lo-m-del"${mm.length<2?" disabled":""}>Remove the last month</button></div></div>`}
function readCal(root){const v=id=>root.querySelector("#"+id).value,nn=x=>x.trim()===""?null:+x;
 const k=root.querySelectorAll(".lo-month").length;
 return{months:Array.from({length:k},(_,i)=>({name:v("lo-m-n"+i),days:nn(v("lo-m-d"+i)),season:v("lo-m-s"+i)})),start:{year:nn(v("lo-c-year")),month:+v("lo-c-month"),day:nn(v("lo-c-day"))},start_day:nn(v("lo-c-zero"))}}
function calDialog(c,had){const m=OA.modal(`<p class="mute">Set the months, how long they are, and which date the book starts on. Years have no leap days. Only the app keeps this; the book's files stay as they are.</p><div data-lo-form>${calForm(c)}</div><div class="lo-btns"><button class="pbtn pri" id="lo-c-save">Save the calendar</button>${had?'<button class="pbtn" id="lo-c-drop">Remove the calendar</button>':""}<button class="pbtn" id="lo-c-no">Cancel</button></div>`,{title:"Story calendar",wide:true});
 const box=m.el.querySelector("[data-lo-form]"),q=x=>m.el.querySelector(x);
 const wire=()=>{q("#lo-m-add").onclick=()=>{const x=readCal(m.el);if(x.months.length>=60){OA.toast("A year has at most 60 months here","warn");return}x.months.push({name:"",days:30,season:""});box.innerHTML=calForm(fix(x));wire();q("#lo-m-n"+(x.months.length-1)).focus()};
  q("#lo-m-del").onclick=()=>{const x=readCal(m.el);if(x.months.length<2)return;x.months.pop();x.start.month=Math.min(x.start.month,x.months.length);box.innerHTML=calForm(fix(x));wire()}};
 const fix=x=>({months:x.months.map(y=>({name:y.name,days:y.days==null?"":y.days,season:y.season})),start:{year:x.start.year??"",month:x.start.month,day:x.start.day??""},start_day:x.start_day??""});
 wire();q("#lo-c-no").onclick=()=>m.close();
 q("#lo-c-save").onclick=async()=>{if(await send(q("#lo-c-save"),"Saving…","lore.calendar_set",{calendar:readCal(m.el)},"Tracker")){m.close();OA.toast("Calendar saved","ok")}};
 const drop=q("#lo-c-drop");if(drop)drop.onclick=async()=>{if(await send(drop,"Removing…","lore.calendar_set",{calendar:null},"Tracker"))m.close()}}
function birthDialog(d,id){const p=d.people.find(x=>x.id===id)||d.people[0];if(!p)return;const e=p.entry||{},c=d.calendar;
 const mode=e.year!=null&&c?"born":"age";
 const m=OA.modal(`<div class="lo-form"><div class="oaw-bar"><select id="lo-b-who" aria-label="Character">${d.people.map(x=>opt(x.id,x.name,p.id)).join("")}</select><select id="lo-b-mode" aria-label="What is known">${opt("age","Age at a chapter",mode)}${c?opt("born","Born on a date",mode):""}</select></div>
  <div class="oaw-bar" id="lo-b-age"><label class="mute">Age <input type="number" min="0" class="lo-num" id="lo-b-n" value="${esc(e.age??"")}"></label><label class="mute">at chapter <input type="number" min="1" class="lo-num" id="lo-b-ch" value="${esc(e.ch??(d.chapters.find(x=>x.day!=null)||{ch:1}).ch)}"></label></div>
  ${c?`<div class="oaw-bar"><span class="mute" id="lo-b-lab">Birthday, if you know it</span><input type="number" min="1" class="lo-num" id="lo-b-d" value="${esc(e.day??"")}" aria-label="Birth day"><select id="lo-b-m" aria-label="Birth month">${opt("","no month",e.month??"")}${c.months.map((x,i)=>opt(i+1,x.name,e.month??"")).join("")}</select><label class="mute" id="lo-b-yl">year <input type="number" class="lo-num" id="lo-b-y" value="${esc(e.year??"")}"></label></div>`:note(e.year!=null?"A birth date is saved for this character. It counts again once there is a calendar.":"Save a calendar to add birthdays.")}</div>
  <div class="lo-btns"><button class="pbtn pri" id="lo-b-save">Save</button>${p.entry?'<button class="pbtn" id="lo-b-drop">Forget it</button>':""}<button class="pbtn" id="lo-b-no">Cancel</button></div>`,{title:"Age and birthday"});
 const q=x=>m.el.querySelector(x),num=x=>{const f=q(x);return!f||f.value.trim()===""?null:+f.value};
 const show=()=>{const b=q("#lo-b-mode").value==="born";q("#lo-b-age").hidden=b;if(c){q("#lo-b-yl").hidden=!b;q("#lo-b-lab").textContent=b?"Born on":"Birthday, if you know it"}};
 show();q("#lo-b-mode").onchange=show;q("#lo-b-no").onclick=()=>m.close();
 q("#lo-b-who").onchange=()=>{const v=q("#lo-b-who").value;m.close();birthDialog(d,v)};
 q("#lo-b-save").onclick=async()=>{const born=q("#lo-b-mode").value==="born",month=num("#lo-b-m"),day=num("#lo-b-d");
  const birth=born?{year:num("#lo-b-y"),month,day}:{age:num("#lo-b-n"),ch:num("#lo-b-ch")};
  if(born&&(birth.year==null||month==null||day==null)){OA.toast("A birth date needs a day, a month and a year","warn");return}
  if(!born&&birth.age==null){OA.toast("Write the age first","warn");return}
  if(!born&&(month!=null||day!=null)){birth.month=month;birth.day=day}
  if(await send(q("#lo-b-save"),"Saving…","lore.birth_set",{who:q("#lo-b-who").value,birth},"Tracker")){m.close();OA.toast("Saved","ok")}};
 const drop=q("#lo-b-drop");if(drop)drop.onclick=async()=>{if(await send(drop,"Removing…","lore.birth_set",{who:p.id,birth:null},"Tracker"))m.close()}}
function renderCalendar(n,d){const s=S(),c=d.calendar;
 const chapters=[...d.chapters].reverse();
 const line=x=>`<div class="lo-row"><span class="lo-days">${x.date?esc(x.date):x.day==null?"no day":"day "+esc(x.day)}</span><span class="lo-grow">${chLink(x.ch)} ${esc(x.title)}${x.flashback?' <span class="mute">(flashback)</span>':""}</span><span class="mute">${x.season?esc(x.season)+" ":""}${x.date?"day "+esc(x.day):""}</span>${x.label?`<span class="mute lo-lab">written as: ${esc(x.label)}</span>`:""}</div>`;
 return card("Story calendar",c?`<div class="kpis oaw-kpis"><div class="kpi"><b>${esc(d.today||"no day yet")}</b><span>chapter ${d.n}</span></div><div class="kpi"><b>${d.year_days}</b><span>days in a year</span></div><div class="kpi"><b>${c.months.length}</b><span>${c.months.length===1?"month":"months"}</span></div></div>`
   :empty(`The book counts days only${d.dated?`; chapter ${d.n} is on day ${esc(d.day)}`:""}. Start a calendar to see dates, seasons and birthdays. Nothing in the book changes.`),`<button class="pbtn${c?"":" pri"}" id="lo-cal-open">${c?"Change the calendar":"Start with 12 months"}</button>`)
 +textCard(n,d)
 +card("Ages at chapter "+d.n,d.people.length?`${capped("ages",d.people,d.people.length,p=>`<div class="lo-row"><span class="lo-grow">${who(p.id,p.name)}${p.dead?' <span class="mute">(dead)</span>':""} <span class="mute">${esc(p.from)}</span></span><b>${esc(p.age)}</b><button class="pbtn" data-lo-birth="${esc(p.id)}">${p.entry?"Change":p.age?"Set it here":"Set the age"}</button></div>`,12)}${c?"":note("Without a calendar a year counts as 365 days.")}`:empty("Characters appear here once they are in the story."))
 +(c?card("Birthdays in the chapters",d.birthdays.length?capped("bdays",d.birthdays,d.birthdays_total,b=>`<div class="lo-row"><span class="lo-days">${esc(b.date)}</span><span class="lo-grow">${who(b.id,b.name)} turns ${b.age}</span><span>${b.chs.length?b.chs.map(chLink).join(" "):b.between.length&&b.between[1]?`<span class="mute">between</span> ${chLink(b.between[0])} <span class="mute">and</span> ${chLink(b.between[1])}`:""}</span></div>`):empty("No birthday falls inside the written chapters. Give a character a birthday under Ages to see it here.")):"")
 +card("Chapters by date",chapters.length?capped("dates",chapters,chapters.length,line,20):empty("Each chapter whose facts hold a day gets a date here."))}
function afterCalendar(root,n,d){const t=TXT[cur()],stamp=ask(d);
 if(d.at===n&&(!t||t.n!==d.n||t.stamp!==stamp))scan(cur(),d.n,stamp);
 const o=root.querySelector("#lo-cal-open");if(o)o.onclick=()=>calDialog(d.calendar||d.suggest,!!d.calendar);
 all(root,"[data-lo-birth]",b=>b.onclick=()=>birthDialog(d,b.dataset.loBirth));
 const rowOf=k=>t&&t.rows.find(w=>w.key===k);
 all(root,"[data-lo-open]",b=>b.onclick=()=>{const w=rowOf(b.dataset.loOpen);if(w)OA.readerAt(cur(),w.ch,w.s==null?{}:{s:w.s})});
 all(root,"[data-lo-fine]",b=>b.onclick=async()=>{const w=rowOf(b.dataset.loFine);if(!w)return;if(await send(b,"","lore.fine_set",{key:w.key,fine:!w.fine,ch:w.ch,quote:w.quote},null)){w.fine=!w.fine;render()}})}

const LOADS={ledger:(book,n)=>OA.call("lore.ledger",{path:book,n}),travel:(book,n)=>OA.call("lore.travel",{path:book,n,who:S().person||""}),calendar:(book,n)=>OA.call("lore.calendar",{path:book,n})};
let TOKEN=0;
OA.view({name:"Tracker",group:"Story",order:215,
 async load({book,n}){const sg=S().seg,person=S().person,r=await LOADS[sg](book,n);
  if(r&&r.error)return{failed:r.error,seg:sg,at:n};return Object.assign(r,{seg:sg,at:n,person,token:++TOKEN})},
 render(n,d){const s=S(),top=`<div>${seg("data-lo-seg",SEGS,s.seg)}</div>`;
  if(d.seg!==s.seg||(s.seg==="travel"&&!d.failed&&d.person!==s.person))return`<div class="lo">${top}<div class="empty oa-loading">Loading…</div></div>`;
  if(d.failed)return`<div class="lo">${top}${card("This section could not be loaded",`<p class="mute" style="overflow-wrap:anywhere">${esc(d.failed)}</p><button class="pbtn" data-lo-again>Try again</button>`)}</div>`;
  return`<div class="lo">${top}${stale(n,d)}${{ledger:renderLedger,travel:renderTravel,calendar:renderCalendar}[s.seg](n,d)}</div>`},
 after(root,n,d){const s=S();
  all(root,"[data-lo-seg]",b=>b.onclick=()=>{if(s.seg!==b.dataset.loSeg){s.seg=b.dataset.loSeg;again()}});
  all(root,"[data-lo-again]",b=>b.onclick=again);
  all(root,"[data-lo-more]",b=>b.onclick=()=>{s.allRows[b.dataset.loMore]=true;render()});
  if(d.failed||d.seg!==s.seg)return;
  if(s.seg==="travel")afterTravel(root,n,d);if(s.seg==="calendar")afterCalendar(root,n,d)}});

/* ---------- World: the power plan ---------- */
async function loadPlan({book,n}){const f=S().field,r=await OA.call("lore.power_plan",{path:book,n,field:f});if(r&&!r.error)r.asked=f;return r}
/* the names of the levels on the lines of the chart: at most nine, the highest always */
function rungMarks(d){const last=d.rungs.length-1;if(d.numeric||last<1)return undefined;const step=Math.ceil(last/8),out=[];for(let i=last;i>=0;i-=step)out.push({v:i,label:d.rungs[i]});return out}
function renderPlan(n,d){const s=S();
 if(!d.series.length)return empty(`No levels recorded ${upTo(d.n)}. When a character has a realm, a level or a rank, this shows the plan of each arc beside the level the chapters gave.`);
 if(d.asked!==s.field)return'<div class="empty oa-loading">Loading…</div>';
 const lab=v=>d.numeric?String(Math.round(v*10)/10):d.rungs[Math.max(0,Math.min(d.rungs.length-1,Math.round(v)))]||"";
 const pick=`<div class="oaw-bar"><select id="lo-field" aria-label="Whose level">${d.series.map(x=>opt(x.key,`${x.name}: ${x.field.replace(/_/g," ")}`,d.field)).join("")}</select><span class="oaw-sp"></span>${d.sentence?`<b class="lo-say${d.diff&&Math.abs(d.diff)>=.5?" off":""}">${esc(d.sentence)}</b>`:""}</div>`;
 const series=[{name:"Written",ys:d.real,color:"var(--blue)"}];if(d.has_plan)series.push({name:"Planned",ys:d.plan,color:"var(--orange)"});
 const top=d.numeric?null:Math.max(1,d.rungs.length-1);
 return`${pick}${OA.chart.line(series,{xs:d.xs.map(c=>"ch "+c),fmt:lab,height:240,min:d.numeric?undefined:0,max:top,marks:rungMarks(d),legend:true,empty:"No level reached yet."})}
 ${d.has_plan?"":note("No arc says which level it should reach. Write one below, or in the outline as the arc's power change, such as “Level 1 to Level 5”.")}
 ${head("Plan by arc")}${d.arcs.length?capped("arcs",d.arcs,d.arcs.length,a=>`<div class="lo-row"><span class="lo-grow"><b>${esc(a.title)}</b> <span class="mute">ch ${a.from} to ${a.to}${a.plan?". Outline: "+esc(a.plan):""}</span>${d.unread.includes(a.id)?` <span class="mute">(${a.set?"your level":"the outline's line"} could not be read as a level)</span>`:""}</span><span>${a.reached?`<span class="mute">written</span> ${esc(a.reached)}`:""} ${a.diff==null?"":a.diff===0?pill("on plan","ok"):pill(`${Math.abs(a.diff)} ${a.diff>0?"ahead":"behind"}`,"warn")}</span><label class="mute">planned <input id="lo-t-${esc(a.id)}" class="lo-target" maxlength="80" data-lo-target="${esc(a.id)}" value="${esc(a.set)}" placeholder="${esc(a.target||"level")}" aria-label="Planned level at the end of ${esc(a.title)}"></label></div>`,40):empty("The outline has no arcs yet. Arcs you plan in the outline appear here.")}
 ${d.names.length?`${head("The levels, lowest first")}<div class="oaw-fav">${d.names.map(x=>`<span class="chip">${esc(x)}</span>`).join("")}</div>${note(d.system?`From the card “${esc(d.system)}”, then in the order the book named them. A numbered level counts as many steps as the book or the plan has named.`:"In the order the book named them. A card for the power system with the levels as a list fixes the order.")}`:""}`}
function afterPlan(root,n,d){const s=S(),re=()=>OA.invalidate("World");
 const f=root.querySelector("#lo-field");if(f)f.onchange=()=>{s.field=f.value;re()};
 all(root,"[data-lo-more]",b=>b.onclick=()=>{s.allRows[b.dataset.loMore]=true;render()});
 all(root,"[data-lo-target]",x=>x.onchange=async()=>{const id=x.id,args={field:d.field,arc:x.dataset.loTarget,target:x.value},back=()=>{x.value=x.defaultValue;OA.forget(id)};
  let r=await send(x,"","lore.power_target_set",args,null);if(!r){back();return}
  if(r.unknown){if(!await OA.confirm(`No chapter, card or plan names the level “${r.unknown}” yet. Add it as a new level above the others?`,{title:"A new level?",ok:"Add the level"})){back();return}
   r=await send(x,"","lore.power_target_set",Object.assign({fresh:true},args),null);if(!r){back();return}}
  OA.forget(id);re()})}
OA.worldSide("World","plan","Power plan",{load:loadPlan,render:renderPlan,after:afterPlan},"power");
})();
