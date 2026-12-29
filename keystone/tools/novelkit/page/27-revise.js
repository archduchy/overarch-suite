/* Safe revision and close reading (batch H): "Rests on this" beside the chapter editor, facts that disagree, the novel's
   spelling list, the scene list and the reader's second pane. Actions: features/revise.py. Loads before 52-canon.js and
   85-edit.js, so what those need is looked up when it is used. */
(function(){
"use strict";
const esc=OA.esc;
const many=(n,w)=>n===1?`1 ${w}`:`${n} ${w}s`;
const and=a=>a.length<2?a.join(""):a.slice(0,-1).join(", ")+" and "+a[a.length-1];
const cut=(t,n)=>{t=String(t);return t.length>n?t.slice(0,n).replace(/\s+\S*$/,"")+"…":t};
const btn=(attrs,label,cls)=>`<button class="pbtn${cls?" "+cls:""}" ${attrs}>${label}</button>`;
/* the few choices this file remembers, for every novel: is the panel open, what the second pane shows and how wide it is */
let LOOK=null;
async function look(){if(!LOOK){const r=await OA.call("revise.look",{});LOOK=r&&r.look||{rests:true,pane:"plan",step:2,open:false}}return LOOK}
async function setLook(v){Object.assign(await look(),v);const r=await OA.call("revise.look",{values:v});if(r.error)OA.toast("Not remembered: "+r.error,"error")}

/* ---------- Rests on this: beside the chapter editor ---------- */
const KIND={quote:"Exact words",fact:"Fact",change:"Change",secret:"Secret",thread:"Thread"};
let RS=null; /* {ed, data, states, tm, seq, busy, again, saved, added} */
const gone=()=>!RS||!RS.states?[]:RS.data.items.filter(x=>["gone","changed"].includes((RS.states[x.key]||{}).state));
async function restsOpen(ed){RS=null;$("reader").classList.remove("rv-wide");if(!ed.ingested)return;
 const row=document.querySelector("#rbody .oaedrow"),bar=document.querySelector("#rbody .oaedbar .oaedsp");if(!row||!bar)return;
 bar.insertAdjacentHTML("beforebegin",btn('id="rvRestsB" aria-controls="rvRests"',"Rests on this"));
 row.closest(".oaed").querySelector(".oaedbar").insertAdjacentHTML("afterend",'<p class="rv-warn" id="rvWarn" role="status" hidden></p>');
 row.insertAdjacentHTML("beforeend",'<aside class="rv-rests" id="rvRests" aria-label="Rests on this" hidden><p class="mute">Looking up what the story took from this chapter…</p></aside>');
 const me=RS={ed,data:null,states:null,tm:0,seq:0,sig:""};
 $("rvRestsB").onclick=async()=>{const on=$("rvRests").hidden;restsShow(on);await setLook({rests:on})};
 $("rvRests").onclick=restsClick;$("rvWarn").onclick=restsClick;
 ed.ta.addEventListener("input",()=>restsTyped(ed));
 const l=await look();if(RS!==me)return;restsShow(!!l.rests);
 const r=await OA.call("revise.rests",{book:ed.book,n:ed.n});if(RS!==me)return;
 if(r.error){$("rvRests").innerHTML=`<p class="mute">This could not be worked out: ${esc(r.error)}</p>`;return}
 me.data=r;await restsCheck(me);if(RS!==me)return;
 const p=await OA.call("revise.repeats",{book:ed.book,n:ed.n,token:r.token});if(RS!==me||p.error)return;
 for(const x of r.items)for(const ch of(p.chapters||{})[x.key]||[])if(!x.later.some(y=>y.ch===ch))x.later.push({ch,why:"says these words again",written:true});
 for(const x of r.items)x.later.sort((a,b)=>a.ch-b.ch);me.sig="";restsPaint()}
function restsShow(on){const a=$("rvRests"),b=$("rvRestsB");if(!a)return;a.hidden=!on;b.classList.toggle("on",on);b.setAttribute("aria-expanded",on);$("reader").classList.toggle("rv-wide",on)}
/* never on the typing path: half a second after the last key, one question at a time, and an old answer is dropped */
function restsTyped(ed){const me=RS;if(!me||me.ed!==ed||!me.data)return;clearTimeout(me.tm);me.tm=setTimeout(()=>restsCheck(me),500)}
async function restsCheck(me){if(RS!==me)return;if(me.busy){me.again=true;return}me.busy=true;const body=me.ed.ta.value;let r;
 try{r=await OA.call("revise.check",{book:me.ed.book,n:me.ed.n,body,token:me.data.token})}finally{me.busy=false}
 if(RS!==me)return;if(!r.error){me.data.token=r.token;me.states=r.states;restsPaint()}
 if(me.again){me.again=false;restsTyped(me.ed)}}
const laterText=x=>x.later.length?`<div class="mute">Later: ${x.later.map(y=>`<span title="${esc(y.why)}${y.written?"":" (only planned so far)"}">ch ${y.ch}</span>`).join(", ")}${x.more?` and ${x.more} more`:""} <span class="rv-why">(${esc(x.later[0].why)}${x.later.length>1?", …":""})</span></div>`:"";
function restsRow(x){const s=RS.states[x.key]||{state:"unknown"},g=x.found==="guess";
 const st=s.state==="gone"?`<span class="ni">Not found any more</span>`:s.state==="changed"?`<span class="ni">Passage changed${s.lost&&s.lost.length?": without "+esc(and(s.lost)):""}</span>`:s.state==="here"?`<span class="mute">${g?"Passage found (a guess)":"Still found"}</span>`:"";
 return`<div class="rv-rest ${s.state}"><div class="rv-kind"><span class="chip">${KIND[x.kind]||""}</span>${st}<span class="cn-sp"></span>${s.at!=null?btn(`data-rv-at="${s.at}"`,"Show"):""}</div><div>${x.who?`<b>${esc(x.who)}</b> `:""}${x.kind==="quote"?`“${esc(x.text)}”`:esc(x.text)}</div>${laterText(x)}</div>`}
function restsPaint(){const me=RS,a=$("rvRests");if(!me||!a||!me.states)return;restsWarn();
 const sig=JSON.stringify([me.states,me.data.items.map(x=>x.later.length)]);if(sig===me.sig)return;me.sig=sig;
 const it=me.data.items,by=k=>it.filter(x=>k.includes((me.states[x.key]||{state:"unknown"}).state)),miss=by(["gone","changed"]),here=by(["here"]),unk=by(["unknown"]),top=a.scrollTop,open=a.querySelector("details[open]");
 a.innerHTML=!it.length?'<p class="mute">The story has nothing on file from this chapter.</p>':
  `<p class="mute">What the story took from this chapter, looked up in your text while you write. Exact words are matched word for word. For the rest the passage is a guess. Nothing on file is changed here.${me.data.older?" Compared with the text the facts were taken from.":""}</p>`
  +(miss.length?`<h4>Not in the text any more <span class="mute">${miss.length}</span></h4>${miss.map(restsRow).join("")}`:"")
  +(here.length?`<h4>Still there <span class="mute">${here.length}</span></h4>${here.map(restsRow).join("")}`:"")
  +(unk.length?`<details ${open?"open":""}><summary>No clear passage, look for yourself <span class="mute">${unk.length}</span></summary>${unk.map(restsRow).join("")}</details>`:"");
 a.scrollTop=top}
const nameIt=x=>x.kind==="quote"?`the words “${cut(x.text,60)}”`:x.kind==="fact"?`the fact “${cut((x.who?x.who+": ":"")+x.text,70)}”`:`“${cut((x.who?x.who+", ":"")+x.text,70)}”`;
const hit=miss=>{const m=new Map();for(const x of miss)for(const y of x.later)if(y.written){if(!m.has(y.ch))m.set(y.ch,[]);m.get(y.ch).push(x)}return[...m].sort((a,b)=>a[0]-b[0])};
function restsWarn(){const w=$("rvWarn"),me=RS;if(!w)return;const miss=gone();if(!miss.length){w.hidden=true;w.innerHTML="";return}
 const saved=me.ed.ta.value===me.ed.base,chs=hit(miss).map(x=>x[0]),more=miss.length-1,key=miss.map(x=>x.key).join();
 w.innerHTML=`<span>${saved?"Saved without":"If you save now, the chapter loses"} ${esc(nameIt(miss[0]))}${more?` and ${many(more,"other thing")} the story has on file`:""}.${chs.length?` ${chs.length===1?"Chapter "+chs[0]+" rests":"Chapters "+(chs.length>6?chs.slice(0,6).join(", ")+` and ${chs.length-6} more`:and(chs))+" rest"} on ${more?"these":"that"}.`:""}</span>`
  +(saved&&chs.length?(me.added===key?'<span class="mute">Added to Revision</span>':btn('data-rv-rework=""',chs.length===1?"Add it to Revision":"Add them to Revision")):"");
 w.hidden=false}
async function restsClick(e){const me=RS,s=e.target.closest("[data-rv-at]"),r=e.target.closest("[data-rv-rework]");if(!me)return;
 if(s){const ta=me.ed.ta,i=+s.dataset.rvAt;ta.focus();ta.setSelectionRange(i,i);ta.blur();ta.focus();return}
 if(!r)return;const miss=gone(),key=miss.map(x=>x.key).join();
 const rows=hit(miss).map(([ch,xs])=>({ch,reason:cut(`Chapter ${me.ed.n} was changed and no longer has ${and(xs.slice(0,3).map(nameIt))}${xs.length>3?` and ${xs.length-3} more`:""}. Why this chapter: ${xs[0].later.find(y=>y.ch===ch).why}`,380)}));
 r.disabled=true;r.textContent="Adding…";const a=await OA.call("revise.to_revision",{book:me.ed.book,rows});
 if(a.error){OA.toast("Not added: "+a.error,"error");if(RS===me)restsWarn();return}
 me.added=key;OA.invalidate("Revision");OA.toast(a.added?`${many(a.added,"chapter")} added to Revision${a.already?`, ${a.already} already there got the reason`:""}`:"Already in Revision. The reason was added","ok");if(RS===me)restsWarn()}
OA.reader.on("open",()=>{RS=null;$("reader").classList.remove("rv-wide")});
OA.reader.on("close",()=>{RS=null;$("reader").classList.remove("rv-wide")});
OA.rests={open:restsOpen,typed:ed=>{restsWarn();restsTyped(ed)},state:()=>RS};

/* ---------- Story, Problems: facts that disagree ---------- */
const seg=(attr,opts,on)=>`<span class="seg2" role="group">${opts.map(([v,l])=>`<button class="${v===on?"on":""}" aria-pressed="${v===on}" ${attr}="${esc(v)}">${esc(l)}</button>`).join("")}</span>`;
const CL={on:false,list:"open",key:"",d:null,data:null,busy:false};
async function clashLoad(){if(CL.busy)return;CL.busy=true;const key=OA.cur(),d=D,r=await OA.call("revise.clashes",{book:key});CL.busy=false;CL.key=key;CL.d=d;CL.data=r;if(OA.tab()==="Problems"&&CL.on)render()}
const clashSides=()=>`<div class="cn-row">${seg("data-rv-prob",[["checks","Checks"],["clash","Facts that disagree"]],CL.on?"clash":"checks")}</div>`;
const clashSide=(x,s,i,k)=>`<div class="rv-side"><div class="cn-row"><b>${s.ch?"Chapter "+s.ch:"Card"}</b><span class="cn-sp"></span>${s.ch?(s.written?btn(`data-cn-src="${s.ch}" data-text="${esc(s.text)}" data-ids="${esc(x.id)}"`,"Open"):""):btn(`data-rv-card="${esc(x.id)}"`,"Open")}${s.ch?(s.written?btn(`data-rv-fix="${i}" data-side="${k}"`,k==="a"?"Fix the first":"Fix the second"):""):btn(`data-oaedit-card="${esc(x.id)}"`,k==="a"?"Fix the first":"Fix the second")}</div><div class="rv-said">${esc(s.text)}</div></div>`;
function clashRow(x,i){return`<div class="cn-item rv-clash" data-oakey="cl${esc(x.key)}"><div class="cn-row"><b>${esc(x.name)}</b><span class="mute cn-msg">${esc(x.why)}</span></div><div class="rv-pair">${clashSide(x,x.a,i,"a")}${clashSide(x,x.b,i,"b")}</div>
 ${CL.list==="judged"?`<div class="cn-row"><span class="mute cn-msg">Judged not a clash${x.reason?": "+esc(x.reason):""}</span>${btn(`data-rv-back="${i}"`,"Bring back")}</div>`:`<div class="cn-row">${btn(`data-rv-ok="${i}"`,"Not a clash")}</div>`}</div>`}
const clashRows=()=>CL.data?CL.list==="judged"?CL.data.judged:CL.data.rows:[];
function clashHtml(){const top=clashSides();
 if(CL.key!==OA.cur()||CL.d!==D){clashLoad();if(CL.key!==OA.cur()||!CL.data)return`<div class="cn">${top}<div class="empty oa-loading">Comparing facts…</div></div>`}
 const d=CL.data;if(d.error)return`<div class="cn">${top}<div class="empty">${esc(d.error)}</div></div>`;
 const rows=clashRows().map((x,i)=>[x,i]).filter(([x])=>match(x.name,x.why,x.a.text,x.b.text)),all=CL.list==="judged"?d.judged_total:d.total;
 return`<div class="cn" id="rv-clash"><p class="note">Pairs of facts or card lines about the same person, place or thing that can't both be true: a different number, colour, side, direction or age, or one says the opposite. Found by simple rules over the whole book (the chapter slider does not change this), so some real clashes are missed. A difference that a recorded change explains is left out.</p>${top}
 <div class="cn-row">${seg("data-rv-list",[["open",`To look at (${d.total})`],["judged",`Judged (${d.judged_total})`]],CL.list)}</div>
 ${rows.length?`<section class="card">${rows.map(([x,i])=>clashRow(x,i)).join("")}</section>`:`<div class="empty">${CL.list==="judged"?"Nothing judged yet.":all?"No pair matches the search.":d.written?"No facts that disagree were found.":"Nothing is written yet, so there is nothing to compare."}</div>`}
 ${all>clashRows().length?`<p class="note">The first ${clashRows().length} of ${all}, the clearest first. Judge or fix these to see the rest.</p>`:""}</div>`}
async function clashSet(el,x,judged,reason){el.disabled=true;const r=await OA.call("revise.clash_set",{book:OA.cur(),key:x.key,judged,reason:reason||""});el.disabled=false;
 if(r.error){OA.toast(r.error,"error");return false}await clashLoad();return true}
function clashJudge(x){const m=OA.modal(`<p class="mute">${esc(x.why)}</p><label class="cn-lab">Why is this fine? (optional)<input type="text" id="rv-why" maxlength="200"></label><div class="oabtns">${btn('data-oaclose=""',"Cancel")}${btn('data-rv-yes=""',"Not a clash","pri")}</div>`,{title:"Not a clash"});
 const ok=m.el.querySelector("[data-rv-yes]"),i=m.el.querySelector("#rv-why"),go=async()=>{if(await clashSet(ok,x,true,i.value))m.close(null)};ok.onclick=go;i.onkeydown=e=>{if(e.key==="Enter")go()}}
main.addEventListener("click",e=>{if(OA.tab()!=="Problems")return;const t=e.target,p=t.closest("[data-rv-prob]");
 if(p){CL.on=p.dataset.rvProb==="clash";render();return}if(!CL.on)return;
 const l=t.closest("[data-rv-list]");if(l){CL.list=l.dataset.rvList;render();return}
 const c=t.closest("[data-rv-card]");if(c){at.value=at.max;jump("e:"+c.dataset.rvCard);return}
 const b=t.closest("[data-rv-ok],[data-rv-back],[data-rv-fix]");if(!b)return;const z=b.dataset,x=clashRows()[+(z.rvOk??z.rvBack??z.rvFix)];if(!x)return;
 if(z.rvOk!=null)clashJudge(x);else if(z.rvBack!=null)clashSet(b,x,false);
 else{const me=x[z.side],o=x[z.side==="a"?"b":"a"];OA.rework(me.ch,`${x.name}: “${cut(me.text,140)}” disagrees with “${cut(o.text,140)}” (${o.ch?"chapter "+o.ch:"the card"})`)}});
OA.clash={on:()=>CL.on,off(){if(CL.on){CL.on=false;render()}},sides:clashSides,html:clashHtml};

/* ---------- Read, Lines: Spelling and Scenes. Both read the chapters a bit at a time and say how far they are ---------- */
const maxN=()=>+at.max,upto=()=>OA.n()>=maxN()?null:OA.n();
function reader(action){const S={key:"",d:null,data:null,run:0};return{
 get(){return S.key===[OA.cur(),OA.n()].join("|")&&S.d===D?S.data:null},
 async want(again){const key=[OA.cur(),OA.n()].join("|");if(!again&&S.key===key&&S.d===D)return;const run=++S.run,book=OA.cur(),d=D;if(!again||S.key!==key)S.data=null;S.key=key;S.d=d;
  for(;;){const r=await OA.call(action,{book,upto:upto()});if(S.run!==run||OA.cur()!==book)return;
   if(OA.tab()!=="Lines"&&!r.error&&r.missing){S.key="";return} /* left the page: the rest is read when he is back */
   if(!r.error&&r.missing){if(!S.data||S.data.wait!=null){const first=!S.data;S.data={wait:r.chapters-r.missing,of:r.chapters};const el=document.getElementById("rvWait");if(el)el.textContent=waitText(S.data);else if(first)render()}continue}
   S.data=r;if(OA.tab()==="Lines")render();return}},
 drop(){S.key="";S.data=null;S.run++}}}
const waitText=d=>d&&d.of?`Reading the chapters… ${d.wait} of ${d.of}`:"Reading the chapters…";
const waitHtml=d=>`<div class="empty" id="rvWait">${waitText(d)}</div>`;
const SP=reader("revise.spelling"),SC=reader("revise.scenes");
const SPS={open:null,words:false,q:""},SCS={who:"",where:"",sort:"story",show:150};

/* Spelling */
const placeRow=x=>`<div class="fd-row clk" data-oakey data-fd-at="${x.ch}|${x.s}|${x.e}"><b>Chapter ${x.ch}</b><span class="fd-text">${esc(x.pre)}<mark>${esc(x.hit)}</mark>${esc(x.post)}</span></div>`;
function spellHtml(){const d=SP.get();if(!d||d.wait!=null)return waitHtml(d);if(d.error)return`<div class="empty">${esc(d.error)}</div>`;
 const all=d.words.length+d.hidden,seed=btn('id="rvSeed"',all?"Add names from the cards":"Fill the list from the cards"),ws=d.words.filter(w=>!SPS.q||w.toLowerCase().includes(SPS.q.toLowerCase()));
 const note='<p class="note">This is not a spell checker: the app has no dictionary. You keep a list of words that are right in this novel, and it shows words that come close to one of them, such as “Lin Fang” for “Lin Feng”. Any other mistake stays unseen. Words on the list are also left alone by the writing check.</p>';
 const tools=`<div class="fd-tools"><input type="text" id="rvAdd" maxlength="80" placeholder="Add a word or a name" aria-label="Add a word or a name" autocomplete="off">${btn('id="rvAddB"',"Add")}${seed}${all?btn(`id="rvWordsB" aria-expanded="${SPS.words}"`,SPS.words?"Hide the list":`Show the list (${all})`):""}</div>`;
 const list=SPS.words&&all?`<div class="rv-words"><input type="text" id="rvFind" placeholder="Search the list" aria-label="Search the list" value="${esc(SPS.q)}" autocomplete="off"><div class="rv-chips">${ws.slice(0,400).map(w=>`<span class="chip">${esc(w)}<button class="rv-x" data-rv-del="${esc(w)}" aria-label="Take ${esc(w)} off the list" title="Take it off the list">${lu("x")}</button></span>`).join("")||'<span class="mute">No word matches.</span>'}</div>${ws.length>400?`<p class="mute">The first 400 of ${ws.length} are shown. Search to find the others.</p>`:""}${d.hidden?`<p class="mute">${many(d.hidden,"name")} from later chapters ${d.hidden===1?"is":"are"} hidden.</p>`:""}</div>`:"";
 const rows=d.rows.map((r,i)=>{const open=SPS.open===r.found;return`<div class="rv-miss"><div class="cn-row"><span class="cn-msg"><b>${esc(r.found)}</b> <span class="mute">close to</span> ${esc(r.word)}</span><span class="mute">${many(r.count,"time")}, ${r.chapters===1?"chapter "+r.places[0].ch:many(r.chapters,"chapter")}</span>${btn(`data-rv-right="${i}"`,"Right too")}${btn(`data-rv-all="${i}"`,"Fix all…")}</div>
  ${(open?r.places:r.places.slice(0,2)).map(placeRow).join("")}${r.places.length>2?`<div>${btn(`data-rv-more="${i}"`,open?"Show fewer":r.count>r.places.length?`Show the first ${r.places.length} of ${r.count}`:`Show all ${r.count}`)}</div>`:""}</div>`}).join("");
 return note+tools+list+(d.total>d.rows.length?`<p class="mute">The first ${d.rows.length} of ${d.total} are shown.</p>`:"")+(rows||`<div class="empty">${all?"Nothing in the chapters up to here comes close to a listed word.":"The list is empty. Fill it from the cards, or add the first word."}</div>`)}
async function spellSet(el,action,args,say){if(el)el.disabled=true;const r=await OA.call(action,Object.assign({book:OA.cur()},args));if(el)el.disabled=false;
 if(r.error){OA.toast(r.error,"error");return false}if(say)OA.toast(say(r),"ok");SP.want(true);return true}
function spellAfter(root){SP.want();const d=SP.get(),$q=s=>root.querySelector(s);if(!d||!d.words)return;
 const add=$q("#rvAdd"),addB=$q("#rvAddB"),go=async()=>{const w=add.value.trim();if(!w){add.focus();return}if(await spellSet(addB,"revise.spelling_set",{add:[w]},r=>r.added?`“${w}” is on the list`:`“${w}” was already on the list`)){OA.forget("rvAdd");add.value=""}};
 addB.onclick=go;add.onkeydown=e=>{if(e.key==="Enter")go()};
 $q("#rvSeed").onclick=e=>spellSet(e.target,"revise.spelling_seed",{},r=>r.added?`${many(r.added,"word")} added from the cards`:"Every name on the cards was already there");
 const wb=$q("#rvWordsB");if(wb)wb.onclick=()=>{SPS.words=!SPS.words;render()};
 const f=$q("#rvFind");if(f)f.onchange=()=>{SPS.q=f.value.trim();OA.forget("rvFind");render()};
 root.querySelectorAll("[data-rv-del]").forEach(b=>b.onclick=()=>spellSet(b,"revise.spelling_set",{remove:[b.dataset.rvDel]},()=>`“${b.dataset.rvDel}” is off the list`));
 root.querySelectorAll("[data-rv-right]").forEach(b=>b.onclick=()=>{const w=d.rows[+b.dataset.rvRight].found;spellSet(b,"revise.spelling_set",{add:[w]},()=>`“${w}” is on the list`)});
 root.querySelectorAll("[data-rv-all]").forEach(b=>b.onclick=()=>{const r=d.rows[+b.dataset.rvAll];OA.replaceWith(r.found,r.word)});
 root.querySelectorAll("[data-rv-more]").forEach(b=>b.onclick=()=>{const w=d.rows[+b.dataset.rvMore].found;SPS.open=SPS.open===w?null:w;render()})}

/* Scenes */
const SORTS=[["story","Story order"],["long","Longest first"],["short","Shortest first"]];
function scenePick(d){const l=d.scenes.filter(x=>(!SCS.who||x.people.includes(SCS.who)||x.also.includes(SCS.who)||x.pov===SCS.who)&&(!SCS.where||x.place===SCS.where)&&match(x.first,d.names[x.place],...x.people.map(p=>d.names[p])));
 return SCS.sort==="story"?l:[...l].sort((a,b)=>SCS.sort==="long"?b.words-a.words:a.words-b.words)}
function scenesHtml(){const d=SC.get();if(!d||d.wait!=null)return waitHtml(d);if(d.error)return`<div class="empty">${esc(d.error)}</div>`;
 const nmOf=i=>d.names[i]||i,who=new Map(),where=new Map();for(const x of d.scenes){for(const p of new Set([...x.people,...x.also,x.pov]))if(p)who.set(p,(who.get(p)||0)+1);if(x.place)where.set(x.place,(where.get(x.place)||0)+1)}
 if(SCS.who&&!who.has(SCS.who))SCS.who="";if(SCS.where&&!where.has(SCS.where))SCS.where="";
 const pick=(id,all,m,now)=>`<select id="${id}" aria-label="${all}"><option value="">${all}</option>${[...m].sort((a,b)=>b[1]-a[1]||nmOf(a[0]).localeCompare(nmOf(b[0]))).slice(0,300).map(([i,n])=>`<option value="${esc(i)}"${i===now?" selected":""}>${esc(nmOf(i))} (${n})</option>`).join("")}</select>`;
 const list=scenePick(d),rows=list.slice(0,SCS.show),guess='<span class="rv-guess" title="A guess from the names in the text">?</span>';
 return`<p class="note">Chapters cut at their scene breaks (***, ---, #). A chapter without a break is one scene. People and places come from the names in the text and from the facts on file. A question mark is a guess.</p>
 <div class="fd-tools">${pick("rvWho","Every person",who,SCS.who)}${pick("rvWhere","Every place",where,SCS.where)}<select id="rvSort" aria-label="Order">${SORTS.map(([v,l])=>`<option value="${v}"${v===SCS.sort?" selected":""}>${l}</option>`).join("")}</select><span class="mute">${many(list.length,"scene")}, ${OA.fk(list.reduce((a,x)=>a+x.words,0))} words</span></div>
 ${rows.length?rows.map(x=>`<div class="fd-row clk rv-scene" data-oakey data-fd-at="${x.ch}|${x.s}|"><b>Chapter ${x.ch}${x.of>1?`<span class="mute"> scene ${x.i} of ${x.of}</span>`:""}</b><span class="fd-text">${esc(x.first)}<span class="rv-meta mute">${x.place?`<span>Place: ${esc(nmOf(x.place))}${x.place_sure?"":guess}</span>`:""}${x.pov?`<span>Point of view: ${esc(nmOf(x.pov))}${x.pov_sure?"":guess}</span>`:""}${x.people.length?`<span>Named: ${x.people.slice(0,8).map(p=>esc(nmOf(p))).join(", ")}${x.people.length>8?` and ${x.people.length-8} more`:""}</span>`:""}${x.also.length?`<span>Also there, not named: ${x.also.slice(0,8).map(p=>esc(nmOf(p))).join(", ")}</span>`:""}</span></span><span class="mute">${many(x.words,"word")}</span></div>`).join(""):'<div class="empty">No scene matches.</div>'}
 ${list.length>rows.length?`<div class="fd-tools rv-end">${btn('id="rvMoreSc"',"Show more")}<span class="mute">${rows.length} of ${list.length} are shown.</span></div>`:""}`}
function scenesAfter(root){SC.want();for(const[id,k]of[["#rvWho","who"],["#rvWhere","where"],["#rvSort","sort"]]){const s=root.querySelector(id);if(s)s.onchange=()=>{SCS[k]=s.value;SCS.show=150;render()}}
 const m=root.querySelector("#rvMoreSc");if(m)m.onclick=()=>{SCS.show+=150;render()}}
OA.lineSides={modes:[["scenes","Scenes"],["spelling","Spelling"]],html:m=>m==="scenes"?scenesHtml():spellHtml(),
 after(root,m){(m==="scenes"?scenesAfter:spellAfter)(root);const book=OA.cur();
  root.querySelectorAll("[data-fd-at]").forEach(x=>x.onclick=()=>{const[n,s,e]=x.dataset.fdAt.split("|");OA.readerAt(book,+n,e?{s:+s,e:+e}:{s:+s})})}};

/* ---------- Side by side: a second pane beside the open chapter. The pane is a neighbour of the text box in the reader's
   panel (a grid while it is open, 27-revise.css), so both scroll on their own and nothing the reader does to #rbody changes ---------- */
const WHAT=[["plan","This chapter's plan"],["sheet","A character sheet"],["chapter","Another chapter"],["notes","Notes"],["facts","Facts of this chapter"]],STEPS=[["1","Narrow"],["2","Medium"],["3","Wide"]];
const NK={fix:"Fix",love:"Love it",question:"Question",typo:"Typo"};
let PN=null,PNseq=0;const REF={}; /* the person or chapter picked, until the app closes */
const paneOn=()=>!!PN;
OA.onMoved((book,one)=>{for(const k in REF)if(k.startsWith(book+"|")&&/^\d+$/.test(REF[k]))REF[k]=String(one(+REF[k]))});
const refKey=()=>PN.book+"|"+LOOK.pane;
function paneShow(st){paneHide();PN={book:st.book,n:st.n};const el=document.createElement("aside");el.id="rvPane";el.setAttribute("aria-label","Side by side");
 document.querySelector("#reader .rpanel").appendChild(el);$("reader").classList.add("rv-split");el.onclick=paneClick;el.onchange=paneChange;paneLoad()}
function paneHide(){PN=null;PNseq++;const el=$("rvPane");if(el)el.remove();$("reader").classList.remove("rv-split","rv-w1","rv-w2","rv-w3")}
function paneHead(d){const o=d&&d.options||[];
 return`<div class="rv-ph"><select id="rvWhat" aria-label="What to show">${WHAT.map(([v,l])=>`<option value="${v}"${v===LOOK.pane?" selected":""}>${l}</option>`).join("")}</select>${o.length?`<select id="rvRef" aria-label="${LOOK.pane==="sheet"?"Which person":"Which chapter"}">${o.map(x=>`<option value="${esc(x.id)}"${x.id===d.ref?" selected":""}>${esc(x.name)}</option>`).join("")}</select>`:""}<span class="rv-steps">${seg("data-rv-step",STEPS,String(LOOK.step))}</span><button class="pbtn" id="rvPaneX" title="Close this side (Escape)">Close</button></div>`}
const noteRow=x=>`<div class="fd-row clk" data-oakey data-rv-note="${esc(x.id)}" data-ch="${x.ch}" data-s="${x.s==null?"":x.s}"><b>${x.ch===PN.n?NK[x.kind]||"Note":"Chapter "+x.ch}</b><span class="fd-text">${x.text?esc(x.text)+"<br>":""}<span class="mute">“${esc(cut(x.quote,140))}”</span>${x.done?' <span class="mute">Done</span>':""}${x.s==null?' <span class="ni">The text changed</span>':""}</span></div>`;
const PAINT={
 plan(){return planHtml(PN.n)||'<p class="mute">There is no plan for this chapter.</p>'},
 sheet(d){const c=d.card;if(!d.options.length)return'<p class="mute">No character has appeared up to this chapter.</p>';
  const f=c?Object.entries(c.fields):[];
  return`<p class="mute">${PN.n>1?`As things stand when chapter ${PN.n} begins.`:"As things stand when the story begins."} The sheet below is the card as you wrote it.</p>`
   +(f.length?`<div class="card rv-now">${f.map(([k,v])=>`<div><span class="mute">${esc(k.replace(/_/g," "))}</span> ${esc(v)}</div>`).join("")}${c.rels.map(r=>`<div><span class="mute">${esc(r.name)}</span> ${esc(r.value)}</div>`).join("")}</div>`:"")
   +(c&&c.facts.length?`<ul class="rv-list">${c.facts.map(x=>`<li>${esc(x.text)} <span class="mute">chapter ${x.ch}</span></li>`).join("")}</ul>`:"")
   +(d.body?mdHtml(d.body):'<p class="mute">The card has no text yet.</p>')
   +(d.held?`<details><summary>Parts marked as spoilers on the card</summary>${mdHtml(d.held)}</details>`:"")},
 chapter(d){if(!d.options.length)return'<p class="mute">There is no earlier chapter. Later ones stay closed here, so nothing gets spoiled.</p>';
  return`<h2 class="sect">Chapter ${esc(d.ref)}${d.title?": "+esc(d.title):""}</h2><div class="rv-prose">${esc(d.body||"(no text)")}</div>`},
 notes(d){return(d.here.length?d.here.map(noteRow).join(""):'<p class="mute">No notes on this chapter. Select words in the text to write one.</p>')
  +(d.before.length?`<h2 class="sect">Open notes on earlier chapters</h2>${d.before.map(noteRow).join("")}${d.before_total>d.before.length?`<p class="mute">The latest ${d.before.length} of ${d.before_total} are shown.</p>`:""}`:"")},
 facts(d){if(!d.ingested)return'<p class="mute">Nothing is on file for this chapter yet.</p>';
  const groups=[["fact","Facts"],["change","Changes"],["secret","Secrets"],["thread","Threads"],["quote","Exact words"]].map(([k,l])=>[l,d.items.filter(x=>x.kind===k)]).filter(x=>x[1].length);
  return(d.summary?`<p>${esc(d.summary)}</p>`:"")+(d.head.length?`<div class="card rv-now">${d.head.map(([k,v])=>`<div><span class="mute">${esc(k)}</span> ${esc(v)}</div>`).join("")}</div>`:"")
   +groups.map(([l,xs])=>`<h2 class="sect">${l}</h2><ul class="rv-list">${xs.map(x=>`<li>${x.who?`<b>${esc(x.who)}</b> `:""}${x.kind==="quote"?`“${esc(x.text)}”`:esc(x.text)}</li>`).join("")}</ul>`).join("")}};
async function paneLoad(keep){const me=PN,seq=++PNseq;await look();if(PN!==me||seq!==PNseq)return;const el=$("rvPane"),what=LOOK.pane,b=el.querySelector(".rv-pb"),top=keep&&b?b.scrollTop:0;
 const r=$("reader");for(const k of[1,2,3])r.classList.toggle("rv-w"+k,LOOK.step===k);
 if(!keep||!b)el.innerHTML=paneHead(null)+'<div class="rv-pb" tabindex="0"><p class="mute">Loading…</p></div>';
 const d=what==="plan"?{}:await OA.call("revise.pane",{book:me.book,n:me.n,what,ref:REF[refKey()]||""});
 if(PN!==me||seq!==PNseq)return;
 let h;try{h=d.error?`<p class="mute">${esc(d.error)}</p>`:PAINT[what](d)}catch(e){h=`<p class="mute">This could not be shown: ${esc(e&&e.message||e)}</p>`}
 el.innerHTML=paneHead(d)+`<div class="rv-pb rv-p-${what}" tabindex="0">${h}</div>`;if(top)el.querySelector(".rv-pb").scrollTop=top}
async function paneChange(e){const id=e.target.id,v=e.target.value;if(id==="rvWhat"){await setLook({pane:v});if(PN)paneLoad()}else if(id==="rvRef"){REF[refKey()]=v;paneLoad()}}
function paneClick(e){const s=e.target.closest("[data-rv-step]"),x=e.target.closest("#rvPaneX"),t=e.target.closest("[data-rv-note]");
 if(s){const k=+s.dataset.rvStep;setLook({step:k});for(const i of[1,2,3])$("reader").classList.toggle("rv-w"+i,i===k);$("rvPane").querySelectorAll("[data-rv-step]").forEach(b=>{const on=+b.dataset.rvStep===k;b.classList.toggle("on",on);b.setAttribute("aria-pressed",on)})}
 else if(x)paneClose();
 else if(t){const ch=+t.dataset.ch,m=ch===PN.n&&document.querySelector(`#rbody [data-rd-n~="${CSS.escape(t.dataset.rvNote)}"]`);
  if(m){m.scrollIntoView({block:"center"});m.classList.add("rd-flash");setTimeout(()=>m.classList.remove("rd-flash"),1600)}
  else if(ch!==PN.n)OA.readerAt(PN.book,ch,t.dataset.s===""?{}:{s:+t.dataset.s});else OA.toast("The words this note was on are not in the text any more","warn")}}
function paneClose(){paneHide();setLook({open:false});paneTool();$("rbody").focus({preventScroll:true})}
function paneTool(){const b=document.querySelector('.rbar .oatool[title="Side by side"]');if(b){b.classList.toggle("on",paneOn());b.setAttribute("aria-pressed",paneOn())}}
OA.reader.tool({title:"Side by side",icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z"/><path d="M12 3v18"/></svg>',when:s=>s.kind==="chapter",run:async s=>{if(paneOn()){paneClose();return}await look();if(!OA.reader.isOpen())return;paneShow(s);paneTool();setLook({open:true})}});
OA.reader.on("open",async st=>{if(st.kind!=="chapter"){paneHide();return}await look();const s=OA.reader.state();if(!OA.reader.isOpen()||!s||s.kind!=="chapter"||s.n!==st.n||s.book!==st.book)return;
 if(LOOK.open){if(PN&&PN.book===st.book&&$("rvPane")){const same=PN.n===st.n;PN={book:st.book,n:st.n};paneLoad(same)}else paneShow(st)}else paneHide();paneTool()});
OA.reader.on("close",paneHide);
/* Escape closes the pane first, then the reader. Dialogs, popovers and the find bar have had their turn by now. */
window.addEventListener("keydown",e=>{if(e.key!=="Escape"||!PN||!OA.reader.isOpen()||document.querySelector(".oamodal")||DD.sel||DP.inp)return;e.preventDefault();e.stopImmediatePropagation();paneClose()},true);
OA.pane={on:paneOn,notes(){if(PN&&LOOK&&LOOK.pane==="notes")paneLoad(true)}};
})();
