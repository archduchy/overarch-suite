/* Publish group, batch E: the publishing run (Release), Reader pages (Story so far, Glossary), and the cards that
   60-publish.js puts into Calendar (breaks, what-if) and Export (e-book extras). Actions: features/release.py.
   Nothing here posts anything; "Open the site's page" opens a saved link, only on a click. */
(function(){
"use strict";
const esc=OA.esc;
const ST={};const st=k=>{const key=(OA.cur()||"")+"|"+k;return ST[key]||(ST[key]={})};
OA.onMoved((book,one)=>{for(const k in ST)if(k.startsWith(book+"|")&&ST[k].upto!=null)ST[k].upto=one(ST[k].upto)});
const bk=()=>OA.cur();
const call=(a,args)=>OA.call(a,Object.assign({book:bk()},args||{}));
const nfmt=x=>(+x||0).toLocaleString("en-US");
const redraw=()=>{try{render()}catch(e){console.error(e)}};
function fail(r){if(r&&r.error){OA.toast(r.error,"error");return true}return false}
function card(title,body,span){return`<section class="card span${span||6} m12"><div class="chead"><h3>${esc(title)}</h3></div>${body}</section>`}
function note(t){return`<p class="mute pbnote">${t}</p>`}
function emptyBox(t){return`<div class="empty">${esc(t)}</div>`}
async function copy(text){try{await navigator.clipboard.writeText(text);return true}catch(e){}
 try{const t=document.createElement("textarea");t.value=text;t.style.cssText="position:fixed;left:-9999px";document.body.appendChild(t);t.select();const ok=document.execCommand("copy");t.remove();return ok}catch(e){return false}}
/* a button that is working ignores further clicks and says what it does */
async function busy(b,label,f){if(!b||b.disabled)return;const was=b.textContent;b.disabled=true;if(label)b.textContent=label;try{return await f()}finally{b.disabled=false;b.textContent=was}}
const when=OA.follow;
const stale=()=>["Calendar","Export","Today","Checklist"].forEach(v=>OA.invalidate(v));
const diffHtml=r=>`<p class="mute pbnote">${plural(r.added,"line")} added and ${r.removed} removed since you published${r.cut?" (long difference cut)":""}.</p><pre class="oadiff">${r.lines.map(l=>`<span class="${l.startsWith("@@")?"h":l.startsWith("+")&&!l.startsWith("+++")?"a":l.startsWith("-")&&!l.startsWith("---")?"d":""}">${esc(l)}</span>`).join("\n")}</pre>`;

/* ------------------------------------------------------------------ Release */
const STEPS=[["title","Copy title"],["text","Copy text"],["note","Copy author note"]];
function runCard(d,s){const x=d.next;
 if(d.empty)return card("Next release",emptyBox(d.empty),12);
 if(!x)return card("Next release",emptyBox("Every written chapter is marked published. Write the next one and it appears here."),12);
 if(s.of!==x.n){s.of=x.n;s.step=0;s.done={}}
 const btns=STEPS.map(([k,l],i)=>{const off=(k==="note"&&!x.note)||(k==="text"&&x.error);return`<button class="pbtn rlbig ${s.step===i?"pri":""}" data-rl-copy="${k}" ${off?"disabled":""}>${s.done[k]?"Copied":l}</button>`}).join("");
 const links=d.links.length?d.links.map((l,i)=>`<button class="pbtn" data-rl-open="${i}">Open the site's page (${l.platform==="royalroad"?"Royal Road":"WebNovel"})</button>`).join(""):'<span class="mute">Add your novel\'s page under Links to get a button that opens it.</span>';
 return card("Next release",`<div class="pbrow"><b>Chapter ${x.n}${x.title?": "+esc(x.title):""}</b><span class="mute">${nfmt(x.words)} words${x.date?", planned for "+esc(OA.when(x.date+" "+x.time)):""}</span></div>
  ${x.error?`<div class="pbmsg bad">${esc(x.error)}</div>`:""}<div class="pbrow">${btns}</div>${x.note?"":note("No author note saved for this chapter. Write one below if you want one.")}
  <div class="pbrow">${links}</div><div class="pbrow"><button class="pbtn" id="rlMark">Mark as published</button></div>${note("The app never posts anything. Paste each piece on the site, publish there, then press Mark as published.")}`,12)}
function noteCard(d,s){const x=d.next;
 const lib=d.notes.map(n=>`<option value="${esc(n.id)}" ${s.pick===n.id?"selected":""}>${esc(n.name)}</option>`).join("");
 const top=x?`<textarea id="rlNote-${x.n}" class="pbarea" aria-label="Author note for chapter ${x.n}" maxlength="3000" placeholder="Author note for chapter ${x.n}">${esc(x.note)}</textarea>
  <div class="pbrow"><select id="rlPick" aria-label="Saved note"><option value="">Saved notes...</option>${lib}</select><button class="pbtn" id="rlUse">Use for this chapter</button><button class="pbtn pri" id="rlNoteSave">Save note</button></div><div class="pbmsg warn" id="rlMiss">${esc(s.miss||"")}</div>`:note("The next chapter's note appears here.");
 const e=s.edit||{};
 return card("Author notes",`${top}<h4 class="pbh">Your library</h4>${d.notes.length?d.notes.map(n=>`<div class="pbline"><span>${esc(n.name)}</span><span><button class="pbtn" data-rl-nedit="${esc(n.id)}">Edit</button> <button class="pbtn" data-rl-ndel="${esc(n.id)}">Delete</button></span></div>`).join(""):emptyBox("No saved notes yet. Write one below, for example: Thanks for reading chapter {chapter}!")}
  <input type="text" id="rlNName" class="pbwide" aria-label="Name of the note" placeholder="Name of the note" maxlength="80" value="${esc(e.name||"")}">
  <textarea id="rlNText" class="pbarea" aria-label="Text of the note" maxlength="3000" placeholder="Note text">${esc(e.text||"")}</textarea>
  <div class="pbrow"><button class="pbtn" id="rlNSave">${e.id?"Save changes":"Add to library"}</button>${e.id?'<button class="pbtn" id="rlNNew">New note</button>':""}</div>
  ${note("Blanks that are filled in: {chapter}, {title}, {next_date}, {next_title}, {recap} (the chapter before).")}`,6)}
function behindCard(d,s){
 const rows=d.behind.map(r=>`<div class="pbline"><span>Chapter ${r.n}${r.title?": "+esc(r.title):""}<div class="mute pbsmall">${r.error?esc(r.error):plural(r.words,"word")+" changed"+(r.title_changed?", title changed":"")}</div></span>
  <span><button class="pbtn" data-rl-diff="${r.n}">Show differences</button> <button class="pbtn" data-rl-new="${r.n}">Copy new text</button> <button class="pbtn" data-rl-upd="${r.n}">I updated the site</button></span></div>`).join("");
 const nk=d.not_kept_total?`<h4 class="pbh">Text not kept (${d.not_kept_total})</h4>${note("These were marked published before the app kept the text. Keeping today's text says: this is what is on the site.")}
  ${d.not_kept.slice(0,20).map(c=>`<div class="pbline"><span>Chapter ${c} <span class="mute">text not kept</span></span><button class="pbtn" data-rl-keep="${c}">Keep today's text as the published one</button></div>`).join("")}
  ${d.not_kept_total>20?note("First 20 shown."):""}<div class="pbrow"><button class="pbtn" id="rlKeepAll">Keep today's text for all ${d.not_kept_total}</button></div>`:"";
 return card("Behind your version",(rows||emptyBox(d.published?"The published chapters match your files.":"Mark a chapter published and the exact text is kept here."))+(d.behind_total>d.behind.length?note("First "+d.behind.length+" of "+d.behind_total+" shown."):"")+nk,6)}

OA.view({name:"Release",group:"Publish",order:5,load:({book,n})=>OA.call("release.state",{book,n,site:st("run").site||""}),
 render(n,d){const s=st("run");when(d,n);return`<div class="ov pb">${d.sites.length>1?`<div class="span12">${OA.outreach.sitePick(d)}</div>`:""}${runCard(d,s)}${d.empty?"":noteCard(d,s)+behindCard(d,s)}</div>`},
 after(root,n,d){const s=st("run"),x=d.next;
  const reload=async()=>{const r=await call("release.state",{n:OA.n(),site:s.site||""});if(fail(r))return;Object.assign(d,r);redraw()};
  const on=(sel,f)=>root.querySelectorAll(sel).forEach(b=>b.onclick=()=>f(b));
  on("[data-or-site]",b=>{s.site=b.dataset.orSite;s.of=null;return reload()});
  const nt=()=>x&&root.querySelector("#rlNote-"+x.n);
  on("[data-rl-copy]",async b=>{const k=b.dataset.rlCopy,v=k==="title"?x.copy_title:k==="text"?x.text:(nt()?nt().value:x.note);
   if(!await copy(v)){OA.toast("Could not copy","error");return}s.done[k]=true;s.step=Math.max(s.step,STEPS.findIndex(a=>a[0]===k)+1);redraw()});
  on("[data-rl-open]",async b=>{const r=await call("release.open_site",{url:d.links[+b.dataset.rlOpen].url});fail(r)});
  const mk=root.querySelector("#rlMark");if(mk)mk.onclick=()=>busy(mk,"Marking...",async()=>{const r=await call("pub.cal_mark",{chapters:[x.n],n:OA.n(),shown:x.shown||"",site:d.site||""});if(fail(r)){await reload();return}
   if(r.not_kept&&r.not_kept.length)OA.toast("Marked, but the text could not be kept","warn");else OA.toast("Chapter "+x.n+" marked as published","ok");stale();await reload()});
  const use=root.querySelector("#rlUse");if(use)use.onclick=async()=>{const id=root.querySelector("#rlPick").value;if(!id){OA.toast("Pick a saved note first","warn");return}s.pick=id;
   const r=await call("release.note_fill",{chapter:x.n,id,n:OA.n(),site:d.site||""});if(fail(r))return;const t=nt();t.value=r.text;t.dispatchEvent(new Event("input",{bubbles:true}));
   s.miss=r.missing.length?"Not filled: "+r.missing.map(m=>"{"+m+"}").join(", ")+". Edit the text, then press Save note.":"Filled in. Press Save note to keep it.";root.querySelector("#rlMiss").textContent=s.miss};
  const sv=root.querySelector("#rlNoteSave");if(sv)sv.onclick=()=>busy(sv,"Saving...",async()=>{const r=await call("pub.note_set",{chapter:x.n,author_note:nt().value});if(fail(r))return;OA.forget("rlNote-"+x.n);s.miss="";OA.invalidate("Checklist");OA.toast("Saved","ok");await reload()});
  const nsv=root.querySelector("#rlNSave");if(nsv)nsv.onclick=()=>busy(nsv,"Saving...",async()=>{const r=await OA.call("release.note_save",{name:root.querySelector("#rlNName").value,text:root.querySelector("#rlNText").value,id:(s.edit||{}).id||""});if(fail(r))return;
   d.notes=r.notes;s.edit=null;OA.forget("rlNName");OA.forget("rlNText");redraw()});
  const clear=()=>{["rlNName","rlNText"].forEach(i=>{OA.forget(i);const el=root.querySelector("#"+i);if(el)el.value=el.defaultValue})};
  const nnew=root.querySelector("#rlNNew");if(nnew)nnew.onclick=()=>{s.edit=null;clear();redraw()};
  on("[data-rl-nedit]",b=>{s.edit=Object.assign({},d.notes.find(z=>z.id===b.dataset.rlNedit));clear();redraw()});
  on("[data-rl-ndel]",async b=>{if(!await OA.confirm("Delete this saved note? Chapters that already use it keep their text.",{ok:"Delete",danger:true}))return;const r=await OA.call("release.note_delete",{id:b.dataset.rlNdel});if(fail(r))return;d.notes=r.notes;redraw()});
  on("[data-rl-diff]",async b=>{const r=await call("release.diff",{chapter:+b.dataset.rlDiff});if(fail(r))return;OA.modal(diffHtml(r),{title:"Chapter "+b.dataset.rlDiff+": published and now",wide:true})});
  on("[data-rl-new]",async b=>{const r=await call("pub.export_text",{chapter:+b.dataset.rlNew});if(fail(r))return;OA.toast(await copy(r.text)?"Copied chapter "+r.n:"Could not copy","ok")});
  on("[data-rl-upd]",b=>busy(b,"Keeping...",async()=>{const r=await call("release.keep",{chapters:[+b.dataset.rlUpd]});if(fail(r))return;OA.toast("Kept the new text","ok");await reload()}));
  on("[data-rl-keep]",b=>busy(b,"Keeping...",async()=>{const r=await call("release.keep",{chapters:[+b.dataset.rlKeep]});if(fail(r))return;await reload()}));
  const all=root.querySelector("#rlKeepAll");if(all)all.onclick=async()=>{if(!await OA.confirm("Keep today's text of "+d.not_kept_total+" chapters as what is on the site?",{ok:"Keep"}))return;
   await busy(all,"Keeping...",async()=>{const r=await call("release.keep",{n:OA.n()});if(fail(r))return;OA.toast("Kept "+r.kept.length+(r.failed.length?", "+r.failed.length+" could not be read":""),r.failed.length?"warn":"ok");await reload()})}}});

/* ------------------------------------------------------------------ Reader pages */
const fetchPages=async(book,n,s)=>{const up=s.upto==null?null:s.upto;
 const [story,gloss]=await Promise.all([OA.call("release.story",{book,n,upto:up,length:s.len||"full"}),OA.call("release.glossary",{book,n,upto:up})]);
 return story.error?story:gloss.error?gloss:{n,story,gloss}};
function storyHtml(d,s){const r=d.story;
 if(r.empty)return emptyBox(r.empty);
 return`<div class="pbrow"><span class="mute">Length</span><div class="seg2">${[["short","Short"],["full","Full"]].map(([k,l])=>`<button data-rl-len="${k}" class="${r.length===k?"on":""}">${l}</button>`).join("")}</div>
  <button class="pbtn" id="rlStCopy">Copy</button><button class="pbtn pri" id="rlStSave">Save as file</button></div>
  ${note("Made only from your own summaries, up to chapter "+r.upto+". They are working notes: read them before you share, they may say things readers were not told yet.")}
  ${r.missing_total?note("No summary yet for chapters "+r.missing.map(esc).join(", ")+(r.missing_total>r.missing.length?" and more":"")+"."):""}
  <div class="pbscroll rlpage">${r.blocks.map(b=>`<h4 class="pbh">${esc(b.label)}</h4><p>${esc(b.text).replace(/\n\s*\n/g,"</p><p>")}</p>`).join("")}</div>`}
function glossHtml(d){const g=d.gloss;
 if(g.empty)return emptyBox(g.empty);
 const groups=g.sections.map(([k,l])=>{const rs=g.rows.filter(r=>r.section===k);return rs.length?`<h4 class="pbh">${esc(l)}</h4>${rs.map(r=>`<label class="pbck pbblock"><input type="checkbox" data-rl-tick="${esc(r.id)}" ${r.in?"checked":""}><span><b>${esc(r.name)}</b> <span class="mute">${esc(r.line)}${r.found?"":" Name not found in the text up to here, so it is left out unless you tick it."}</span></span></label>`).join("")}`:""}).join("");
 return`<div class="pbrow"><button class="pbtn" id="rlGlCopy">Copy as text</button><button class="pbtn" id="rlGlMd">Save as Markdown</button><button class="pbtn pri" id="rlGlHtml">Save as HTML</button></div>
  ${note("Only names, types and ranks dated by chapter "+g.upto+". Card text, other names and tags are never used. Only ticked lines are copied or saved.")}
  ${g.not_ingested_total?note("Chapters "+g.not_ingested.map(esc).join(", ")+" have no facts saved, so their names are not covered."):""}<div class="pbscroll rlpage">${groups}</div>`}
OA.view({name:"Reader pages",group:"Publish",order:25,load:({book,n})=>fetchPages(book,n,st("pages")),
 render(n,d){const s=st("pages");if(!s.tab)s.tab="story";when(d,n);
  const x=d.story,head=`<div class="pbrow"><div class="seg2">${[["story","Story so far"],["gloss","Glossary"]].map(([k,l])=>`<button data-rl-tab="${k}" class="${s.tab===k?"on":""}">${l}</button>`).join("")}</div>
   <label class="pblab">Up to chapter <input type="number" id="rlUpto" min="1" max="${x.last}" value="${x.upto||""}" style="width:90px"></label></div>`;
  return`<div class="ov pb">${card("Reader pages",head+(s.tab==="story"?storyHtml(d,s):glossHtml(d)),12)}</div>`},
 after(root,n,d){const s=st("pages");
  const reload=async()=>{const r=await fetchPages(bk(),OA.n(),s);if(fail(r))return;Object.assign(d,r);redraw()};
  root.querySelectorAll("[data-rl-tab]").forEach(b=>b.onclick=()=>{s.tab=b.dataset.rlTab;redraw()});
  const up=root.querySelector("#rlUpto");if(up)up.onchange=async()=>{s.upto=up.value===""?null:Math.max(0,Math.round(+up.value||0));OA.forget("rlUpto");await reload()};
  root.querySelectorAll("[data-rl-len]").forEach(b=>b.onclick=async()=>{s.len=b.dataset.rlLen;await reload()});
  const args=(page,fmt)=>({page,fmt,upto:d.story.upto,n:OA.n(),length:s.len||"full",ids:d.gloss.rows.filter(r=>r.in).map(r=>r.id)});
  const save=async(btn,page,fmt,over)=>{const r=await call("release.save_page",Object.assign(args(page,fmt),{overwrite:!!over}));if(fail(r))return;
   if(r.needs_confirm){if(await OA.confirm("This file already exists in "+r.folder+":\n"+r.exists.join(", ")+"\nReplace it?",{ok:"Replace",danger:true}))await save(btn,page,fmt,true);return}
   OA.toast("Saved "+r.written.join(", ")+" to "+r.folder,"ok")};
  const toClip=async page=>{const r=await call("release.save_page",args(page,"text"));if(fail(r))return;OA.toast(await copy(r.text)?"Copied":"Could not copy","ok")};
  const hook=(id,f)=>{const b=root.querySelector(id);if(b)b.onclick=()=>busy(b,"Working...",()=>f(b))};
  hook("#rlStCopy",()=>toClip("story"));hook("#rlStSave",b=>save(b,"story","md"));
  hook("#rlGlCopy",()=>toClip("glossary"));hook("#rlGlMd",b=>save(b,"glossary","md"));hook("#rlGlHtml",b=>save(b,"glossary","html"));
  root.querySelectorAll("[data-rl-tick]").forEach(b=>b.onchange=async()=>{const row=d.gloss.rows.find(r=>r.id===b.dataset.rlTick);const r=await call("release.tick",{id:row.id,on:b.checked});if(fail(r)){b.checked=!b.checked;return}row.in=b.checked})}});

/* ------------------------------------------------------------------ Calendar: breaks and what-if */
const slider=(id,label,min,max,v)=>`<label class="pblab rlslide">${label} <input type="range" id="${id}" min="${min}" max="${max}" step="1" value="${v}" style="--p:${(v-min)/(max-min)*100}%"> <b id="${id}V">${v}</b></label>`;
OA.releaseCal={
 html(d){const s=st("wi");const p=d.pattern;if(s.w==null){s.w=p?Math.min(30,p.days.length*p.per_day):5;s.off=0;s.until=""}
  const rows=(d.breaks||[]).map(b=>`<div class="pbline"><span>${esc(b.from)} to ${esc(b.to)}${b.reason?` <span class="mute">${esc(b.reason)}</span>`:""}${b.site?' <span class="pbchip">this site only</span>':""}${d.break_warnings&&d.break_warnings[b.id]?`<div class="pbmsg warn">${esc(d.break_warnings[b.id])}</div>`:""}</span><button class="pbtn" data-rl-brm="${esc(b.id)}">Remove</button></div>`).join("")||emptyBox("No breaks. The schedule runs every release day.");
  const br=rows+`<div class="pbrow"><label class="pblab">From <input type="date" id="rlBFrom"></label><label class="pblab">to <input type="date" id="rlBTo"></label></div>
   ${d.site?'<div class="pbrow"><label class="pbck"><input type="checkbox" id="rlBOnly" checked> Only for this site</label></div>':""}<div class="pbrow"><input type="text" id="rlBWhy" class="pbwide" aria-label="Reason for the break" placeholder="Reason (optional)" maxlength="120"><button class="pbtn" id="rlBAdd">Add break</button></div>${note("No releases are planned inside a break; later dates move back.")}`;
  const wi=p?`${slider("rlWW","Chapters written per week",0,30,s.w)}${slider("rlWO","Weeks off first",0,12,s.off)}
   <div class="pbrow"><label class="pblab">To last until <input type="date" id="rlWU" value="${esc(s.until)}"></label></div><div class="pbmsg" id="rlWOut"></div>${note("A sketch only. Nothing is saved.")}`:emptyBox("Set a schedule first. The what-if works from your release days.");
  return card("Breaks",br,6)+card("What if",wi,6)},
 after(root,d){const s=st("wi");
  const done=r=>{Object.assign(d,r);stale();OA.invalidate("Release");redraw()};
  const add=root.querySelector("#rlBAdd");if(add)add.onclick=()=>busy(add,"Adding...",async()=>{const r=await call("release.break_add",{start:root.querySelector("#rlBFrom").value,end:root.querySelector("#rlBTo").value,reason:root.querySelector("#rlBWhy").value,site:d.site||"",only:!!(d.site&&root.querySelector("#rlBOnly").checked),n:OA.n()});if(fail(r)){OA.forget("rlBFrom");OA.forget("rlBTo");return}["rlBFrom","rlBTo","rlBWhy"].forEach(i=>OA.forget(i));done(r)});
  root.querySelectorAll("[data-rl-brm]").forEach(b=>b.onclick=()=>busy(b,"Removing...",async()=>{const r=await call("release.break_remove",{id:b.dataset.rlBrm,site:d.site||"",n:OA.n()});if(fail(r))return;done(r)}));
  const w=root.querySelector("#rlWW"),off=root.querySelector("#rlWO"),until=root.querySelector("#rlWU"),out=root.querySelector("#rlWOut");if(!w)return;
  const run=async()=>{s.w=+w.value;s.off=+off.value;[w,off].forEach(e=>e.style.setProperty("--p",(e.value-e.min)/(e.max-e.min)*100+"%"));s.until=until.value;root.querySelector("#rlWWV").textContent=s.w;root.querySelector("#rlWOV").textContent=s.off;const my=s.req=(s.req||0)+1;
   const r=await call("release.whatif",{per_week:s.w,weeks_off:s.off,until:s.until,site:d.site||"",n:OA.n()});if(s.req!==my||!out.isConnected)return;
   if(r.error||r.empty){out.textContent=r.error||r.empty;out.className="pbmsg warn";return}
   let t=r.runs_out?"The reserve runs out on "+r.runs_out+".":"The reserve does not run out in the next three years.";
   if(r.until)t+=r.need==null?" Even 140 chapters a week would not last until "+r.until+": it runs out on "+r.first_gap+".":" To last until "+r.until+" you need "+r.need+" a week.";
   out.textContent=t;out.className="pbmsg "+(r.runs_out?"":"ok")};
  [w,off].forEach(e=>e.oninput=run);until.onchange=run;run()}};

/* ------------------------------------------------------------------ Export: e-book extras */
const EXTRAS=[["title_page","Title page (title, author name, volume number)"],["cover","Cover (the chosen one)"],["cast","Cast list (only names known by the last exported chapter)"]];
const alsoHtml=s=>(s.books||[]).length?`<span class="mute">Also by page, list:</span>${s.books.map((t,i)=>`<label class="pbck"><input type="checkbox" data-rl-also="${i}" ${s.also&&s.also[t]?"checked":""}> ${esc(t)}</label>`).join("")}`:"";
OA.releaseExport={
 read(){const s=st("xt");const o={};for(const [k] of EXTRAS)if(s[k])o[k]=true;const a=(s.books||[]).filter(t=>s.also&&s.also[t]);if(a.length)o.also_by=a;return o},
 html(){const s=st("xt");return`<h4 class="pbh">E-book extras (EPUB, DOCX and PDF)</h4><div class="pbrow">${EXTRAS.map(([k,l])=>`<label class="pbck"><input type="checkbox" data-rl-x="${k}" ${s[k]?"checked":""}> ${l}</label>`).join("")}</div><div class="pbrow" id="rlXAlso">${alsoHtml(s)}</div>
  <div class="pbrow"><label class="pblab">Author name <input type="text" id="rlAuthor" maxlength="120" value="${esc(s.author||"")}"></label><span class="mute" id="rlXInfo">${esc(s.info||"")}</span></div>`},
 async after(root){const s=st("xt");
  root.querySelectorAll("[data-rl-x]").forEach(b=>b.onchange=()=>{s[b.dataset.rlX]=b.checked});
  const also=()=>root.querySelectorAll("[data-rl-also]").forEach(b=>b.onchange=()=>{(s.also=s.also||{})[s.books[+b.dataset.rlAlso]]=b.checked});also();
  const au=root.querySelector("#rlAuthor");if(!au)return;au.onchange=async()=>{const r=await OA.call("settings.set",{values:{author_name:au.value.trim()}});if(fail(r))return;s.author=au.value.trim();OA.forget("rlAuthor")};
  const r=await call("release.extras_info");if(r.error||!au.isConnected)return;s.author=r.author_name;if(document.activeElement!==au&&au.value===au.defaultValue)au.value=au.defaultValue=r.author_name;
  s.info=(r.cover?"Cover: "+r.cover+". ":"No cover chosen (see Covers). ");if(JSON.stringify(s.books)!==JSON.stringify(r.also_by)){s.books=r.also_by;const x=root.querySelector("#rlXAlso");if(x){x.innerHTML=alsoHtml(s);also()}}const i=root.querySelector("#rlXInfo");if(i)i.textContent=s.info}};
})();
