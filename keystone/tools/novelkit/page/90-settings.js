/* Settings view (gear at the right of the tabs): theme, text size, default book, daily word goal, reminder fields,
   module load errors, version history (diff and undoable restore) and a short backups card (91-safety.js has the rest). Actions: features/settings.py. */
(function(){
"use strict";
const esc=OA.esc,DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const kb=n=>n<1024?n+" B":n<1048576?(n/1024).toFixed(1)+" KB":(n/1048576).toFixed(1)+" MB";

async function load(){
 const [s,f,b,pe,be]=await Promise.all([OA.call("settings.get"),OA.call("history.files"),OA.call("backup.list"),OA.call("settings.errors"),OA.call("beta.info")]);
 if(s.error)return{error:s.error};
 return{s,files:f.files||[],filesError:f.error||null,backups:b.backups||[],backupError:b.error||null,pyErrors:pe.errors||[],beta:be&&!be.error?be:{}}}

/* reminder changes run one after the other, each on top of the one before, so two quick clicks both count */
let chain=Promise.resolve();
const saveRem=(change,quiet)=>chain=chain.catch(()=>{}).then(()=>{const d=OA.data("Settings"),r=d&&d.s&&d.s.settings.reminder||{};return save({reminder:{...r,...change(r)}},quiet)});
async function save(values,quiet){const r=await OA.call("settings.set",{values});
 if(r.error){OA.toast("Not saved: "+r.error,"error");return null}
 const d=OA.data("Settings");if(d&&d.s)d.s.settings=r.settings;OA.applySettings(r.settings,d&&d.s?d.s.env_theme:null);if(!quiet)OA.toast("Saved","ok");return r.settings}

function card(title,body,span){return`<section class="card span${span||6} m12"><div class="chead"><h3>${esc(title)}</h3></div>${body}</section>`}
function row(label,ctl,hint){return`<div class="oasrow"><div><div class="oaslab">${esc(label)}</div>${hint?`<div class="mute oashint">${hint}</div>`:""}</div><div class="oasctl">${ctl}</div></div>`}

const noDay=r=>r&&r.on&&!(r.days||[]).length?"Pick at least one day, or the reminder never shows.":"";
/* tabs card: every group that has a second row; hidden views stay reachable from the search box and the shortcuts */
const EYE=lu("eye",15),EYEOFF=lu("eyeoff",15);
function tabsCard(s){const t=s.tabs||{},h=t.hidden||[];
 const gs=OA.groups().filter(g=>g!=="Settings"&&OA.leaves(g).length>1);
 const body=gs.map(g=>{const l=OA.leaves(g),left=l.filter(x=>!h.includes(x)).length;
  return`<div class="oatg"><h4 class="oaslab">${esc(g)}</h4>${l.map((x,i)=>{const off=h.includes(x),last=!off&&left<2;
   return`<div class="oatrow${off?" off":""}"><span class="oatn">${esc(x)}</span><button class="pbtn oatb" data-oat-eye="${esc(x)}" data-oat-g="${esc(g)}" aria-pressed="${!off}" title="${off?"Show "+esc(x):last?"A group keeps at least one tab":"Hide "+esc(x)}"${last?" disabled":""}>${off?EYEOFF:EYE}</svg></button><button class="pbtn oatb" data-oat-up="${esc(x)}" data-oat-g="${esc(g)}" title="Move ${esc(x)} up"${i?"":" disabled"}>${lu("up")}</button><button class="pbtn oatb" data-oat-down="${esc(x)}" data-oat-g="${esc(g)}" title="Move ${esc(x)} down"${i<l.length-1?"":" disabled"}>${lu("below")}</button></div>`}).join("")}</div>`}).join("");
 return`<p class="note">A hidden tab leaves the second row. You can still open it from the search box (type its name) or with its shortcut.</p><div class="oatgrid">${body}</div><div class="pbrow" style="margin-top:12px"><button class="pbtn" id="oatAll"${h.length||Object.keys(t.order||{}).length?"":" disabled"}>Show all again</button></div>`}
let tabChain=Promise.resolve();
/* each change builds on the one before, so two quick clicks both count */
const saveTabs=change=>tabChain=tabChain.catch(()=>{}).then(async()=>{const t=OA.settings&&OA.settings.tabs||{},next=change({hidden:[...(t.hidden||[])],order:{...(t.order||{})}});
 if(await save({tabs:next},true)){OA.invalidate("Settings")}});
function tabsAfter(root){
 root.querySelectorAll("[data-oat-eye]").forEach(b=>b.onclick=()=>saveTabs(t=>{const n=b.dataset.oatEye,i=t.hidden.indexOf(n);
  if(i>=0)t.hidden.splice(i,1);else if(OA.leaves(b.dataset.oatG).filter(x=>!t.hidden.includes(x)).length>1)t.hidden.push(n);return t}));
 const move=(b,n,by)=>saveTabs(t=>{const g=b.dataset.oatG,l=OA.leaves(g),i=l.indexOf(n),j=i+by;if(i<0||j<0||j>=l.length)return t;[l[i],l[j]]=[l[j],l[i]];t.order[g]=l;return t});
 root.querySelectorAll("[data-oat-up]").forEach(b=>b.onclick=()=>move(b,b.dataset.oatUp,-1));
 root.querySelectorAll("[data-oat-down]").forEach(b=>b.onclick=()=>move(b,b.dataset.oatDown,1));
 const all=root.querySelector("#oatAll");if(all)all.onclick=()=>saveTabs(()=>({hidden:[],order:{}}))}

function render(n,d){
 const s=d.s.settings,env=d.s.env_theme,r=s.reminder||{};
 const look=row("Theme",`<div class="seg2" id="oasTheme">${["dark","light"].map(t=>`<button data-oas-theme="${t}" class="${s.theme===t?"on":""}">${t==="dark"?"Dark":"Light"}</button>`).join("")}</div>`,
   env?`<code>OVERARCH_THEME=${esc(env)}</code> is set, so the app uses the ${esc(env)} theme whatever you pick here.`:"Dark is the default.")
  +row("Strong contrast",`<button class="gsw2 ${s.contrast?"on":""}" id="oasHc" role="switch" aria-checked="${!!s.contrast}" title="Strong contrast"></button>`,"Brighter text and clearer lines, in the dark and the light theme.")
  +row("Text size",`<input type="range" id="oasSize" aria-label="Text size" min="80" max="140" step="5" value="${+s.text_size||100}"><b id="oasSizeV" class="oasval">${+s.text_size||100}%</b>`,"Pages and the reader. The graph keeps its own size.");
 const books=d.s.books||[];
 const write=row("Default book",`<select id="oasBook" aria-label="Default book"><option value="">Last used (books/.current)</option>${books.map(b=>`<option value="${esc(b.slug)}" ${b.slug===s.default_book?"selected":""}>${esc(b.label)}</option>`).join("")}</select>`,"Opens first when the app starts.")
  +row("Daily word goal",`<input type="number" id="oasGoal" aria-label="Daily word goal" min="0" max="100000" step="50" value="${+s.daily_goal||0}"><span class="mute">words</span>`,"0 means no goal. Today and Stats use it.");
 const rem=row("Reminder",`<button class="gsw2 ${r.on?"on":""}" id="oasRemOn" role="switch" aria-checked="${!!r.on}" title="Reminder on or off"></button>`,"Only while the app is open. Nothing runs at startup or in the background.")
  +row("Time",`<input type="time" id="oasRemTime" aria-label="Reminder time" value="${esc(r.time||"20:00")}">`)
  +row("Text",`<input type="text" id="oasRemText" aria-label="Reminder text" maxlength="200" value="${esc(r.text||"")}">`)
  +row("Days",`<div class="seg2" id="oasRemDays">${DAYS.map((x,i)=>`<button data-oas-day="${i}" class="${(r.days||[]).includes(i)?"on":""}">${x}</button>`).join("")}</div>`,`<span id="oasRemNo">${noDay(r)}</span>`);
 const errs=OA.errors(),pe=d.pyErrors.filter(e=>!errs.some(x=>x.module==="features/"+e.module+".py"));
 const allErr=[...errs,...pe.map(e=>({module:"features/"+e.module+".py",error:e.error}))];
 const mods=OA.views().filter(v=>!v.builtin).reduce((a,v)=>{(a[v.module]=a[v.module]||[]).push(v.name);return a},{});
 const modBody=(allErr.length?`<p class="mute" style="margin:0 0 10px">These parts were skipped. Everything else still works.</p>`+allErr.map(e=>`<div class="oaerr"><b>${esc(e.module)}</b>${e.runtime?' <span class="mute">(while running)</span>':""}<div class="mute">${esc(e.error)}</div></div>`).join("")
  :'<p class="mute" style="margin:0">Every module loaded.</p>')
  +(Object.keys(mods).length?`<div class="oamods">${Object.entries(mods).map(([m,vs])=>`<div><code>${esc(m)}</code> <span class="mute">${esc(vs.join(", "))}</span></div>`).join("")}</div>`:"");
 const be=d.beta||{},when=be.built?`Built ${esc(OA.when(be.built))}.`:"";
 const beta=be.here?row("This is the beta",'<span class="pill">Beta</span>',`${when} ${esc(be.note||"")} You're using copies of your books: nothing you change here is kept.`)
  :row("Newest version",`<button class="pbtn" id="oasBeta" ${be.available?"":"disabled"}>Open beta build</button>`,
   be.available?`${when} ${esc(be.note||"")}`:"There is no beta build right now.")
  +(be.available?'<p class="note oasbeta">Not finished, so expect rough edges. It opens in its own window with fresh copies of your books. Changes you make there are not kept, and it can\'t start research or Claude jobs.</p>':"");
 const files=d.files;
 const hist=(d.filesError?`<p class="mute">${esc(d.filesError)}</p>`:"")+(files.length?`<p class="note">Every file the app changes keeps its old versions here. Restoring is safe: the text it replaces is kept as a version too.</p><div class="sheet"><table><tr><th>Book</th><th>File</th><th>Versions</th><th>Last change</th></tr>${files.slice(0,300).map((f,i)=>`<tr class="oasfile" data-oas-file="${i}" data-oakey><td>${esc(f.slug)}</td><td><code>${esc(f.rel)}</code></td><td>${f.versions}</td><td class="mute">${esc(OA.when(f.last))}</td></tr>`).join("")}</table></div>${files.length>300?`<p class="mute">First 300 of ${files.length} files.</p>`:""}`
  :'<div class="empty">No saved versions yet. When the app changes a chapter, card or plan, the old text appears here and can be put back.</div>');
 const last=d.backups.find(x=>x.kind!=="other");
 const bk=(d.backupError?`<p class="mute">${esc(d.backupError)}</p>`:"")+`<p class="note">Once a day, when it starts, the app zips your novels, its own app data (notes, settings, version history) and the <code>ideas</code> folder.</p>`
  +row("Last backup",`<b class="oasval" id="oasLast">${last?esc(OA.when(last.at)):"Never"}</b>`)
  +`<div class="pbrow" style="margin-top:12px"><button class="pbtn" id="oasBackup">Back up now</button> <button class="pbtn" id="oasRestore">Restore, checkpoints and second drive</button></div>`;
 return`<div class="ov oaset">${card("Look",look)}${card("Writing",write)}${card("Tabs",tabsCard(s),12)}${card("Reminder",rem)}${card("Beta build",beta)}${card("Modules",modBody)}${card("Version history",hist,12)}${card("Backups",bk,12)}</div>`}

function diffHtml(r){if(r.error)return`<p class="mute">${esc(r.error)}</p>`;if(!r.lines.length)return'<p class="mute">No differences: this version matches the file as it is now.</p>';
 return`<p class="mute" style="margin:0 0 8px">${plural(r.added,"line")} added and ${r.removed} removed since this version${r.cut?" (long diff cut)":""}.</p><pre class="oadiff">${r.lines.map(l=>`<span class="${l.startsWith("@@")?"h":l.startsWith("+")&&!l.startsWith("+++")?"a":l.startsWith("-")&&!l.startsWith("---")?"d":""}">${esc(l)}</span>`).join("\n")}</pre>`}

async function openFile(f){
 const r=await OA.call("history.versions",{path:f.path});if(r.error){OA.toast(r.error,"error");return}
 const m=OA.modal(`<p class="mute" style="margin:0 0 10px"><code>${esc(f.path)}</code></p>${r.versions.map(v=>`<div class="oasver"><div><b>${esc(OA.when(v.at,true))}</b> <span class="mute">${esc(v.reason||"")} &middot; ${kb(v.size)}</span></div><div><button class="pbtn" data-oas-diff="${esc(v.id)}">Show changes</button> <button class="pbtn" data-oas-restore="${esc(v.id)}">Restore</button></div></div>`).join("")||'<div class="empty">No versions.</div>'}`,{title:f.rel,wide:true});
 const at=id=>{const v=r.versions.find(x=>x.id===id);return v&&OA.when(v.at,true)||id};
 m.el.addEventListener("click",async e=>{const df=e.target.closest("[data-oas-diff]"),rs=e.target.closest("[data-oas-restore]");
  if(df){const x=await OA.call("history.diff",{path:f.path,id:df.dataset.oasDiff});OA.modal(diffHtml(x),{title:"Changes since "+at(df.dataset.oasDiff),wide:true})}
  if(rs){const id=rs.dataset.oasRestore;if(!await OA.confirm(`Put back the version from ${at(id)}? The current text is kept as a version, so you can undo this.`,{ok:"Restore"}))return;
   const x=await OA.call("history.restore",{path:f.path,id});if(x.error){OA.toast("Not restored: "+x.error,"error");return}
   OA.undoToast("Restored. The text it replaced is saved as a version.",{files:[{path:f.path,version:x.version,stamp:x.stamp}]});m.close(null);OA.invalidate("Settings");if(OA.book()){OA.invalidate();const rf=document.getElementById("refresh");if(rf)rf.click()}}})}

function after(root,n,d){if(!d||!d.s)return;
 tabsAfter(root);
 root.querySelectorAll("[data-oas-theme]").forEach(b=>b.onclick=async()=>{const st=await save({theme:b.dataset.oasTheme},true);if(st)OA.invalidate("Settings")});
 const hc=root.querySelector("#oasHc");if(hc)hc.onclick=async()=>{const want=!hc.classList.contains("on");hc.disabled=true;const st=await save({contrast:want},true);hc.disabled=false;
  if(st){hc.classList.toggle("on",st.contrast);hc.setAttribute("aria-checked",st.contrast)}};
 const sz=root.querySelector("#oasSize");if(sz){pf(sz);sz.oninput=()=>{pf(sz);root.querySelector("#oasSizeV").textContent=sz.value+"%";document.documentElement.style.setProperty("--oa-zoom",String(sz.value/100))};sz.onchange=()=>save({text_size:+sz.value},true)}
 const bk=root.querySelector("#oasBook");if(bk)bk.onchange=()=>save({default_book:bk.value});
 const g=root.querySelector("#oasGoal");if(g)g.onchange=()=>{const v=Math.max(0,Math.min(100000,Math.round(+g.value||0)));g.value=v;OA.forget("oasGoal");save({daily_goal:v})};
 const days=st=>{const e=root.querySelector("#oasRemNo");if(e)e.textContent=noDay(st.reminder)};
 const on=root.querySelector("#oasRemOn");if(on)on.onclick=async()=>{const st=await saveRem(r=>({on:!r.on}));if(st){on.classList.toggle("on",st.reminder.on);on.setAttribute("aria-checked",st.reminder.on);days(st)}};
 const tm=root.querySelector("#oasRemTime");if(tm)tm.onchange=async()=>{const old=()=>{OA.forget("oasRemTime");tm.value=(OA.settings&&OA.settings.reminder||{}).time||"20:00"};
  if(!tm.value){old();OA.toast("The reminder needs a time, so the old one stays","warn");return}if(!await saveRem(()=>({time:tm.value})))old()};
 const tx=root.querySelector("#oasRemText");if(tx)tx.onchange=()=>saveRem(()=>({text:tx.value}));
 root.querySelectorAll("[data-oas-day]").forEach(b=>b.onclick=async()=>{const i=+b.dataset.oasDay;
  const st=await saveRem(r=>{const ds=new Set(r.days||[]);ds.has(i)?ds.delete(i):ds.add(i);return{days:[...ds]}},true);if(st){b.classList.toggle("on",st.reminder.days.includes(i));days(st)}});
 root.querySelectorAll("[data-oas-file]").forEach(tr=>tr.onclick=()=>openFile(d.files[+tr.dataset.oasFile]));
 const bt=root.querySelector("#oasBeta");if(bt)bt.onclick=async()=>{bt.disabled=true;bt.textContent="Opening…";const r=await OA.call("beta.open");
  if(r.error)OA.toast(r.error,"warn");else OA.toast("The beta is opening in its own window","ok");
  setTimeout(()=>{bt.disabled=false;bt.textContent="Open beta build"},r.error?0:3000)};
 const bb=root.querySelector("#oasBackup");if(bb)bb.onclick=async()=>{bb.disabled=true;bb.textContent="Backing up…";const r=await OA.call("backup.now");
  if(r.error)OA.toast("Backup failed: "+r.error,"error");else{const c=r.copy&&!r.copy.ok?r.copy.message:"";OA.toast(r.made?"Backed up "+plural(+r.files,"file")+(r.note?". "+r.note:"")+(c?" "+c:""):"Nothing backed up: "+(r.why||""),r.made&&!r.note&&!c?"ok":"warn")}OA.invalidate("Settings");OA.invalidate("Backups")};
 const rs=root.querySelector("#oasRestore");if(rs)rs.onclick=()=>OA.go("Backups")}

OA.view({name:"Settings",group:"Settings",global:true,order:0,load,render,after});
})();
