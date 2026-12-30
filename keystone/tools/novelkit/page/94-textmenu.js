/* Right-click in text: cut, copy, paste, select all, and for a red-marked word in an editor what was meant, or to keep it
   as one of the novel's own words. Looks like the dropdowns (#ddmenu in bible_page.html). The focus and the selection stay
   in the text all the while, so what is picked goes where the caret is and the text's own undo takes it back.
   Cutting and pasting is done by the window (win_edit); without it (the page in a browser) the browser's own menu comes. */
(function(){
"use strict";
const api=()=>window.pywebview&&pywebview.api&&typeof pywebview.api.win_edit==="function"?pywebview.api:null;
const FIELD=/^(text|search|url|tel|email|number|password)$/;
let M=null,seq=0;   /* M: {el, items, i, off}, while the menu is open */

function fieldOf(t){const f=t&&t.closest?t.closest("input,textarea"):null;return f&&!f.disabled&&(f.tagName==="TEXTAREA"||FIELD.test(f.type))?f:null}
function close(){seq++;if(!M)return;M.off();M.el.remove();M=null}
function act(i,scroll){M.i=i;M.el.querySelectorAll(".ddi").forEach(x=>x.classList.toggle("act",+x.dataset.i===i));if(scroll&&i>=0){const x=M.el.querySelector(`[data-i="${i}"]`);if(x)x.scrollIntoView({block:"nearest"})}}
function step(d){const n=M.items.length;let i=M.i<0&&d<0?n:M.i;for(let k=0;k<n;k++){i=(i+d+n)%n;if(M.items[i].run)return act(i,true)}}
function pick(i){const it=M&&M.items[i];if(!it||!it.run)return;close();it.run()}
/* items: {text, key, run} (without run it only says something), null for a line between groups */
function open(x,y,list){close();const el=document.createElement("div"),items=[];el.id="oatm";el.setAttribute("role","menu");el.setAttribute("aria-label","Text");
 for(const it of list){const r=document.createElement("div");if(!it){r.className="oatmline";r.setAttribute("role","separator");el.append(r);continue}
  r.className="ddi"+(it.run?"":" off")+(it.word?" word":"");r.dataset.i=items.length;r.setAttribute("role","menuitem");if(!it.run)r.setAttribute("aria-disabled","true");
  const s=document.createElement("span");s.textContent=it.text;r.append(s);if(it.key){const k=document.createElement("em");k.textContent=it.key;r.append(k)}el.append(r);items.push(it)}
 document.body.append(el);el.classList.add("on");
 const w=el.offsetWidth,h=el.offsetHeight,left=Math.max(8,Math.min(x,innerWidth-w-8)),up=y+h>innerHeight-8&&y-h>=8,top=up?y-h:Math.max(8,Math.min(y,innerHeight-h-8));
 el.style.left=left+"px";el.style.top=top+"px";el.style.maxHeight=innerHeight-16+"px";el.style.setProperty("--ddo",up?"bottom":"top");el.style.setProperty("--ddx",Math.max(0,Math.min(w,x-left))+"px");
 /* the menu never takes the focus, and a note box or a dialog must not take a press here for one beside it */
 for(const k of["mousedown","mouseup","click","pointerdown"])el.addEventListener(k,e=>{if(k==="mousedown")e.preventDefault();e.stopPropagation();if(k==="click"&&!e.button){const r=e.target.closest(".ddi");if(r)pick(+r.dataset.i)}});
 el.addEventListener("contextmenu",e=>{e.preventDefault();e.stopPropagation()});
 el.addEventListener("mousemove",e=>{const r=e.target.closest(".ddi"),i=r&&M.items[+r.dataset.i].run?+r.dataset.i:-1;if(i!==M.i)act(i)});
 el.addEventListener("mouseleave",()=>{if(M)act(-1)});
 const key=e=>{const k=e.key;if(/^(Shift|Control|Alt|Meta)$/.test(k))return;
   if(k==="ArrowDown")step(1);else if(k==="ArrowUp")step(-1);else if(k==="Home"){M.i=-1;step(1)}else if(k==="End"){M.i=-1;step(-1)}
   else if(k==="Enter"||k===" "&&M.i>=0){if(M.i>=0)pick(M.i);else close()}else if(k==="Escape"||k==="ContextMenu")close();
   else{close();return}   /* typing goes on in the text */
   e.preventDefault();e.stopImmediatePropagation()},
  away=e=>{if(M&&!M.el.contains(e.target))close()},gone=()=>close();
 OA.keysFirst(key);window.addEventListener("pointerdown",away,true);document.addEventListener("scroll",away,true);window.addEventListener("resize",gone);window.addEventListener("blur",gone);
 M={el,items,i:-1,off(){OA.keysFirst(null);window.removeEventListener("pointerdown",away,true);document.removeEventListener("scroll",away,true);window.removeEventListener("resize",gone);window.removeEventListener("blur",gone)}}}

/* another word in the place of the one at the caret, like typing it: the rescue copy, "not saved" and undo follow */
function put(f,w,text){if(!f.isConnected||f.readOnly||f.value.slice(w.s,w.e)!==w.word)return;f.focus({preventScroll:true});f.setSelectionRange(w.s,w.e);document.execCommand("insertText",false,text)}
/* the novel's own word list, the one on the Spelling page */
async function own(book,how,word,back){const r=await OA.call("revise.spelling_set",{book,[how]:[word]});if(r.error){OA.toast((how==="add"?"Not added: ":"Not removed: ")+r.error,"error");return}
 await OA.spelling.fresh();OA.invalidate("Spelling");const text=how==="add"?`“${word}” is one of this novel's words now`:`“${word}” is no longer one of this novel's words`;
 if(back||!(how==="add"?r.added:r.removed))OA.toast(text,"ok");else OA.undoToast(text,{book,files:[{stamp:"1",created:true}],run:()=>own(book,how==="add"?"remove":"add",word,true)})}
async function wordItems(f){const w=OA.spelling&&!f.readOnly?OA.spelling.at(f):null;if(!w||!w.book)return[];
 const r=await Promise.race([OA.call("spell.near",{book:w.book,word:w.word}),new Promise(z=>setTimeout(z,1500,{error:"slow"}))]);if(r.error)return[];
 if(r.wrong)return[...(r.near.length?r.near.map(x=>({text:x,word:true,run:()=>put(f,w,x)})):[{text:"No idea what was meant"}]),null,{text:"Add to this novel's words",run:()=>own(w.book,"add",w.word)},null];
 return r.mine?[{text:"Remove from this novel's words",run:()=>own(w.book,"remove",r.mine)},null]:[]}

document.addEventListener("contextmenu",async e=>{const a=api();if(!a||e.defaultPrevented)return;close();const f=fieldOf(e.target),edit=what=>()=>a.win_edit(what),x=e.clientX,y=e.clientY;
 if(!f){const s=getSelection();if(s.isCollapsed||!s.rangeCount||!String(s).trim())return;
  if(![...s.getRangeAt(0).getClientRects()].some(r=>x>=r.left-1&&x<=r.right+1&&y>=r.top-1&&y<=r.bottom+1))return;
  e.preventDefault();open(x,y,[{text:"Copy",key:"Ctrl+C",run:edit("copy")}]);return}
 e.preventDefault();if(document.activeElement!==f)f.focus({preventScroll:true});
 let some=true;try{some=f.selectionStart===null||f.selectionStart!==f.selectionEnd}catch(_){}   /* a number field doesn't say */
 const secret=f.type==="password",free=!f.readOnly,my=++seq,v=f.value,at=f.selectionStart,words=secret?[]:await wordItems(f);
 if(my!==seq||!f.isConnected||f.value!==v||f.selectionStart!==at||document.activeElement!==f)return;
 const line=(text,key,what,on)=>({text,key,run:on?edit(what):null});
 open(x,y,secret?[line("Paste","Ctrl+V","paste",free)]:[...words,...(free?[line("Cut","Ctrl+X","cut",some)]:[]),line("Copy","Ctrl+C","copy",some),...(free?[line("Paste","Ctrl+V","paste",true)]:[]),line("Select all","Ctrl+A","selectAll",!!v)])});
/* anything pressed while the words are looked up means the menu is not wanted any more */
for(const k of["pointerdown","keydown"])window.addEventListener(k,()=>{if(!M)seq++},true);
OA.textMenu={isOpen:()=>!!M,items:()=>M?M.items.map(i=>i.text):[],pick:t=>{const i=M?M.items.findIndex(x=>x.text===t):-1;if(i>=0)pick(i);return i>=0}};
})();
