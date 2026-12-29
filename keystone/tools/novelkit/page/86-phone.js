/* Phone access (package H, feature 57): Read > Phone. Off by default; Start serves chapters, positions, notes and
   reactions to a phone on the home network (features/phone.py). Shows the plain-HTTP notice, the Windows Firewall
   prompt, a QR code, the address, whether a phone is connected and a Stop button. */
(function(){
"use strict";
const esc=OA.esc;let POLL=0;
const ago=s=>s<60?"just now":s<3600?Math.floor(s/60)+" min ago":Math.floor(s/3600)+" h ago";

function body(d){
 const warn=`<p class="oaphwarn">${esc(d.notice||"")}</p>`;
 if(!d.on)return warn+`<p>Read chapters, keep your place, and add notes and reactions from your phone while it is on the same Wi-Fi as this PC. Notes you add there show up here too.</p>
  <p class="mute">${esc(d.firewall||"")}</p>
  ${d.last_reason?`<p class="mute">Last session: ${esc(d.last_reason)}.</p>`:""}
  ${d.dry?`<p class="mute">This is a test run, so phone access stays off.</p>`:""}
  <div class="oaphrow"><button class="pbtn pri" id="oaphStart" ${d.dry?"disabled":""}>Start phone access</button><span class="mute">Off</span></div>`;
 const devs=(d.devices||[]).map(x=>`<div class="oaphdev">${esc(x.ip)} <span class="mute">${esc(ago(x.ago))}${x.agent?" · "+esc(x.agent.slice(0,70)):""}</span></div>`).join("");
 return warn+`<div class="oaphon"><div class="oaphqr" aria-label="QR code">${d.qr||""}</div><div class="oaphinfo">
  <p style="margin-top:0">Scan the code with your phone's camera. The link works until you press Stop, close Keystone, or nobody uses it for ${+d.idle_minutes||30} minutes. Each start makes a new link.</p>
  <div class="oaphaddr">${esc(d.address||"")}</div>
  <div class="oaphrow"><span id="oaphConn"><span class="oaphdot ${d.connected?"on":""}"></span>${d.connected?"Phone connected":"No phone connected yet"}</span>
   <span class="mute" id="oaphIdle">Stops by itself in ${Math.ceil((+d.idle_left||0)/60)} min if unused</span></div>
  <div id="oaphDevs">${devs}</div>
  <div class="oaphrow"><button class="pbtn" id="oaphCopy">Copy link</button><button class="pbtn pri danger" id="oaphStop">Stop</button></div>
  <p class="mute">${esc(d.firewall||"")}</p></div></div>`}

function render(n,d){return`<div class="ov"><section class="card span12 m12 oaph"><div class="chead"><h3>Phone access</h3></div><div id="oaphBody">${body(d)}</div></section></div>`}

function bind(root,d){
 const st=root.querySelector("#oaphStart");if(st)st.onclick=async()=>{st.disabled=true;st.textContent="Starting…";const r=await OA.call("phone.start");
  if(r.error)OA.toast(r.error,"error");if(r.on)OA.toast("Phone access is on","ok");OA.invalidate("Phone")};
 const sp=root.querySelector("#oaphStop");if(sp)sp.onclick=async()=>{sp.disabled=true;const r=await OA.call("phone.stop");OA.toast(r.error?"Could not stop: "+r.error:"Phone access stopped",r.error?"error":"ok");OA.invalidate("Phone")};
 const cp=root.querySelector("#oaphCopy");if(cp)cp.onclick=async()=>{try{await navigator.clipboard.writeText(d.url);OA.toast("Link copied","ok")}catch(e){OA.toast("Could not copy: "+(e&&e.message||e),"error")}};
 poll(root,d)}
function poll(root,d){clearInterval(POLL);POLL=0;if(!d.on)return;let last=JSON.stringify([d.on,d.url]);
 POLL=setInterval(async()=>{if(OA.tab()!=="Phone"||!root.isConnected){clearInterval(POLL);POLL=0;return}
  const r=await OA.call("phone.status");if(r.error)return;
  if(JSON.stringify([r.on,r.url])!==last){clearInterval(POLL);POLL=0;OA.invalidate("Phone");return}
  const c=root.querySelector("#oaphConn"),i=root.querySelector("#oaphIdle"),v=root.querySelector("#oaphDevs");
  if(c)c.innerHTML=`<span class="oaphdot ${r.connected?"on":""}"></span>${r.connected?"Phone connected":"No phone connected yet"}`;
  if(i)i.textContent=`Stops by itself in ${Math.ceil((+r.idle_left||0)/60)} min if unused`;
  if(v)v.innerHTML=(r.devices||[]).map(x=>`<div class="oaphdev">${esc(x.ip)} <span class="mute">${esc(ago(x.ago))}${x.agent?" · "+esc(x.agent.slice(0,70)):""}</span></div>`).join("")},3000)}

OA.view({name:"Phone",group:"Read",global:true,order:90,load:()=>OA.call("phone.status"),render,after:(root,n,d)=>bind(root,d)});
})();
