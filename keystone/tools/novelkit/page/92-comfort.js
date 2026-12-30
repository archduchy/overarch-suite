/* Comfort and numbers (batch G): CSV and picture buttons on every table and chart, saved filters on the four story
   lists, the dialogue mix, two own novels side by side and reader polls. Python: features/comfort.py. */
(function(){
"use strict";
const esc=OA.esc,C=OA.chart;
const CF=OA.comfort={};
/* in a text field, and while a chapter is being edited, Ctrl+Z belongs to the text */
const inText=()=>{const a=document.activeElement;return!!a&&(a.isContentEditable||a.tagName==="TEXTAREA"||a.tagName==="INPUT"&&!/^(checkbox|radio|range|button|submit|color|file)$/.test(a.type))};
OA.command({title:"Undo the last change",keys:"Ctrl+Z",when:e=>!e.defaultPrevented&&!inText()&&!document.getElementById("oaedTa"),run:()=>OA.undoLast()});

/* ======================================================= CSV and pictures
   One hook on after(): each card (or bare table) with something to export gets one small pair of buttons in its top
   padding, seen on hover or keyboard focus. They take no room, so nothing moves. */
const clean=s=>String(s??"").replace(/\s+/g," ").trim();
/* the text of a cell as it reads: blocks apart, buttons and drawings left out, a picked option instead of the list */
function cellText(e){let s="";const walk=x=>{if(x.nodeType===3){s+=x.nodeValue;return}if(x.nodeType!==1)return;const t=x.tagName;
  if(t==="BUTTON"||t==="SVG"||t==="svg")return;if(t==="SELECT"){const o=x.options[x.selectedIndex];s+=o?o.text:"";return}
  if(t==="INPUT"){s+=x.type==="checkbox"||x.type==="radio"?(x.checked?"yes":"no"):x.value;return}if(t==="TEXTAREA"){s+=x.value;return}
  const block=/^(DIV|P|BR|LI|UL|OL|H\d)$/.test(t);if(block)s+=" ";x.childNodes.forEach(walk);if(block)s+=" "};walk(e);return clean(s)}
function tableRows(t){const rows=[...t.rows].map(tr=>{const r=[];for(const c of tr.cells){r.push(cellText(c));for(let i=1;i<c.colSpan;i++)r.push("")}return r});
 const n=Math.max(0,...rows.map(r=>r.length)),keep=[];for(let i=0;i<n;i++)if(rows.some(r=>r[i]))keep.push(i);
 return rows.map(r=>keep.map(i=>r[i]||""))}
const chartData=e=>{try{return JSON.parse(e.dataset.oacsv)}catch(x){return null}};
/* what a card can give, with a name each: the heading just above, else the card's title */
function items(host){const title=clean((host.querySelector(".chead h3")||{}).textContent)||OA.tab();
 const out=[...host.querySelectorAll(":scope .sheet table, :scope [data-oacsv]")];if(host.matches(".sheet"))out.push(...host.querySelectorAll(":scope > table"));
 return[...new Set(out)].map(el=>{let h="",p=el.matches("table")?el.closest(".sheet")||el:el;
  for(let x=p.previousElementSibling;x;x=x.previousElementSibling)if(/^H[2-5]$/.test(x.tagName)){h=clean(x.textContent);break}
  const tab=el.matches("table");return{el,table:tab,label:(h||title)+(tab?" (table)":"")}})}
const hostOf=el=>el.closest(".card")||el.closest(".sheet");
function hook(root){if(!root)return;const hosts=new Set();
 for(const el of root.querySelectorAll(".sheet table, [data-oacsv]")){const h=hostOf(el);if(h)hosts.add(h)}
 for(const h of hosts){if(h.querySelector(":scope > .oaxp"))continue;const has=items(h);if(!has.length)continue;
  const d=document.createElement("div");d.className="oaxp";
  d.innerHTML=`<button type="button" class="oaxb" data-oaxp="csv" title="Save the numbers as a CSV file">CSV</button>`+(has.some(x=>!x.table)?'<button type="button" class="oaxb" data-oaxp="png" title="Save the chart as a picture">Picture</button>':"");
  h.classList.add("oaxhost");h.appendChild(d)}}
const fileName=label=>{const what=clean(OA.tab()+" "+label.replace(" (table)","")).slice(0,60);   /* a long title gives way, never the chart's name */
 return clean([clean(OA.book()&&OA.book().title).slice(0,79-what.length),what].filter(Boolean).join(" "))};
async function save(btn,kind,item){btn.disabled=true;let r;
 try{if(kind==="csv"){const d=item.table?null:chartData(item.el);
    const rows=item.table?tableRows(item.el):d?[d.h,...d.r]:[];
    r=await OA.call("comfort.export_csv",{name:fileName(item.label),rows})}
  else{const png=await picture(chartData(item.el),item.label);r=png?await OA.call("comfort.export_png",{name:fileName(item.label),data:png}):{error:"The picture could not be drawn."}}}
 catch(e){r={error:String(e&&e.message||e)}}
 btn.disabled=false;
 if(r.error)OA.toast("Not saved: "+r.error,"error");else OA.toast(`Saved ${r.name} in ${r.folder}`,"ok")}
function press(btn){const kind=btn.dataset.oaxp,host=btn.closest(".oaxhost");if(!host)return;
 const list=items(host).filter(x=>kind==="csv"||!x.table);if(!list.length)return;
 if(list.length===1){save(btn,kind,list[0]);return}
 const m=OA.modal(`<div class="oaxlist">${list.map((x,i)=>`<button class="pbtn" data-oaxi="${i}">${esc(x.label)}</button>`).join("")}</div>`,{title:kind==="csv"?"Save which numbers?":"Save which chart?"});
 m.el.querySelectorAll("[data-oaxi]").forEach(b=>b.onclick=async()=>{await save(b,kind,list[+b.dataset.oaxi]);m.close(null)})}
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest(".oaxb");if(!b)return;e.stopPropagation();e.preventDefault();press(b)},true);

/* ---------- the picture: drawn from the chart's own numbers, so it reads the same at any window size ---------- */
const css=v=>{const m=/^var\((--[\w-]+)\)$/.exec(v||"");return m?getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim()||"#4b76ff":v||"#4b76ff"};
function svgOf(d,label){if(!d||!Array.isArray(d.r)||!d.r.length)return"";
 const W=1200,ink=css("var(--ink)"),mute=css("var(--mute)"),line=css("var(--line)"),bg=css("var(--card)"),fmt=v=>OA.fk(v),col=i=>css((d.c||[])[i]||(d.c||[])[0]);
 const T=(x,y,s,o)=>`<text x="${x}" y="${y}" fill="${o&&o.c||mute}" font-size="${o&&o.s||18}"${o&&o.a?` text-anchor="${o.a}"`:""}>${esc(String(s).slice(0,60))}</text>`;
 let H=675,body="";
 const names=d.h.slice(1),legend=y=>{if(names.length<2)return"";let x=60,s="";   /* whole names, on as many lines as they need */
  names.slice(0,8).forEach((n,i)=>{const w=44+Math.min(60,n.length)*8.6;if(x>60&&x+w>1160){x=60;y+=26}
   s+=`<rect x="${x}" y="${y-13}" width="14" height="14" rx="3" fill="${col(i)}"/>`+T(x+20,y,n,{c:ink,s:16});x+=w});H=Math.max(H,y+19);return s};
 const nums=d.r.flatMap(r=>r.slice(1)).filter(v=>typeof v==="number");
 if(d.k==="line"){const lo=Math.min(0,...nums),top=Math.max(lo+1,...nums),n=d.r.length,X=i=>60+(n<2?540:i/(n-1)*1080),Y=v=>590-(v-lo)/(top-lo)*490;
  body=[0,.25,.5,.75,1].map(f=>`<line x1="60" x2="1140" y1="${Y(lo+f*(top-lo))}" y2="${Y(lo+f*(top-lo))}" stroke="${line}"/>`).join("");
  names.forEach((_,s)=>{const runs=[];let run=null;d.r.forEach((r,i)=>{const v=r[s+1];if(typeof v!=="number"){run=null;return}if(!run)runs.push(run=[]);run.push([X(i),Y(v)])});
   body+=`<path d="${runs.map(smoothPath).join("")}" fill="none" stroke="${col(s)}" stroke-width="3"/>`});
  body+=T(52,Y(top)+6,fmt(top),{a:"end",s:15})+T(52,Y(lo)+6,fmt(lo),{a:"end",s:15})+T(60,620,d.r[0][0])+T(1140,620,d.r[n-1][0],{a:"end"})+legend(656)}
 else if(d.k==="grid"){const cw=Math.min(40,Math.floor(900/names.length)),rh=Math.min(30,Math.floor(520/d.r.length)),mx=Math.max(1e-9,...nums);H=Math.max(300,120+d.r.length*rh+40);
  d.r.forEach((r,i)=>{body+=T(250,110+i*rh+rh*.7,r[0],{a:"end",c:ink,s:15});names.forEach((_,j)=>{const v=r[j+1];body+=`<rect x="${260+j*cw}" y="${110+i*rh}" width="${cw-2}" height="${rh-2}" rx="3" fill="${col(0)}" fill-opacity="${typeof v==="number"&&v>0?(.18+.82*v/mx).toFixed(2):.06}"/>`})});
  body+=names.map((n,j)=>j%Math.ceil(names.length/20)?"":T(260+j*cw+cw/2,100,n,{a:"middle",s:13})).join("")}
 else if(d.r.length<=40){const rh=Math.min(36,Math.floor(560/d.r.length)),mx=Math.max(1e-9,...nums.map(Math.abs));H=Math.max(300,110+d.r.length*rh+30);
  d.r.forEach((r,i)=>{const y=90+i*rh,v=typeof r[1]==="number"?r[1]:0,w=Math.abs(v)/mx*760;
   body+=T(260,y+rh*.65,r[0],{a:"end",c:ink,s:15})+`<rect x="275" y="${y+4}" width="${Math.max(w,v?3:0)}" height="${rh-10}" rx="4" fill="${col(i%((d.c||[]).length||1))}"/>`+T(283+Math.max(w,3),y+rh*.65,typeof r[1]==="number"?fmt(r[1]):"-",{s:15})})}
 else{const n=d.r.length,mx=Math.max(1e-9,...nums.map(Math.abs)),w=1080/n;
  d.r.forEach((r,i)=>{const v=typeof r[1]==="number"?Math.abs(r[1]):0,h=v/mx*480;body+=`<rect x="${(60+i*w).toFixed(2)}" y="${(590-h).toFixed(2)}" width="${Math.max(w*.8,.6).toFixed(2)}" height="${h.toFixed(2)}" fill="${col(i%((d.c||[]).length||1))}"/>`});
  body+=T(60,620,d.r[0][0])+T(1140,620,d.r[n-1][0],{a:"end"})+T(52,116,fmt(mx),{a:"end",s:15})}
 return`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, sans-serif"><rect width="${W}" height="${H}" fill="${bg}"/>${T(60,54,label,{c:ink,s:28})}${body}</svg>`}
CF.svg=svgOf;
function picture(d,label){const svg=svgOf(d,label);if(!svg)return Promise.resolve("");
 return new Promise(res=>{const img=new Image();img.onload=()=>{try{const c=document.createElement("canvas");c.width=img.width;c.height=img.height;c.getContext("2d").drawImage(img,0,0);res(c.toDataURL("image/png"))}catch(e){res("")}};
  img.onerror=()=>res("");img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg)})}

/* ======================================================= the three Stats cards (10-stats.js puts them in) */
const card=(title,body,head)=>`<section class="card span12 m12 oast"><div class="chead"><h3>${esc(title)}</h3>${head?`<div class="oastbar">${head}</div>`:""}</div>${body}</section>`;
const note=t=>`<p class="oastsrc mute">${t}</p>`,none=t=>`<div class="empty">${t}</div>`;
const fail=(title,d)=>card(title,none(esc(d&&d.error||"Not loaded.")));

/* ---------- speech, action, description ---------- */
CF.mixCard=d=>{const T="Speech, action and description";if(!d||d.error)return fail(T,d);
 const r=d.rows||[],more=d.missing>0?`<p class="oastwarn">${plural(d.missing,"chapter")} not counted yet. <button class="pbtn" data-cf-mix="">Count the rest</button></p>`:"";
 const body=r.length?C.line([{name:"speech %",ys:r.map(x=>x.speech)},{name:"action % (estimate)",ys:r.map(x=>x.action)},{name:"description % (estimate)",ys:r.map(x=>x.description)}],{xs:r.map(x=>"Ch "+x.ch),height:200,legend:true})
   +note("Share of each chapter's words. Speech is counted exactly: the words inside double quotes. The rest is split by an estimate: a sentence with a word like was, were, seemed, looked, stood, sat or lay counts as description, every other sentence as action.")
  :none("No chapters up to here. Once chapters are written, each gets a point on these lines.");
 return card(T,more+body)};

/* ---------- two of your own novels ---------- */
const CMP={};   /* per book: the other book's folder */
CF.other=book=>CMP[book]||"";
const vals=(rows,k)=>rows.some(x=>x[k]!=null);
function pair(a,b,key,field,label,head,unit){const xs=[...new Set([...a.rows,...b.rows].map(r=>r[key]))].sort((x,y)=>x-y);
 const at=rows=>{const m=new Map(rows.map(r=>[r[key],r]));return xs.map(x=>{const r=m.get(x),v=r?r[field]:null;return v==null?null:unit===100?Math.round(v*1000)/10:v})};
 return`<h4 class="oasth">${esc(head)}</h4>`+C.line([{name:a.name,ys:at(a.rows)},{name:b.name,ys:at(b.rows)}],{xs:xs.map(x=>label+x),height:160,legend:true})}
CF.compareCard=(d,n)=>{const T="Side by side with another of your novels";if(!d||d.error)return fail(T,d);
 const others=d.others||[];if(!others.length)return card(T,none("This needs a second novel of your own. Add one, log reader numbers for both, and the same charts for the two appear here."));
 const pick=`<label class="cf-lab">Compare with <select data-cf-cmp="" aria-label="Compare with another novel"><option value="">nothing</option>${others.map(o=>`<option value="${esc(o.path)}"${o.path===d.other?" selected":""}>${esc(o.label)}</option>`).join("")}</select></label>`;
 if(!d.other||!d.a||!d.b)return card(T,none("Pick a novel to see the two side by side: the same chart at the same chapter number, or at the same number of days since publishing."),pick);
 const books=[d.a,d.b],empty=books.filter(x=>!x.chapters.length&&!x.age.length);
 if(empty.length)return card(T,none(`${esc(empty.map(x=>x.title).join(" and "))} ${empty.length>1?"have":"has"} no reader numbers yet. Log or import numbers on this screen for that novel first.`),pick);
 const name=[d.a.title,d.b.title===d.a.title?d.b.title+" (2)":d.b.title];
 const side=(k,i)=>({name:name[i],rows:k==="chapters"?books[i].chapters.filter(r=>r.ch<=n):books[i].age});
 let out="";
 const A=side("chapters",0),B=side("chapters",1);
 for(const [f,h,u] of[["views","Views by chapter number"],["retention","Kept from the chapter before, %",100],["per100","Comments per 100 views"],["follows","Follows by chapter number"]])
  if(vals(A.rows,f)&&vals(B.rows,f))out+=pair(A,B,"ch",f,"Ch ",h,u);
 const E=side("age",0),F=side("age",1);
 for(const [f,h] of[["views","Total views by days since publishing"],["followers","Followers by days since publishing"]])
  if(vals(E.rows,f)&&vals(F.rows,f))out+=pair(E,F,"age",f,"Day ",h);
 return card(T,out||none("The two have no number in common yet: the same chapter numbers logged for both, or daily readings for both, are needed."),pick)};

/* ---------- reader polls ---------- */
let POLLS={book:"",items:[]};
CF.pollsCard=d=>{const T="Reader polls";if(!d||d.error)return fail(T,d);POLLS={book:OA.cur(),items:d.items||[]};
 const list=POLLS.items.slice(0,200).map((p,i)=>{const sum=p.options.reduce((a,o)=>a+o.count,0),top=Math.max(0,...p.options.map(o=>o.count));
  return`<div class="cf-poll"><div class="cf-ph"><b>${esc(p.question)}</b><span class="chip">${p.open?"Open":"Closed"}</span><span class="mute">${[p.where,p.date,plural(sum,"vote")].filter(Boolean).map(esc).join(" &middot; ")}</span><span class="cf-pb"><button class="pbtn" data-cf-pedit="${i}">Edit</button><button class="pbtn" data-cf-pdel="${i}">Delete</button></span></div>
   ${p.options.map(o=>`<div class="cf-opt"><span class="cf-ot">${esc(o.text)}</span><span class="cf-bar"><i style="width:${top?o.count/top*100:0}%"></i></span><b>${o.count}</b><span class="mute">${sum?Math.round(o.count/sum*100)+"%":"-"}</span></div>`).join("")}
   ${p.decided?`<p class="cf-dec"><span class="mute">Decided:</span> ${esc(p.decided)}</p>`:""}</div>`}).join("");
 return card(T,list||none("No polls yet. When you ask your readers something, add it here with the options and the counts, and write down what you decided."),`<button class="pbtn" data-cf-pnew="">New poll</button>`)};
function editPoll(p){const book=POLLS.book;p=p||{question:"",where:"",date:new Date().toLocaleDateString("en-CA"),options:[{text:"",count:""},{text:"",count:""}],decided:"",open:true};
 const row=o=>`<div class="cf-orow"><input type="text" class="cf-oin" maxlength="200" placeholder="Option" aria-label="Option" value="${esc(o.text)}"><input type="number" class="cf-cin" min="0" step="1" placeholder="Votes" aria-label="Votes" value="${esc(o.count===""?"":o.count)}"></div>`;
 const m=OA.modal(`<div class="cf-form"><label>Question<input type="text" id="cf-q" maxlength="500" value="${esc(p.question)}"></label>
  <div class="cf-two"><label>Where you asked<input type="text" id="cf-w" maxlength="120" placeholder="Author note, Discord" value="${esc(p.where)}"></label><label>Date<input type="date" id="cf-d" value="${esc(p.date)}"></label></div>
  <div id="cf-opts">${p.options.map(row).join("")}</div><div class="pbrow"><button type="button" class="pbtn" id="cf-add">Add option</button></div>
  <label>What you decided<textarea id="cf-dec" rows="3" maxlength="1000">${esc(p.decided)}</textarea></label>
  <label class="cf-chk"><input type="checkbox" id="cf-open"${p.open?" checked":""}> Still open</label>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri" id="cf-ok">Save poll</button></div></div>`,{title:p.id?"Edit poll":"New poll",wide:true,sticky:true});
 const $q=s=>m.el.querySelector(s);
 $q("#cf-add").onclick=()=>{const box=$q("#cf-opts");if(box.children.length<20){box.insertAdjacentHTML("beforeend",row({text:"",count:""}));box.lastElementChild.querySelector("input").focus()}};
 $q("#cf-ok").onclick=async()=>{const b=$q("#cf-ok");b.disabled=true;b.textContent="Saving…";
  const options=[...m.el.querySelectorAll(".cf-orow")].map(r=>({text:r.querySelector(".cf-oin").value,count:r.querySelector(".cf-cin").value}));
  const r=await OA.call("comfort.poll_save",{book,poll:{id:p.id||"",question:$q("#cf-q").value,where:$q("#cf-w").value,date:$q("#cf-d").value,options,decided:$q("#cf-dec").value,open:$q("#cf-open").checked}});
  if(r.error){OA.toast("Not saved: "+r.error,"error");b.disabled=false;b.textContent="Save poll";return}
  m.close(null);OA.invalidate("Feedback")}}
main.addEventListener("click",async e=>{const t=e.target.closest&&e.target.closest("[data-cf-pnew],[data-cf-pedit],[data-cf-pdel],[data-cf-mix]");if(!t)return;
 const x=t.dataset;
 if(x.cfPnew!=null)editPoll(null);
 else if(x.cfPedit!=null)editPoll(POLLS.items[+x.cfPedit]);
 else if(x.cfPdel!=null){const p=POLLS.items[+x.cfPdel];if(!p||!await OA.confirm(`Delete the poll "${p.question}"?`,{ok:"Delete",danger:true}))return;
  const r=await OA.call("comfort.poll_delete",{book:POLLS.book,id:p.id});if(r.error)OA.toast("Not deleted: "+r.error,"error");OA.invalidate("Feedback")}
 else{t.disabled=true;t.textContent="Counting…";const r=await OA.call("comfort.mix",{book:OA.cur(),seconds:30});
  if(r.error)OA.toast(r.error,"error");else OA.toast(r.missing?`${r.missing} still left; press again`:"Every chapter counted","ok");OA.invalidate("Writing")}});
main.addEventListener("change",e=>{const s=e.target.closest&&e.target.closest("[data-cf-cmp]");if(!s)return;CMP[OA.cur()]=s.value;OA.invalidate("Readers")});

/* ======================================================= saved filters
   One control beside the search box, shown on the four story lists. Threads also gets "older than". */
const SF_VIEWS=["Threads","Characters","Chapters","Problems"];
const SF={book:null,items:[],older:0};
const open_=(t,n)=>{const s=threadState(t,n);return s!=null&&!CLOSED.has(s)};
const oldThreads=views.Threads;
if(oldThreads)views.Threads=function(n){if(!SF.older||!D)return oldThreads.apply(this,arguments);
 const all=D.threads,old=all.filter(t=>open_(t,n)&&n-t.planted>SF.older);
 if(!old.length)return`<div class="empty">No open thread is older than ${plural(SF.older,"chapter")} here. Lower the number beside the search box.</div>`;
 D.threads=old;
 try{return oldThreads.apply(this,arguments)}finally{D.threads=all}};
let BAR=null;
function bar(){if(BAR)return BAR;const row=document.querySelector("#explore .xrow");if(!row)return null;
 const el=document.createElement("span");el.className="cf-sf";el.hidden=true;
 el.innerHTML='<label class="cf-old" hidden>Open over <input type="number" id="cfOlder" min="0" max="100000" step="1" aria-label="Show open threads older than this many chapters" title="Show only open threads older than this many chapters (0 shows all)"> ch.</label><select id="cfPick" aria-label="Saved filters" title="Saved filters"></select>';
 row.insertBefore(el,row.querySelector("kbd"));
 el.querySelector("#cfOlder").oninput=e=>{SF.older=Math.max(0,Math.floor(+e.target.value)||0);render()};
 el.querySelector("#cfPick").onchange=e=>{const v=e.target.value;e.target.value="";pick(v)};
 return BAR=el}
function options(){const s=BAR.querySelector("#cfPick"),mine=SF.items.filter(f=>f.view===OA.tab());
 const html='<option value="">Saved filters</option>'+mine.map(f=>`<option value="f:${esc(f.id)}">${esc(f.name)}</option>`).join("")
  +'<option value="save">Save this filter…</option>'+(mine.length?'<option value="drop">Remove a saved filter…</option>':"");
 if(s.dataset.h!==html){s.dataset.h=html;s.innerHTML=html;s.value=""}}
async function load(book){const r=await OA.call("comfort.filters",{book});if(SF.book!==book)return;SF.items=r.items||[];if(BAR&&!BAR.hidden)options()}
function sync(){const el=bar();if(!el)return;const book=OA.cur(),on=!!D&&SF_VIEWS.includes(OA.tab());
 if(SF.book!==book){SF.book=book;SF.items=[];if(SF.older){SF.older=0;el.querySelector("#cfOlder").value=""}if(book)load(book)}
 el.hidden=!on;el.querySelector(".cf-old").hidden=OA.tab()!=="Threads";if(on)options()}
const current=()=>{const view=OA.tab(),st=main.querySelector("[data-cn-state].on");
 return{view,q:q.value,older:view==="Threads"?SF.older:0,pstate:view==="Problems"&&st?st.dataset.cnState:""}};
function apply(f){q.value=f.q||"";SF.older=f.older||0;BAR.querySelector("#cfOlder").value=SF.older||"";
 if(f.view==="Problems"&&f.pstate){if(OA.clash)OA.clash.off();const b=main.querySelector(`[data-cn-state="${f.pstate}"]`);if(b){b.click();return}}
 render()}
function pick(v){if(v==="save"){const now=current(),book=SF.book;
  const m=OA.modal(`<div class="cf-form"><label>Name<input type="text" id="cf-name" maxlength="60" value="${esc(now.q.slice(0,60))}"></label><p class="note">Keeps what is in the search box${now.view==="Threads"?" and the age limit":now.view==="Problems"?" and the chosen list":""}. The same name replaces the old one.</p><div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri" id="cf-ok">Save</button></div></div>`,{title:"Save this filter"});
  const i=m.el.querySelector("#cf-name"),ok=m.el.querySelector("#cf-ok");
  ok.onclick=async()=>{ok.disabled=true;const r=await OA.call("comfort.filter_save",{book,name:i.value,...now});
   if(r.error){OA.toast("Not saved: "+r.error,"error");ok.disabled=false;return}
   if(SF.book===book){SF.items=r.items;options()}m.close(null);OA.toast("Filter saved","ok")};
  i.onkeydown=e=>{if(e.key==="Enter")ok.click()};i.focus()}
 else if(v==="drop"){const book=SF.book,mine=SF.items.filter(f=>f.view===OA.tab());
  const m=OA.modal(`<div class="oaxlist">${mine.map((f,i)=>`<button class="pbtn" data-cf-drop="${i}">Remove "${esc(f.name)}"</button>`).join("")}</div>`,{title:"Remove a saved filter"});
  m.el.querySelectorAll("[data-cf-drop]").forEach(b=>b.onclick=async()=>{b.disabled=true;const r=await OA.call("comfort.filter_delete",{book,id:mine[+b.dataset.cfDrop].id});
   if(r.error){OA.toast(r.error,"error");return}if(SF.book===book){SF.items=r.items;options()}m.close(null)})}
 else if(v.startsWith("f:")){const f=SF.items.find(x=>x.id===v.slice(2));if(f)apply(f)}}
CF.sf=SF;

const _after=after;
after=function(){_after.apply(this,arguments);hook(main);sync()};
})();
