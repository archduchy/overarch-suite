"""The page of a test-reader pack: one HTML file that works without the internet (outreach.py fills it).

The page may not load or send anything: its Content-Security-Policy allows only its own style and this one script (by
hash). Without scripts the chapters are still there to read, one after the other.
"""
from __future__ import annotations

import base64
import hashlib
import html
import json

CSS = """*{box-sizing:border-box}
:root{--bg:#faf8f4;--ink:#1f1e1c;--mute:#6b6862;--card:#fff;--line:#dedad1;--blue:#2f5bd8;--mark:#ffe08a}
@media (prefers-color-scheme:dark){:root{--bg:#141417;--ink:#e6e4df;--mute:#9b9892;--card:#1f1f24;--line:#35353c;--blue:#7d9bff;--mark:#5b4a12}}
:root[data-theme=light]{--bg:#faf8f4;--ink:#1f1e1c;--mute:#6b6862;--card:#fff;--line:#dedad1;--blue:#2f5bd8;--mark:#ffe08a}
:root[data-theme=dark]{--bg:#141417;--ink:#e6e4df;--mute:#9b9892;--card:#1f1f24;--line:#35353c;--blue:#7d9bff;--mark:#5b4a12}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:19px/1.65 Georgia,'Times New Roman',serif}
header,.panel,.bar,.rate,.sheet{font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
header b{flex:1 1 160px;min-width:0;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{font:500 15px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif;min-height:40px;min-width:40px;padding:8px 13px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);cursor:pointer}
button.on,button.pri{background:var(--blue);border-color:var(--blue);color:#fff}
:root[data-theme=dark] button.on,:root[data-theme=dark] button.pri{color:#10131f}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) button.on,:root:not([data-theme=light]) button.pri{color:#10131f}}
button:disabled{opacity:.45;cursor:default}
button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
main{max-width:720px;margin:0 auto;padding:18px 18px 140px}
h1{font-size:1.45em;line-height:1.25;margin:.4em 0}h2{font-size:1.2em;line-height:1.3;margin:1.2em 0 .8em}
main p{margin:0 0 1em;overflow-wrap:anywhere}main p.br{text-align:center;color:var(--mute)}
.hello{white-space:pre-wrap}.small{font-size:14px;line-height:1.5;color:var(--mute)}
mark{background:var(--mark);color:inherit;border-radius:3px;cursor:pointer}
.panel,.rate{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin:14px 0;font-size:15px;line-height:1.5}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.bar button.wide{flex:1 1 140px}
.list button{display:block;width:100%;text-align:left;margin:6px 0}
.item{border-top:1px solid var(--line);padding:10px 0}.item q{color:var(--mute)}
textarea,input[type=text]{width:100%;font:16px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;padding:9px 11px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)}
textarea{min-height:84px;resize:vertical}label{display:block;margin:8px 0 4px}
.sheet{position:fixed;left:0;right:0;bottom:0;z-index:3;background:var(--card);border-top:1px solid var(--line);padding:12px 16px 16px;font-size:15px;max-height:75vh;overflow:auto;box-shadow:0 -6px 24px rgba(0,0,0,.25)}
.sheet>div{max-width:720px;margin:0 auto}.sheet q{display:block;color:var(--mute);max-height:4.6em;overflow:auto}
[hidden]{display:none!important}.js section.ch{display:none}.js section.ch.on{display:block}.nojs{display:block}.js .nojs{display:none}
"""

JS = r"""(function(){"use strict";
var C=JSON.parse(document.getElementById("pack").textContent),KEY="reader-pack-"+C.pack,root=document.documentElement,$=function(i){return document.getElementById(i)};
var KINDS=[["fix","Something is off"],["love","I liked this"],["question","I was lost here"],["typo","Typo"]],keeps=true,SEL=null,ED=null,posT=0,BACK=0;
var S={rid:"",name:C.to||"",notes:[],rate:{},pos:{},ch:C.chapters[0],size:19,theme:"",changed:false};
function rnd(){var a=new Uint8Array(8);window.crypto.getRandomValues(a);return Array.prototype.map.call(a,function(x){return("0"+x.toString(16)).slice(-2)}).join("")}
try{var old=JSON.parse(window.localStorage.getItem(KEY)||"null");if(old&&typeof old==="object")for(var k in S)if(k in old)S[k]=old[k]}catch(e){keeps=false}
if(!S.rid)S.rid=rnd();if(C.chapters.indexOf(S.ch)<0)S.ch=C.chapters[0];
function keep(){try{window.localStorage.setItem(KEY,JSON.stringify(S))}catch(e){keeps=false}$("warn").hidden=keeps}
function mk(tag,text,cls){var e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e}
function btn(text,run,cls){var b=mk("button",text,cls);b.type="button";b.addEventListener("click",run);return b}
function say(t){$("said").textContent=t}
function sec(){return $("ch-"+S.ch)}
function paras(s){return Array.prototype.slice.call(s.querySelectorAll("p.t"))}
/* every paragraph is kept as its runs of plain, italic and bold text: notes are painted by building it again */
var RUNS={};C.chapters.forEach(function(n){RUNS[n]=paras($("ch-"+n)).map(function(p){var out=[];(function walk(x,tags){Array.prototype.forEach.call(x.childNodes,function(c){
 if(c.nodeType===3)out.push([c.nodeValue,tags]);else walk(c,tags.concat(c.nodeName.toLowerCase()))})})(p,[]);return out})});
function paint(n){var ps=paras($("ch-"+n)),mine=S.notes.filter(function(x){return x.ch===n});
 ps.forEach(function(p,i){var cuts=[],at=0;p.textContent="";
  mine.forEach(function(x){if(i>=x.p1&&i<=x.p2)cuts.push([i===x.p1?x.o1:0,i===x.p2?x.o2:1e9,x])});
  RUNS[n][i].forEach(function(r){var t=r[0],j=0;while(j<t.length){var a=at+j,e=at+t.length,hit=null;
    cuts.forEach(function(c){if(a>=c[0]&&a<c[1]){hit=hit||c[2];e=Math.min(e,c[1])}else if(c[0]>a)e=Math.min(e,c[0])});
    var node=document.createTextNode(t.slice(j,e-at));r[1].slice().reverse().forEach(function(tag){var w=document.createElement(tag);w.appendChild(node);node=w});
    if(hit)(function(x){var m=document.createElement("mark");m.appendChild(node);m.addEventListener("click",function(){edit(x)});node=m})(hit);
    p.appendChild(node);j=e-at}at+=t.length})})}
/* the place of a selection's edge inside paragraph p, in letters */
function off(p,node,o){var sum=0,done=false;(function walk(x){if(done)return;if(x===node&&x.nodeType!==3){for(var i=0;i<o&&i<x.childNodes.length;i++)sum+=x.childNodes[i].textContent.length;done=true;return}
 if(x===node){sum+=o;done=true;return}if(x.nodeType===3){sum+=x.nodeValue.length;return}Array.prototype.forEach.call(x.childNodes,walk)})(p);return sum}
function picked(){var g=window.getSelection();if(!g||!g.rangeCount||g.isCollapsed)return null;var r=g.getRangeAt(0),ps=paras(sec()),q=[],x=null,last=null;
 ps.forEach(function(p,i){if(!r.intersectsNode(p))return;var t=p.textContent,a=p.contains(r.startContainer)?off(p,r.startContainer,r.startOffset):0,b=p.contains(r.endContainer)?off(p,r.endContainer,r.endOffset):t.length;
  while(a<b&&/\s/.test(t[a]))a++;while(b>a&&/\s/.test(t[b-1]))b--;if(b<=a)return;q.push(t.slice(a,b));if(!x)x={ch:S.ch,p1:i,o1:a,before:t.slice(Math.max(0,a-40),a)};last=x;x.p2=i;x.o2=b;x.after=t.slice(b,b+40)});
 if(!last)return null;x.quote=q.join("\n\n");return x.quote.length>4000?null:x}
document.addEventListener("selectionchange",function(){if(ED)return;SEL=picked();$("mark").hidden=!SEL});
function edit(x){var fresh=!x.id;ED=x;var kind=x.kind||"fix",box=$("sheetin");box.textContent="";$("mark").hidden=true;
 box.appendChild(mk("q",x.quote));var ks=mk("div",null,"bar"),bs=KINDS.map(function(k){var b=btn(k[1],function(){kind=k[0];bs.forEach(function(y){y.classList.toggle("on",y===b)})},k[0]===kind?"on":"");ks.appendChild(b);return b});box.appendChild(ks);
 var l=mk("label","Your note (you can leave it empty)");l.htmlFor="note";box.appendChild(l);var ta=mk("textarea");ta.id="note";ta.maxLength=4000;ta.value=x.text||"";box.appendChild(ta);
 var row=mk("div",null,"bar");row.appendChild(btn("Keep this note",function(){x.kind=kind;x.text=ta.value.trim();if(fresh){x.id=rnd();x.at=new Date().toISOString();S.notes.push(x)}S.changed=true;shut();keep();paint(x.ch);count();say("Note kept. Send your notes back with Save my notes.")},"pri"));
 if(!fresh)row.appendChild(btn("Delete",function(){S.notes=S.notes.filter(function(y){return y!==x});S.changed=true;shut();keep();paint(x.ch);count();say("Note deleted")}));
 row.appendChild(btn("Cancel",shut));box.appendChild(row);$("sheet").hidden=false;ta.focus()}
function shut(){ED=null;SEL=null;$("sheet").hidden=true;$("mark").hidden=true;if(!$("mine").hidden)list()}
$("mark").addEventListener("mousedown",function(e){e.preventDefault()});
$("mark").addEventListener("click",function(){var x=SEL||picked();if(x)edit(x);else say("Select some words first")});
function count(){$("mineb").textContent="My notes ("+S.notes.length+")"}
function go(n,top){S.ch=n;C.chapters.forEach(function(c){$("ch-"+c).classList.toggle("on",c===n)});var i=C.chapters.indexOf(n);$("prev").disabled=i<=0;$("next").disabled=i>=C.chapters.length-1;
 $("toc").hidden=true;$("mine").hidden=true;$("rate").hidden=false;$("move").hidden=false;$("cover").hidden=i!==0;rate();keep();var f=top?0:+S.pos[n]||0,h=root.scrollHeight-window.innerHeight;window.scrollTo(0,h>0?f*h:0)}
function rate(){var r=S.rate[S.ch]||{},box=$("stars");box.textContent="";for(var i=1;i<=5;i++)(function(i){var b=btn(String(i),function(){var c=S.rate[S.ch]=S.rate[S.ch]||{};c.stars=c.stars===i?0:i;S.changed=true;keep();rate()},r.stars===i?"on":"");b.setAttribute("aria-label",i+" of 5");b.setAttribute("aria-pressed",String(r.stars===i));box.appendChild(b)})(i);$("ratet").value=r.text||""}
$("ratet").addEventListener("input",function(){var c=S.rate[S.ch]=S.rate[S.ch]||{};c.text=$("ratet").value.slice(0,1000);S.changed=true;keep()});
function title(n){return C.titles[C.chapters.indexOf(n)]}
function show(id){if($("toc").hidden&&$("mine").hidden)BACK=window.scrollY;["toc","mine"].forEach(function(k){$(k).hidden=k!==id||!$(k).hidden});window.scrollTo(0,$(id).hidden?BACK:0)}
C.chapters.forEach(function(n){$("toc").appendChild(btn(title(n),function(){go(n,!S.pos[n])}))});
$("tocb").addEventListener("click",function(){show("toc")});
function list(){var box=$("minel");box.textContent="";S.notes.slice().sort(function(a,b){return a.ch-b.ch||a.p1-b.p1}).forEach(function(x){var d=mk("div",null,"item");d.appendChild(mk("div",title(x.ch),"small"));d.appendChild(mk("q",x.quote.slice(0,200)));if(x.text)d.appendChild(mk("div",x.text));
  var r=mk("div",null,"bar");r.appendChild(btn("Go there",function(){go(x.ch,true);var p=paras(sec())[x.p1];if(p&&p.scrollIntoView)p.scrollIntoView({block:"center"})}));r.appendChild(btn("Edit",function(){edit(x)}));d.appendChild(r);box.appendChild(d)});
 if(!S.notes.length)box.appendChild(mk("p","No notes yet. Select some words in a chapter to write one.","small"))}
$("mineb").addEventListener("click",function(){list();show("mine")});
$("name").value=S.name;$("name").addEventListener("input",function(){S.name=$("name").value.slice(0,80);S.changed=true;keep()});
function rated(){return C.chapters.filter(function(n){var r=S.rate[n];return r&&(r.stars||r.text)})}
function answer(){var rs={};rated().forEach(function(n){rs[n]={stars:S.rate[n].stars||0,text:S.rate[n].text||""}});
 return{reader_notes:1,pack:C.pack,title:C.title,rid:S.rid,name:S.name.trim(),saved:new Date().toISOString(),ratings:rs,notes:S.notes.map(function(x){return{id:x.id,ch:x.ch,kind:x.kind,text:x.text,quote:x.quote,before:x.before,after:x.after,at:x.at}})}}
function plain(){var a=answer(),out=["Notes on "+C.title+(a.name?" from "+a.name:"")],lab={};KINDS.forEach(function(k){lab[k[0]]=k[1]});C.chapters.forEach(function(n){var r=a.ratings[n],xs=a.notes.filter(function(x){return x.ch===n});if(!r&&!xs.length)return;out.push("",title(n));
  if(r)out.push((r.stars?r.stars+" of 5. ":"")+r.text);xs.forEach(function(x){out.push("- "+lab[x.kind]+": \""+x.quote.replace(/\s+/g," ")+"\""+(x.text?"\n  "+x.text:""))})});return out.join("\n")}
function none(){if(S.notes.length||rated().length)return false;say("There is nothing to save yet. Select some words to write a note, or rate a chapter.");return true}
$("save").addEventListener("click",function(){if(none())return;var u=window.URL.createObjectURL(new Blob([JSON.stringify(answer(),null,1)],{type:"application/json"})),a=document.createElement("a");a.href=u;
 a.download="notes-"+(S.name.trim()||"reader").replace(/[^A-Za-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,40)+"-"+C.pack.slice(0,6)+".json";document.body.appendChild(a);a.click();a.remove();setTimeout(function(){window.URL.revokeObjectURL(u)},60000);
 S.changed=false;keep();say("Your notes were saved as "+a.download+", most likely in Downloads. Send that file back.")});
$("copy").addEventListener("click",function(){if(none())return;var t=plain(),box=$("text"),ok=function(){S.changed=false;keep();say("Copied. Paste it into a message.")},by=function(){box.hidden=false;box.value=t;box.focus();box.select();var y=false;try{y=document.execCommand("copy")}catch(e){}if(y)ok();else say("Copy the text in the box by hand.")};
 if(window.navigator.clipboard&&window.navigator.clipboard.writeText)window.navigator.clipboard.writeText(t).then(ok,by);else by()});
function size(d){S.size=Math.max(14,Math.min(30,S.size+d));document.body.style.fontSize=S.size+"px";keep()}
$("less").addEventListener("click",function(){size(-1)});$("more").addEventListener("click",function(){size(1)});
function theme(){if(S.theme)root.setAttribute("data-theme",S.theme)}
$("theme").addEventListener("click",function(){var dark=S.theme?S.theme==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;S.theme=dark?"light":"dark";theme();keep()});
$("prev").addEventListener("click",function(){go(C.chapters[C.chapters.indexOf(S.ch)-1],true)});$("next").addEventListener("click",function(){go(C.chapters[C.chapters.indexOf(S.ch)+1],true)});
window.addEventListener("scroll",function(){if(!$("mine").hidden||!$("toc").hidden)return;clearTimeout(posT);posT=setTimeout(function(){var h=root.scrollHeight-window.innerHeight;S.pos[S.ch]=h>0?Math.round(window.scrollY/h*1000)/1000:0;keep()},300)},{passive:true});
window.addEventListener("beforeunload",function(e){if(!keeps&&S.changed){e.preventDefault();e.returnValue=""}});
C.chapters.forEach(function(n){if(S.notes.some(function(x){return x.ch===n}))paint(n)});
document.body.classList.add("js");["tools","move"].forEach(function(i){$(i).hidden=false});theme();size(0);count();go(S.ch,false)})();"""

PAGE = """<!DOCTYPE html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-{hash}'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>{title}</title><style>{css}</style></head><body>
<header><b>{title}</b><span id="tools" class="bar" hidden><button type="button" id="tocb">Chapters</button><button type="button" id="less" aria-label="Smaller text">A-</button><button type="button" id="more" aria-label="Bigger text">A+</button><button type="button" id="theme">Light or dark</button><button type="button" id="mineb">My notes</button></span></header>
<main><p class="small nojs">This view shows the text only. To write notes, open the file in a web browser.</p>
<p class="small" id="said" role="status"></p><p class="small" id="warn" hidden>This browser does not keep your notes when you close the page. Press Save my notes before you leave.</p>
<div id="toc" class="panel list" hidden></div>
<div id="mine" class="panel" hidden><label for="name">Your name</label><input type="text" id="name" maxlength="80"><div id="minel"></div>
<div class="bar"><button type="button" id="save" class="pri">Save my notes</button><button type="button" id="copy">Copy as text</button></div>
<p class="small">Nothing is sent by this page. Save my notes makes a small file: send it back to the writer. Copy as text is for a chat message.</p><textarea id="text" aria-label="Your notes as text" readonly hidden></textarea></div>
<div id="cover"><h1>{title}</h1>{hello}<p class="small">Select some words to write a note about them. Your notes and your place stay in this browser until you save them.</p></div>
{chapters}
<div id="rate" class="rate" hidden><b>How was this chapter?</b><div id="stars" class="bar"></div><label for="ratet">In a few words (you can leave it empty)</label><textarea id="ratet" maxlength="1000"></textarea></div>
<div id="move" class="bar" hidden><button type="button" id="prev" class="wide">Previous chapter</button><button type="button" id="next" class="wide pri">Next chapter</button></div></main>
<div class="sheet" id="mark" hidden><div><button type="button" class="pri">Write a note about these words</button></div></div>
<div class="sheet" id="sheet" hidden><div id="sheetin"></div></div>
<script type="application/json" id="pack">{cfg}</script><script>{js}</script></body></html>
"""


def page(pack: str, title: str, lang: str, to: str, hello: str, chapters: list[tuple[int, str, str]]) -> str:
    """`chapters` = [(number, heading, the text as safe HTML paragraphs)]."""
    e = lambda s: html.escape(str(s), quote=True)
    cfg = json.dumps({"pack": pack, "title": title, "to": to, "chapters": [n for n, _, _ in chapters],
                      "titles": [h for _, h, _ in chapters]}, ensure_ascii=False).replace("<", "\\u003c")
    sha = base64.b64encode(hashlib.sha256(JS.encode("utf-8")).digest()).decode("ascii")
    body = "\n".join(f'<section class="ch" id="ch-{n}"><h2>{e(h)}</h2>\n{text}</section>' for n, h, text in chapters)
    # one pass over the frame, so nothing in the book's text can be taken for a blank of this page
    parts = {"lang": e(lang), "hash": sha, "title": e(title), "css": CSS, "cfg": cfg, "js": JS, "chapters": body,
             "hello": f'<p class="hello">{e(hello)}</p>' if hello else ""}
    out, i = [], 0
    while True:
        a = PAGE.find("{", i)
        if a < 0:
            return "".join(out) + PAGE[i:]
        b = PAGE.index("}", a)
        out += [PAGE[i:a], parts[PAGE[a + 1:b]]]
        i = b + 1
