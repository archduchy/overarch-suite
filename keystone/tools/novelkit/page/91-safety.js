/* Backups view (in the Settings group): backups, restore test, restoring a novel, named checkpoints, the second drive,
   the rescue copy of unsaved editor text, and moving to a new PC. Actions: features/safety.py. */
(function(){
"use strict";
const esc=OA.esc,when=t=>esc(OA.when(t)),kb=n=>n<1024?n+" B":n<1048576?(n/1024).toFixed(1)+" KB":(n/1048576).toFixed(1)+" MB";
const S={slug:""};   /* the novel picked for checkpoints */
const WHAT={changed:"Changed",only_backup:"Only in the backup",only_now:"Only there now"};
const slugOf=p=>String(p||"").split(/[\\/]/).pop();
const say=(n,w)=>n+" "+w+(n===1?"":"s");
function diffHtml(r){if(r.error)return`<p class="mute">${esc(r.error)}</p>`;if(r.binary)return'<p class="mute">This is not a text file, so its changes can\'t be shown.</p>';
 if(!r.lines.length)return'<p class="mute">No differences.</p>';
 return`<p class="mute" style="margin:0 0 8px">Lines with - are on the first side, lines with + on the second.${r.cut?" Long diff cut.":""}</p><pre class="oadiff">${r.lines.map(l=>`<span class="${l.startsWith("@@")?"h":l.startsWith("+")&&!l.startsWith("+++")?"a":l.startsWith("-")&&!l.startsWith("---")?"d":""}">${esc(l)}</span>`).join("\n")}</pre>`}
/* one long action: the button is off and says what it is doing */
async function busy(btn,label,fn){if(btn.disabled)return;const was=btn.textContent;btn.disabled=true;btn.textContent=label;
 try{return await fn()}finally{btn.disabled=false;btn.textContent=was}}
const fail=r=>{if(r&&r.error){OA.toast(r.error,"error");return true}return false};
const redraw=()=>{OA.invalidate("Backups");OA.invalidate("Settings")};
async function reread(){OA.invalidate();if(OA.reload)await OA.reload()}

async function load(){const r=await OA.call("safety.overview");return r}

function testHtml(t){if(!t)return'<p class="mute">Not tested yet.</p>';
 const head=`<p class="oasfres ${t.ok?"good":"bad"}"><b>${t.ok?"Passed":"Failed"}</b> <span class="mute">${esc(t.zip)}, tested ${when(t.at)}</span></p>`+(t.error?`<p class="note">${esc(t.error)}</p>`:"");
 const rows=(t.novels||[]).map(x=>`<tr><td>${esc(x.title)}</td><td>${x.loads?"Loads":"Does not load"}</td><td>${+x.chapters}</td><td>${+x.facts}</td><td>${+x.cards}</td></tr>`+((x.problems||[]).length?`<tr><td colspan="5" class="mute">${x.problems.map(esc).join("<br>")}</td></tr>`:"")).join("");
 const a=t.appdata||{};
 return head+(rows?`<div class="sheet"><table><tr><th>Novel</th><th></th><th>Chapters</th><th>Facts</th><th>Cards</th></tr>${rows}</table></div>`:"")
  +(a.files?`<p class="mute">App data: ${a.bad_count?say(a.bad_count,"file")+" can't be read: "+a.bad.map(esc).join(", "):say(a.files,"file")+" read fine."}</p>`:'<p class="mute">This backup holds no app data files.</p>')}

function render(n,d){
 if(d.error)return"";
 const card=(t,b,span)=>`<section class="card span${span||12} m12"><div class="chead"><h3>${esc(t)}</h3></div>${b}</section>`;
 const list=d.backups.slice(0,30).map(b=>`<div class="oasfrow"><span>${esc(b.name)}${b.kind==="manual"?' <span class="pill">manual</span>':""} <span class="mute">${when(b.at)} &middot; ${kb(b.size)}</span></span>
  <span class="oasfbtns"><button class="pbtn" data-sf-open="${esc(b.name)}">Restore</button> <button class="pbtn" data-sf-test="${esc(b.name)}">Test</button></span></div>`).join("");
 const backups=`<p class="note">Once a day, when it starts, the app zips your novels, its app data and the <code>ideas</code> folder into <code>${esc(d.folder)}</code>. It keeps every backup from the last ${+d.keep} days that have one, plus the ${+d.keep_manual} newest made with Back up now. Zips it did not make are never deleted.</p>
  <p><button class="pbtn pri" id="sfNow">Back up now</button></p>${list||'<div class="empty">No backups yet. Press Back up now to make the first one.</div>'}${d.backups.length>30?`<p class="mute">Newest 30 of ${d.backups.length} backups.</p>`:""}`;
 const test=`<p class="note">Unpacks a backup into a temporary folder, loads every novel from it and removes the folder again. Nothing of yours changes.</p><p><button class="pbtn" id="sfTestNew">Test the newest backup</button></p>${testHtml(d.test)}`;
 const c=d.copy||{},last=c.last;
 const drive=`<p class="note">Pick a folder on another drive. After each backup the new zip and your newest checkpoints are copied there. Copies older than the last ${+d.keep} backup days are removed from it; other files are left alone.</p>
  <p class="oasfbtns"><input type="text" id="sfFolder" aria-label="Second drive folder" placeholder="E:\\Keystone backups" value="${esc(c.folder)}"><button class="pbtn" id="sfPick">Choose folder</button><button class="pbtn" id="sfUse">Use this folder</button>${c.folder?'<button class="pbtn" id="sfOff">Turn off</button>':""}</p>
  ${!c.folder?'<p class="mute">Off.</p>':last?`<p class="oasfres ${last.ok?"good":"bad"}"><b>${last.ok?"Last copy worked":"Last copy failed"}</b> <span class="mute">${when(last.at)}</span></p><p class="mute">${esc(last.message)}</p>`:'<p class="mute">On. The first copy goes with the next backup.</p>'}`;
 if(!d.novels.some(x=>x.slug===S.slug)){const now=slugOf(OA.cur());S.slug=d.novels.some(x=>x.slug===now)?now:d.novels.length?d.novels[0].slug:""}
 const cps=d.checkpoints[S.slug]||[];
 const points=d.novels.length?`<p class="note">A checkpoint is a named copy of one novel. The daily clean-up never removes it.</p>
  <p class="oasfbtns"><select id="sfNovel" aria-label="Novel">${d.novels.map(x=>`<option value="${esc(x.slug)}" ${x.slug===S.slug?"selected":""}>${esc(x.label)}</option>`).join("")}</select>
  <input type="text" id="sfName" aria-label="Checkpoint name" maxlength="80" placeholder="Before the big rewrite"><button class="pbtn pri" id="sfSave">Save a checkpoint</button></p>
  ${cps.map(x=>`<div class="oasfrow"><span>${esc(x.name)} <span class="mute">${when(x.at)} &middot; ${say(+(x.counts.chapters||0),"chapter")} &middot; ${kb(x.size)}</span></span>
   <span class="oasfbtns" data-sf-cp="${esc(x.id)}"><button class="pbtn" data-a="cmp">Compare and put back</button><button class="pbtn" data-a="copy">Open as a copy</button><button class="pbtn" data-a="ren">Rename</button><button class="pbtn" data-a="del">Delete</button></span></div>`).join("")||'<div class="empty">No checkpoints for this novel yet. Name one above to save the novel as it is now.</div>'}`
  :'<div class="empty">No novels of your own yet. Checkpoints of a novel appear here.</div>';
 const move=`<p class="note">On the old PC, make a moving file: one zip with your novels, lists, settings, idea files and version history. Bring it in on the new PC. Checkpoints and older backups are not in it.</p>
  <p class="oasfbtns"><input type="text" id="sfMoveTo" class="oasfpath" aria-label="Folder for the moving file" placeholder="E:\\"><button class="pbtn" id="sfMoveDir">Choose folder</button><button class="pbtn pri" id="sfMoveMake">Make a moving file</button></p>
  <p class="note">Checking a file changes nothing. You see what is new, the same and different, and choose, before anything is written.</p>
  <p class="oasfbtns"><input type="text" id="sfMoveFrom" class="oasfpath" aria-label="Moving file to bring in" placeholder="E:\\keystone-move-2026-12-22.zip"><button class="pbtn" id="sfMoveFile">Choose file</button><button class="pbtn" id="sfMoveCheck">Bring in a moving file</button></p>`;
 return`<div class="ov oaset oasafe">${card("Backups",backups)}${card("Restore test",test,6)}${card("Second drive",drive,6)}${card("Checkpoints",points)}${card("Move to a new PC",move)}</div>`}

/* ---------- move to a new PC ---------- */
const STATE={new:"New",same:"The same",different:"Different"};
const PICK={add:"Add it",skip:"Leave it out",mine:"Keep mine",theirs:"Take the file's",copy:"Add the file's as a copy",keep:"Keep mine",take:"Take the file's"};
const pickHtml=(attr,id,label,now,ways)=>`<select ${attr}="${esc(id)}" data-oakey="${esc(attr+id)}" aria-label="What to do with ${esc(label)}">${ways.map(w=>`<option value="${w}"${w===now?" selected":""}>${PICK[w]}</option>`).join("")}</select>`;
/* the folder is only worth showing when two novels have the same title */
const named=(all,x)=>esc(x.title)+(all.filter(y=>y.title===x.title).length>1?` <span class="mute">(folder ${esc(x.slug)})</span>`:"");
function moveHtml(r){
 const tally=c=>c?`${say(+(c.chapters||0),"chapter")}, ${say(+(c.cards||0),"card")}`:"";
 const novels=r.novels.map(x=>{const bad=x.problems.length,ways={new:["add","skip"],different:["mine","theirs","copy"]}[x.status];
  return`<tr><td>${named(r.novels,x)}</td><td>${STATE[x.status]}${x.status==="different"?`<br><span class="mute">${say(x.changed,"file")} changed, ${x.added} only in the file, ${x.only} only here</span>`:""}</td><td>${tally(x.counts)}</td><td>${tally(x.counts_here)||"Not here"}</td>
   <td>${bad?`<span class="mute">Can't be brought in: ${x.problems.map(esc).join("; ")}</span>`:ways?pickHtml("data-sf-mn",x.slug,x.title,x.choice,ways):'<span class="mute">Nothing to do</span>'}</td></tr>`}).join("");
 const lists=r.lists.map(x=>`<tr><td>${esc(x.label)}</td><td>${STATE[x.status]}${x.text?`<br><span class="mute">${esc(x.text)}</span>`:""}</td><td>${x.problem?`<span class="mute">Can't be brought in: ${esc(x.problem)}</span>`:x.status==="same"?'<span class="mute">Nothing to do</span>':pickHtml("data-sf-ml",x.id,x.label,x.choice,["keep","take"])}</td></tr>`).join("");
 const left=r.left.map(x=>`<li>${esc(x.why)}${x.count?` <span class="mute">(${say(x.count,"file")}: ${x.files.map(esc).join(", ")}${x.count>x.files.length?", and more":""})</span>`:""}</li>`).join("");
 return`<p class="mute">${esc(r.name)}, made ${when(r.made)}, ${kb(r.size)}. Nothing has been changed yet.</p>
  ${novels?`<div class="sheet oasflist"><table><tr><th>Novel</th><th></th><th>In the file</th><th>Here</th><th>What to do</th></tr>${novels}</table></div><p class="note">Take the file's replaces the files that differ and adds the missing ones. The old text goes into version history, and files that are only here stay.</p>`:'<div class="empty">This file holds no novels.</div>'}
  ${lists?`<div class="sheet"><table><tr><th>Lists and settings</th><th></th><th>What to do</th></tr>${lists}</table></div>`:""}
  ${left?`<details class="oasfleft"><summary>Left out of the file</summary><ul>${left}</ul></details>`:""}
  <p class="note">The phone page, reminders, Claude jobs and the path of the Claude program stay as they are on this PC.</p>
  <div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="sfMoveGo">Bring it in</button></div>`}
const chosen=(el,attr)=>Object.fromEntries([...el.querySelectorAll("["+attr+"]")].map(s=>[s.getAttribute(attr),s.value]));
async function moveIn(btn,r,m){const choices={novels:chosen(m.el,"data-sf-mn"),lists:chosen(m.el,"data-sf-ml")},v=Object.values(choices.novels),n=w=>v.filter(x=>x===w).length,l=Object.values(choices.lists).filter(x=>x==="take").length;
 const parts=[n("add")&&say(n("add"),"novel")+" will be added",n("theirs")&&say(n("theirs"),"novel")+" of yours will change to the file's version",n("copy")&&say(n("copy"),"novel")+" will be added as a copy",l&&say(l,"list")+" or settings will come from the file"].filter(Boolean);
 if(!parts.length){OA.toast("Nothing is chosen, so nothing would change","warn");return}
 if(!await OA.confirm(`${parts.join(", ")}. A full backup is made first. If anything goes wrong, everything is put back as it is now.`,{ok:"Bring it in",danger:n("theirs")+l>0,title:"Bring in this file"}))return;
 const x=await busy(btn,"Backing up, then bringing it in…",()=>OA.call("safety.move_apply",{path:r.file,key:r.key,choices}));if(!x)return;
 if(x.error){OA.modal(`<p>${esc(x.error)}</p>`,{title:"Not brought in"});return}
 m.close(null);OA.undoClear();OA.forget("sfMoveFrom");redraw();
 OA.modal(`<p>${say(x.files,"file")} written${x.versions?`, ${say(x.versions,"old version")} added to version history`:""}.</p>${x.novels.length?`<ul>${x.novels.map(b=>`<li>${named(x.novels,b)}</li>`).join("")}</ul>`:""}<p class="mute">The backup made first: ${esc(x.backup)}. Restore on this screen brings back a novel from it.</p>`,{title:"Brought in"});
 await reread()}
async function moveCheck(btn,path){const r=await busy(btn,"Checking…",()=>OA.call("safety.move_check",{path}));if(!r||fail(r))return;
 const m=OA.modal(moveHtml(r),{title:"Bring in a moving file",wide:true,sticky:true});m.el.querySelector("#sfMoveGo").onclick=e=>moveIn(e.currentTarget,r,m)}
const moveMake=(btn,folder)=>busy(btn,"Making the file…",async()=>{const r=await OA.call("safety.move_make",{folder});if(fail(r))return;OA.forget("sfMoveTo");
 OA.modal(`<p><code>${esc(r.path)}</code></p><p>${say(r.novels,"novel")}, ${say(r.files,"file")}, ${kb(r.size)}. It was read back and is fine.</p>${r.skipped_count?`<p><b>${say(r.skipped_count,"file")} could not be read and ${r.skipped_count===1?"is":"are"} not in it:</b></p><p><code>${r.skipped.map(x=>esc(x.file)).join("<br>")}</code></p>`:""}${r.unsaved?`<p><b>There is unsaved editor text from an earlier session (${+r.unsaved}).</b> It is not in the file. Open it and save it, then make the file again.</p>`:""}<p class="mute">On the new PC: Settings, Backups, Bring in a moving file.</p>`,{title:r.ok?"Moving file made":"Moving file made, with gaps"})});

/* ---------- compare, copy, put back (backups and checkpoints alike) ---------- */
async function pickNovel(kind,id){const r=await OA.call("safety.novels",{kind,id});if(fail(r))return;
 if(!r.novels.length){OA.toast("That backup holds no novels","warn");return}
 if(r.novels.length===1){compare(kind,id,r.novels[0].slug);return}
 const m=OA.modal(`<p class="mute">Which novel?</p>${r.novels.map(x=>`<p><button class="pbtn" data-oaclose="${esc(x.slug)}">${esc(x.title)}</button></p>`).join("")}`,{title:"Restore from "+id});
 const slug=await m.done;if(slug)compare(kind,id,slug)}

async function compare(kind,id,slug){const src={kind,id,slug};const r=await OA.call("safety.compare",src);if(fail(r))return;
 const back=r.count.changed+r.count.only_backup;
 const counts=`<div class="sheet"><table><tr><th></th><th>In the ${kind==="backup"?"backup":"checkpoint"}</th><th>Now</th></tr>${[["Chapters","chapters"],["Facts","facts"],["Cards","cards"],["Files","files"]].map(([l,k])=>`<tr><td>${l}</td><td>${+r.then[k]}</td><td>${+r.now[k]}</td></tr>`).join("")}</table></div>`;
 const rows=r.files.map((f,i)=>`<tr${f.what==="changed"&&f.text?` class="clk" data-sf-diff="${i}" data-oakey`:""}><td><code>${esc(f.rel)}</code></td><td>${WHAT[f.what]}</td></tr>`).join("");
 const m=OA.modal(`${counts}<p>${say(r.count.changed,"file")} changed, ${r.count.only_backup} only in the ${kind==="backup"?"backup":"checkpoint"}, ${r.count.only_now} only there now.</p>
  ${rows?`<p class="note">Click a changed text file to see what differs.</p><div class="sheet oasflist"><table><tr><th>File</th><th></th></tr>${rows}</table></div>${r.total>r.cap?`<p class="mute">First ${r.cap} of ${r.total} files.</p>`:""}`:'<p class="mute">Nothing differs.</p>'}
  ${r.exists&&r.records.changed+r.records.only_backup?`<label class="pbck"><input type="checkbox" id="sfRecords"> Also put back the app's own records (publishing marks, bookmarks, scene bank, word log)</label><p class="note">Left out, they stay as they are now, so a chapter you already published is not offered again.</p>`:""}
  <div class="oabtns"><button class="pbtn" data-sf="copy">Open as a copy</button><button class="pbtn pri oaprimary" data-sf="back" ${back?"":"disabled"}>Put this novel back</button></div>`,{title:slug+", "+r.date,wide:true});
 m.el.addEventListener("click",async e=>{const row=e.target.closest("[data-sf-diff]"),b=e.target.closest("[data-sf]");
  if(row){const f=r.files[+row.dataset.sfDiff],x=await OA.call("safety.diff",{...src,rel:f.rel});OA.modal(diffHtml(x),{title:f.rel+": backup, then now",wide:true})}
  if(b&&b.dataset.sf==="copy")await openCopy(b,src,m);
  if(b&&b.dataset.sf==="back")await putBack(b,src,r,m)})}

async function openCopy(btn,src,m){const r=await busy(btn,"Making the copy…",()=>OA.call("safety.copy_open",src));if(!r||fail(r))return;
 if(m)m.close(null);OA.toast("Opened as a copy: "+r.slug,"ok");redraw();await reread();OA.go("Overview",{book:r.path})}

async function putBack(btn,src,c,m){const box=m.el.querySelector("#sfRecords"),records=!!(box&&box.checked),less=k=>c.count[k]-(c.exists&&!records?c.records[k]:0);
 const changed=less("changed"),lost=less("only_backup"),back=changed+lost;
 if(!back){OA.toast("Only the app's own records differ. Tick the box to put them back too.","warn");return}
 if(!await OA.confirm(`This changes ${say(back,"file")} of ${src.slug}: ${changed} replaced, ${lost} brought back. ${box&&!records?"The app's own records stay as they are. ":""}${c.exists?`A checkpoint called "Before restoring ${c.date}" is saved first. `:""}${c.count.only_now?say(c.count.only_now,"file")+" made since then "+(c.count.only_now===1?"is":"are")+" left alone.":"Files made since then are left alone."}`,{ok:"Put back",danger:true,title:"Put this novel back"}))return;
 const r=await busy(btn,"Putting back…",()=>OA.call("safety.put_back",{...src,records}));if(!r||fail(r))return;
 m.close(null);redraw();
 if(r.ok)OA.undoToast(r.done.length?"Put back "+say(r.done.length,"file"):"Nothing differed, so nothing was changed",{book:r.path,files:r.undo});
 else{const ul=a=>`<p><code>${a.slice(0,300).map(esc).join("<br>")||"none"}</code></p>`;
  OA.modal(`<p>${esc(r.failed)}</p><p><b>Put back (${r.done.length})</b></p>${ul(r.done)}<p><b>Not put back (${r.not_done.length})</b></p>${ul(r.not_done)}${r.checkpoint?`<p class="mute">The checkpoint "${esc(r.checkpoint)}" holds the novel as it was before.</p>`:""}`,{title:"Only part of the novel was put back",wide:true})}
 await reread()}

function after(root,n,d){if(!d||d.error)return;const q=s=>OA.q(root,s);
 q("#sfNow").onclick=e=>busy(e.currentTarget,"Backing up…",async()=>{const r=await OA.call("backup.now");if(fail(r))return;
  const c=r.copy&&!r.copy.ok?r.copy.message:"";OA.toast(r.made?"Backed up "+say(+r.files,"file")+(r.note?". "+r.note:"")+(c?" "+c:""):"Nothing backed up: "+(r.why||""),r.made&&!r.note&&!c?"ok":"warn");redraw()});
 const test=(btn,name)=>busy(btn,"Testing…",async()=>{const r=await OA.call("safety.test",{name});if(fail(r))return;OA.toast(r.test.ok?"Every novel loads from that backup":"The test found a problem. See Restore test.",r.test.ok?"ok":"error");redraw()});
 q("#sfTestNew").onclick=e=>test(e.currentTarget,"");
 root.querySelectorAll("[data-sf-test]").forEach(b=>b.onclick=()=>test(b,b.dataset.sfTest));
 root.querySelectorAll("[data-sf-open]").forEach(b=>b.onclick=()=>busy(b,"Opening…",()=>pickNovel("backup",b.dataset.sfOpen)));
 const setFolder=(btn,folder)=>busy(btn,"Saving…",async()=>{const r=await OA.call("safety.copy_set",{folder});if(fail(r))return;OA.forget("sfFolder");OA.toast(r.folder?"Saved. The next backup is copied there.":"The second drive is off","ok");redraw()});
 q("#sfUse").onclick=e=>{const v=q("#sfFolder").value.trim();if(!v){OA.toast("Choose or type a folder first","warn");return}setFolder(e.currentTarget,v)};
 q("#sfOff").onclick=e=>setFolder(e.currentTarget,"");
 q("#sfPick").onclick=e=>busy(e.currentTarget,"Choosing…",async()=>{const r=await OA.call("safety.pick_folder",{start:q("#sfFolder").value});if(r.error){OA.toast(r.error,"warn");return}
  if(r.folder){const f=q("#sfFolder");f.value=r.folder;f.dispatchEvent(new Event("input",{bubbles:true}))}});
 const fill=(id,v)=>{const f=q(id);f.value=v;f.dispatchEvent(new Event("input",{bubbles:true}))};
 q("#sfMoveDir").onclick=e=>busy(e.currentTarget,"Choosing…",async()=>{const r=await OA.call("safety.pick_folder",{start:q("#sfMoveTo").value});if(r.error)OA.toast(r.error,"warn");else if(r.folder)fill("#sfMoveTo",r.folder)});
 q("#sfMoveFile").onclick=e=>busy(e.currentTarget,"Choosing…",async()=>{const r=await OA.call("safety.pick_file",{start:q("#sfMoveFrom").value});if(r.error)OA.toast(r.error,"warn");else if(r.file)fill("#sfMoveFrom",r.file)});
 q("#sfMoveMake").onclick=e=>{const v=q("#sfMoveTo").value.trim();if(!v){OA.toast("Choose or type a folder first","warn");return}moveMake(e.currentTarget,v)};
 q("#sfMoveCheck").onclick=e=>{const v=q("#sfMoveFrom").value.trim();if(!v){OA.toast("Choose or type the moving file first","warn");return}moveCheck(e.currentTarget,v)};
 const sel=root.querySelector("#sfNovel");if(sel)sel.onchange=()=>{S.slug=sel.value;OA.invalidate("Backups")};
 const book=()=>(d.novels.find(x=>x.slug===S.slug)||{}).path;
 q("#sfSave").onclick=e=>{const name=q("#sfName").value.trim();if(!name){OA.toast("Give the checkpoint a name","warn");return}
  busy(e.currentTarget,"Saving…",async()=>{const r=await OA.call("safety.checkpoint_save",{book:book(),name});if(fail(r))return;OA.forget("sfName");q("#sfName").value="";OA.toast("Checkpoint saved","ok");redraw()})};
 root.querySelectorAll("[data-sf-cp] button").forEach(b=>b.onclick=async()=>{const id=b.parentElement.dataset.sfCp,cp=d.checkpoints[S.slug].find(x=>x.id===id),src={kind:"checkpoint",id,slug:S.slug};
  if(b.dataset.a==="cmp")return busy(b,"Comparing…",()=>compare(src.kind,id,S.slug));
  if(b.dataset.a==="copy")return openCopy(b,src);
  if(b.dataset.a==="del"){if(!await OA.confirm(`Delete the checkpoint "${cp.name}"? It can't be brought back.`,{ok:"Delete",danger:true}))return;
   const r=await OA.call("safety.checkpoint_delete",{slug:S.slug,id});if(!fail(r)){OA.toast("Checkpoint deleted","ok");redraw()}return}
  const m=OA.modal(`<p><input type="text" id="sfRen" class="oafield" aria-label="New name" maxlength="80" value="${esc(cp.name)}"></p><div class="oabtns"><button class="pbtn" data-oaclose="">Cancel</button><button class="pbtn pri oaprimary" id="sfRenOk">Rename</button></div>`,{title:"Rename checkpoint"});
  m.el.querySelector("#sfRenOk").onclick=async()=>{const r=await OA.call("safety.checkpoint_rename",{slug:S.slug,id,name:m.el.querySelector("#sfRen").value});if(!fail(r)){m.close(null);redraw()}};
  m.el.querySelector("#sfRen").onkeydown=e=>{if(e.key==="Enter")m.el.querySelector("#sfRenOk").click()}})}

OA.view({name:"Backups",group:"Settings",global:true,order:10,load,render,after});

/* ---------- unsaved editor text survives a crash ---------- */
const WAIT={},DEALING=new Set();let chain=Promise.resolve();
/* one call after the other, so a late "keep" can never land after a "drop" */
const queue=(name,args)=>chain=chain.then(()=>OA.call(name,args)).catch(e=>console.error("safety",name,e));
const key=(kind,book,ref)=>book+"|"+kind+"|"+ref;
function drop(kind,book,ref){const k=key(kind,book,ref);if(WAIT[k]){clearTimeout(WAIT[k].t);delete WAIT[k]}return queue("safety.rescue_drop",{book,kind,ref})}
/* at most one write every 2 seconds, always of the newest text */
function note(kind,book,ref,text,base){if(text===base){drop(kind,book,ref);return}const k=key(kind,book,ref);
 if(WAIT[k]){WAIT[k].args={book,kind,ref,text,base};return}
 WAIT[k]={args:{book,kind,ref,text,base},t:setTimeout(()=>{const a=WAIT[k].args;delete WAIT[k];queue("safety.rescue_put",a)},2000)}}
const nameOf=e=>e.kind==="chapter"?"chapter "+e.ref:"card "+e.ref;
async function changes(e){const r=await OA.call("safety.rescue_get",{book:e.book,kind:e.kind,ref:e.ref});if(fail(r))return;
 OA.modal(diffHtml(r.diff),{title:"The file now, then your unsaved text",wide:true})}
const throwAway=async e=>{if(!await OA.confirm(`Throw away the unsaved text in ${nameOf(e)}? It can't be brought back.`,{ok:"Throw away",danger:true}))return false;
 await drop(e.kind,e.book,e.ref);return true};
/* open the editor with the rescued text as unsaved text; nothing is written */
async function openIt(e){const g=await OA.call("safety.rescue_get",{book:e.book,kind:e.kind,ref:e.ref});if(fail(g))return;
 let mine=true;
 if(g.changed){const pick=await OA.editor.choose(g.text,g.disk,e.kind==="chapter"?"Chapter "+e.ref:"This card",true);
  if(pick==="disk"){await drop(e.kind,e.book,e.ref);mine=false}else if(pick!=="mine"){OA.editor.close(e.kind);return}}
 if(!await OA.editor.show(e.kind,e.book,e.ref))return;
 if(mine){OA.editor.put(e.kind,g.text);OA.toast("Your unsaved text is in the editor. Press Save to keep it.","ok")}}
const rowHtml=(e,i)=>`<div class="oasfrow" data-sf-res="${i}"><span>Unsaved text from ${when(e.at)} in ${esc(nameOf(e))} <span class="mute">${esc(e.novel)}${e.gone?", the file is gone":e.changed?", the file changed since":""}</span></span>
 <span class="oasfbtns">${e.gone?"":'<button class="pbtn pri" data-a="open">Open it</button>'}<button class="pbtn" data-a="see">See changes</button><button class="pbtn" data-a="del">Throw away</button></span></div>`;
function rescueModal(list,title){const m=OA.modal(`<p class="mute">The app closed, or the editor was left, before this was saved.</p>${list.map(rowHtml).join("")}<div class="oabtns"><button class="pbtn" data-oaclose="">Decide later</button></div>`,{title,wide:true,sticky:true});
 m.el.addEventListener("click",async ev=>{const b=ev.target.closest("[data-a]");if(!b)return;const row=b.closest("[data-sf-res]"),e=list[+row.dataset.sfRes];
  if(b.dataset.a==="see")return changes(e);
  if(b.dataset.a==="del"){if(await throwAway(e)){row.remove();if(!m.el.querySelector("[data-sf-res]"))m.close("gone")}return}
  m.close("open");await openIt(e)});
 return m.done}
/* asked when an editor opens on a chapter or card that has rescued text */
async function offer(kind,book,ref){const k=key(kind,book,ref);if(WAIT[k]||DEALING.has(k))return;DEALING.add(k);
 try{await chain;const r=await OA.call("safety.rescue_list");const e=(r.entries||[]).find(x=>x.book===book&&x.kind===kind&&x.ref===ref);if(!e)return;
  const v=await rescueModal([e],"Unsaved text");
  if(v===null)OA.editor.close(kind)}finally{DEALING.delete(k)}}
/* everything typed so far into its rescue copy now (Windows signs out); resolves when it is written */
function flush(){if(OA.editor&&OA.editor.keep)OA.editor.keep();for(const k of Object.keys(WAIT)){clearTimeout(WAIT[k].t);const a=WAIT[k].args;delete WAIT[k];queue("safety.rescue_put",a)}return chain}
OA.rescue={note,drop,offer,flush};
async function atStart(){const cut=await OA.call("safety.move_recover");
 if(cut&&(cut.message||cut.error)){OA.modal(`<p>${esc(cut.message||cut.error)}</p>`,{title:cut.ok?"An import was taken back":"An import was only partly taken back"});await reread()}
 const r=await OA.call("safety.rescue_list");if(r.entries&&r.entries.length)rescueModal(r.entries,"Unsaved text")}
{const go=()=>setTimeout(atStart,900);if(document.readyState!=="loading"&&window.pywebview&&window.pywebview.api)go();else window.addEventListener("pywebviewready",go,{once:true})}
})();
