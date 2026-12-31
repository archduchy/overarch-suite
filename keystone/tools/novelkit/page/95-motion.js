/* Overarch motion: shapes that morph. One motion system for the desktop app (views, tabs, dropdowns, dialogs, reader,
   panels, lists, switches); done from here by observing the page and wrapping reachable globals (render, placeLens,
   tabStrip, ddOpen, ddClose, ddAct, openChapter); no other file depends on it.
   Rules it keeps (docs/overarch-features-spec.md, "Motion"). Things change where they stand; travel is capped at
   TRAVEL px. What a piece does (plan()):
   1. same thing, new place (same id, data key or title): it slides there if that is at most TRAVEL px, and reshapes
      if its size changed; a longer trip is a morph at the destination (the old spot squeezes away);
   2. a different or new thing in that spot: its outline morphs from the old piece's shape (width, height and corners
      each on their own; a flat bar when the two are nearly the same) into its own, the old shape first pulled to
      within TRAVEL px of the new box (pull()). The content sits still at its final
      size inside the opening shape (clip-path inset ... round r plus a translate), never squashed;
   3. an old piece with nothing replacing it: a plain box in its colour, behind the new screen, squeezes shut away
      from the nearest new piece and is gone in the first 45% of the time; it takes no clicks;
   4. same thing, same place, same size: it stays still.
   At most 16 moving pieces (a list or table is one piece), each warping box drawn by a shell of canvas slices (see
   makeShell); at most 4 squeezing boxes. Nothing passes its target and comes back (no bounce). 220 to 480 ms.
   Never in the way: no fill "forwards", a watchdog finishes anything still running, a new action continues from the
   current shape, a failure only logs. Closing popups squeeze back into what opened them (the popup itself is closed
   at once; a stand-in squeezes). A bar that stays but changes size (the second tab row from group to group, pills,
   the picker) stretches or compresses; it never replays its opening.
   No screen-wide slide-ins: a whole screen or block opens in place out of a flat bar (openWhole). Only the selection
   lens, the segment pills, switch thumbs and the dropdown highlight glide to what was picked.
   Reduced motion (Windows, or the reduce_motion setting) = a short fade or nothing. Hidden window = no motion. */
(function(){
"use strict";

/* ---------- core: no DOM, unit-tested through node (tools/tests/test_motion.py) ---------- */
const DEF={fast:160,small:220,mid:280,panel:320,slow:360,exit:220,warp:440,cap:480,fade:120};
/* the farthest anything travels (px): a shape may start at most this far outside the box it ends as */
const TRAVEL=40;
/* the only properties motion may animate: everything else repaints on every frame */
/* clipPath draws the morphing outline (inset ... round r); width only for the small pills */
/* --oa-pin (a registered, non-inherited number that draws nothing): an effect that has it runs on the main thread. A
   panel's clip-path outline and the rim shell drawn on it both carry it, so the two are sampled in the same frame and
   never drift apart (a clip on the main thread falls behind a rim on the compositor) */
const ALLOWED=new Set(["transform","translate","scale","rotate","opacity","clipPath","width","transformOrigin","offset","easing","composite","--oa-pin"]);
const allowed=fr=>Array.isArray(fr)&&fr.length>0&&fr.every(k=>k&&Object.keys(k).every(p=>ALLOWED.has(p)));
/* A run whose keyframes are all the same (a part that holds still while the rest of its shape moves) is not composited:
   Chromium runs it on the main thread, and one such run makes every frame of the change a main-thread frame that
   recalculates the style of every animated element. A 0.01 px (or 0.001 opacity) difference in its first frame keeps it
   on the compositor; the last frame is untouched. */
function nudge(fr){if(!Array.isArray(fr)||fr.length<2)return fr;
 const sig=k=>JSON.stringify(Object.keys(k).filter(p=>p!=="offset"&&p!=="easing"&&p!=="composite").sort().map(p=>[p,k[p]]));
 const s0=sig(fr[0]);if(!fr.every(k=>sig(k)===s0))return fr;const k0=Object.assign({},fr[0]);let did=false;
 if(typeof k0.transform==="string"){k0.transform="translateX(0.01px) "+(k0.transform==="none"?"":k0.transform);did=true}
 else if(typeof k0.translate==="string"){const m=k0.translate.match(/^(-?[\d.]+)px(.*)$/);if(m){k0.translate=(+m[1]+.01).toFixed(3)+"px"+m[2];did=true}
  else if(k0.translate==="none"){k0.translate="0.01px 0px";did=true}}
 else if(k0.opacity!=null){const v=+k0.opacity;k0.opacity=v>=.5?v-.001:v+.001;did=true}
 return did?[k0,...fr.slice(1)]:fr}
function makeCore(env){
 const T=Object.assign({},DEF,env.tokens||{}),chans=new Map(),ghosts=new Set(),stats={started:0,finished:0,cancelled:0,forced:0,ghosts:0,skipped:0,refused:0};
 function mode(){if(env.hidden())return"off";const s=env.settings()||{};if(s.motion==="off")return"off";
  if(s.reduce_motion===true||s.motion==="reduced"||env.reducedSys())return"reduced";return"full"}
 const chan=c=>{let s=chans.get(c);if(!s)chans.set(c,s=new Set());return s};
 const opOnly=fr=>{const o=fr.map(k=>k&&("opacity" in k)?Object.assign({opacity:k.opacity},"offset" in k?{offset:k.offset}:{}):null);return o.length&&o.every(Boolean)?o:null};
 function done(rec,how){const s=chans.get(rec.c);if(!s||!s.has(rec))return false;s.delete(rec);env.clearTimeout(rec.timer);stats[how]++;
  if(rec.onEnd){try{rec.onEnd(how)}catch(e){console.error("motion: onEnd",e)}}return true}
 /* run(channel, element, keyframes, {duration, delay, easing, exit, still, pseudo, pin, onEnd}) -> Animation or null.
    pin: keep it on the main thread (see --oa-pin), in step with another pinned run started in the same frame.
    exit: a closing animation (skipped in reduced mode: the caller hides at once); still: a pure movement with no fade
    (skipped in reduced mode). onEnd runs once, also when the run is refused or skipped (how = "skipped"). */
 function run(c,el,frames,o){o=o||{};const m=mode(),skip=how=>{stats[how]++;if(o.onEnd){try{o.onEnd("skipped")}catch(e){console.error("motion: onEnd",e)}}return null};
  if(!allowed(frames))return skip("refused");
  if(m==="off"||!el||typeof el.animate!=="function")return skip("skipped");
  let fr=frames,dur=Math.min(T.cap,Math.max(0,o.duration==null?T.mid:+o.duration)),delay=Math.max(0,+o.delay||0);
  if(m==="reduced"){if(o.exit||o.still)return skip("skipped");fr=opOnly(frames);if(!fr)return skip("skipped");dur=Math.min(dur,T.fade);delay=0}
  if(delay+dur>T.cap)delay=Math.max(0,T.cap-dur);
  /* measuring only (self-test "frames" mode, window.__oaVariant): leave out one cost at a time */
  const V=env.variant?env.variant():"";if(V){if(/nopin/.test(V))o=Object.assign({},o,{pin:false});if(/noold/.test(V)&&c==="view-old")return skip("skipped");if(/nowidth/.test(V)&&fr.some(k=>k&&"width" in k))return skip("skipped");if(/nochrome/.test(V)&&/^(chrome|ctrl|subbar|sublens|lens)$/.test(c))return skip("skipped");if(/nowin/.test(V)&&(c==="view"||c==="view-old"))return skip("skipped");if(/notitle/.test(V)&&c==="chrome")return skip("skipped");if(/nosubbar/.test(V)&&c==="subbar")return skip("skipped");if(/nolens/.test(V)&&/^(lens|sublens|seg)$/.test(c))return skip("skipped");if(/noctrl/.test(V)&&c==="ctrl")return skip("skipped");if(/noshell/.test(V)&&c==="view-sh"||/noshell/.test(V)&&c==="view-sq")return skip("skipped");
   if(/noclip/.test(V)&&fr.some(k=>k&&k.clipPath)){fr=fr.map(k=>{const x=Object.assign({},k);delete x.clipPath;return x});if(fr.every(k=>Object.keys(k).every(p=>p==="offset")))return skip("skipped")}}
  if(o.pin&&m==="full"){const n=fr.length;fr=fr.map((k,i)=>Object.assign({},k,{"--oa-pin":String(n>1?+(i/(n-1)).toFixed(4):1)}))}
  else fr=nudge(fr);
  /* fill "backwards" on every run, also with no delay: a run's start time is set when its frame is committed, and after
     a stalled main thread a frame can be drawn with the run's current time a hair below 0 (its before phase). With fill
     "none" that frame draws every element of the change at rest: the old and the new page title both fully shown. Never
     "forwards": a stopped run shows the real state. */
  const opts={duration:dur,delay,easing:m==="reduced"?"ease":(o.easing||(frames.linear?"linear":env.ease)||"ease"),fill:"backwards"};if(o.pseudo)opts.pseudoElement=o.pseudo;
  let a;try{a=el.animate(fr,opts)}catch(e){return skip("skipped")}
  const rec={a,c,el,timer:0,onEnd:o.onEnd||null};chan(c).add(rec);stats.started++;
  a.onfinish=()=>done(rec,"finished");a.oncancel=()=>done(rec,"cancelled");
  arm(rec,delay+dur+150);
  return a}
 function arm(rec,ms){rec.timer=env.setTimeout(()=>{const s=chans.get(rec.c);if(s&&s.has(rec)){stats.forced++;try{rec.a.finish()}catch(e){try{rec.a.cancel()}catch(_){}}done(rec,"finished")}},ms)}

 function cancel(c){const s=chans.get(c);if(!s)return 0;let n=0;for(const rec of[...s]){n++;try{rec.a.cancel()}catch(e){}done(rec,"cancelled")}return n}
 function finishAll(){let n=0;for(const[c,s]of chans)for(const rec of[...s]){n++;try{rec.a.finish()}catch(e){try{rec.a.cancel()}catch(_){}}done(rec,"finished")}dropGhosts();return n}
 /* ghosts: a removed dialog playing its own close; removed when done, when its channel gets a new action, or after `ms` */
 function addGhost(c,node,ms){const g={c,node,timer:0};ghosts.add(g);stats.ghosts++;
  g.timer=env.setTimeout(()=>dropGhost(g),Math.min(600,Math.max(0,+ms||0)+150));return g}
 function dropGhost(g){if(!ghosts.has(g))return;ghosts.delete(g);env.clearTimeout(g.timer);try{g.node.remove()}catch(e){}}
 function dropGhosts(c){for(const g of[...ghosts])if(c==null||g.c===c)dropGhost(g)}
 const running=c=>c==null?[...chans.values()].reduce((a,s)=>a+s.size,0):(chans.get(c)||{size:0}).size;
 const anims=c=>[...chans.entries()].filter(([k])=>c==null||k===c).flatMap(([,s])=>[...s].map(r=>r.a));
 return{T,mode,run,cancel,finishAll,addGhost,dropGhost,dropGhosts,running,anims,ghostCount:c=>[...ghosts].filter(g=>c==null||g.c===c).length,stats}}

/* moving right through the tabs = +1 (the new view comes in from the right), left = -1, unknown or same = 0 */
function direction(from,to,order){const a=order.indexOf(from),b=order.indexOf(to);return a<0||b<0||a===b?0:b>a?1:-1}
/* the elements of a list that are on screen, in order; stops measuring past the fold; more than `most` gives null */
function onScreen(els,c,most){const out=[];for(const el of els){const r=el.getBoundingClientRect();if(r.top>=c.bottom)break;
  if(r.width>0&&r.height>0&&r.bottom>c.top&&r.right>c.left&&r.left<c.right){out.push(el);if(out.length>most)return null}}return out}
const clampv=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
/* start transform for a piece whose visible box is n and whose old box was o (both {left,top,width,height}; n.y0 =
   how far below the element's own top its visible part starts). Origin is the element's top left. The scale is held
   within 1 +- lim per axis and the two axes within `aniso` of each other, so text never looks stretched. */
function morph(o,n,lim,aniso){lim=lim==null?.1:lim;aniso=aniso==null?.06:aniso;
 let sx=clampv(o.width/Math.max(1,n.width),1-lim,1+lim),sy=clampv(o.height/Math.max(1,n.height),1-lim,1+lim);
 const g=Math.sqrt(sx*sy),k=Math.exp(clampv(Math.log(sx/sy),-aniso,aniso)/2);sx=g*k;sy=g/k;
 const y0=n.y0||0,tx=o.left+o.width/2-(n.left+sx*n.width/2),ty=o.top-n.top+y0-sy*y0;
 return{tx:+tx.toFixed(1),ty:+ty.toFixed(1),sx:+sx.toFixed(4),sy:+sy.toFixed(4)}}
/* pair new pieces with old ones: same key first, then reading order, then the nearest old piece. Returns, for each new
   piece, the index of its old piece or -1 when there are no old pieces at all */
function pair(olds,news){const out=news.map(()=>-1);if(!olds.length)return out;const used=new Set();
 const byKey=new Map();olds.forEach((o,i)=>{if(o.key!=null&&!byKey.has(o.key))byKey.set(o.key,i)});
 news.forEach((n,i)=>{if(n.key==null)return;const j=byKey.get(n.key);if(j!=null&&!used.has(j)){out[i]=j;used.add(j)}});
 const freeO=olds.map((o,i)=>i).filter(i=>!used.has(i));let k=0;const ord=[];
 news.forEach((n,i)=>{if(out[i]<0&&k<freeO.length){out[i]=freeO[k++];ord.push(i)}});
 const cx=r=>[r.left+r.width/2,r.top+Math.min(r.height,400)/2];
 /* reading order is the start; then two paths that cross (centre to centre) swap their old pieces, which always
    makes both shorter, until none cross: boxes never pass through each other on the way */
 const P=i=>{const[a,b]=cx(news[i].r),[c,d]=cx(olds[out[i]].r);return[c,d,a,b]};
 const crs=(p,q)=>{const o=(ax,ay,bx,by,cx_,cy_)=>Math.sign((bx-ax)*(cy_-ay)-(by-ay)*(cx_-ax));
  return o(p[0],p[1],p[2],p[3],q[0],q[1])*o(p[0],p[1],p[2],p[3],q[2],q[3])<0&&o(q[0],q[1],q[2],q[3],p[0],p[1])*o(q[0],q[1],q[2],q[3],p[2],p[3])<0};
 for(let pass=0,better=true;better&&pass<40;pass++){better=false;
  for(let x=0;x<ord.length;x++)for(let y=x+1;y<ord.length;y++){const i=ord[x],m=ord[y];if(crs(P(i),P(m))){const t=out[i];out[i]=out[m];out[m]=t;better=true}}}
 news.forEach((n,i)=>{if(out[i]>=0)return;const[a,b]=cx(n.r);let best=0,bd=1e18;olds.forEach((o,j)=>{const[c,d]=cx(o.r);const dd=(a-c)**2+(b-d)**2;if(dd<bd){bd=dd;best=j}});out[i]=best});
 return out}
/* a pill (tab lens, segmented choice) going from (x0,w0) to (x1,w1): it slides and changes its real width (round ends
   stay round). The leading edge runs ahead, the trailing edge catches up. */
function pillFrames(x0,w0,x1,w1,y){y=y||0;const f=(x,w)=>({transform:`translate(${+x.toFixed(1)}px,${y}px)`,width:`${+w.toFixed(1)}px`});
 const right=x1>x0,l0=x0,r0=x0+w0,l1=x1,r1=x1+w1;
 const lm=right?l0+(l1-l0)*.38:l0+(l1-l0)*.72,rm=right?r0+(r1-r0)*.72:r0+(r1-r0)*.38;
 return[f(x0,w0),Object.assign(f(lm,Math.max(4,rm-lm)),{offset:.45}),f(x1,w1)]}
const px=v=>+(+v).toFixed(1)+"px";
const inset=(t,r,b,l,rad)=>`inset(${px(t)} ${px(r)} ${px(b)} ${px(l)} round ${px(Math.max(0,rad))})`;
/* ---------- the warp: one outline going from one rectangle to another ----------
   The two axes run on their own curves so the aspect ratio visibly changes on the way, as one flowing movement: the
   axis whose size changes less leads (fast start, soft stop by 80%), the other follows (soft start from 5%, fastest
   at about a third, soft stop at 100%). Both only ever move towards their target: nothing passes it and comes back.
   A thin wide bar opening into a card: the width settles first while the height opens; a tall narrow pill becoming
   a wide low card: the other way round. */
const clamp01=t=>t<=0?0:t>=1?1:t;
const lead=t=>{t=clamp01(t/.8);return 1-Math.pow(1-t,3)};
/* soft start, soft stop, monotonic: f'(s) = 12 s (1-s)^2 */
const follow=t=>{const s=clamp01((t-.05)/.95);return 1-Math.pow(1-s,3)*(1+3*s)};
const easeIn=t=>{t=clamp01(t);return t*t},smooth=t=>{t=clamp01(t);return t*t*(3-2*t)};
function edge(a,b,p){return a+(b-a)*clamp01(p)}
function segRect(A,B,t,mode,xl){let px_,py_;
 if(mode==="in"){const a=easeIn(t/.7),b=easeIn((t-.3)/.7);px_=xl?a:b;py_=xl?b:a}
 else if(mode==="smooth"){px_=py_=smooth(t)}
 else{const a=lead(t),b=follow(t);px_=xl?a:b;py_=xl?b:a}
 const L=edge(A.left,B.left,px_),Rr=edge(A.left+A.width,B.left+B.width,px_),T0=edge(A.top,B.top,py_),Bo=edge(A.top+A.height,B.top+B.height,py_);
 return{left:L,top:T0,width:Math.max(0,Rr-L),height:Math.max(0,Bo-T0),p:(clamp01(px_)+clamp01(py_))/2}}
/* nearly the same size (a different thing in about the same box): squeezing through a flat bar is what makes it read */
const similar=(a,b)=>Math.abs(a.width-b.width)<.15*Math.max(a.width,b.width)&&Math.abs(a.height-b.height)<.15*Math.max(a.height,b.height);
const flatBar=o=>({left:o.left,top:o.top,width:o.width,height:Math.min(o.height,10)});
/* samples of the outline from F (corner radius r0) to G (r1): [{t,left,top,width,height,r}], n+1 of them over the time,
   closer together at the start where it moves fastest (t = (i/n)^1.3: few keyframes, so a change starts at once).
   o.via: squeeze into a lower, narrower box (half the height) halfway between the two (by 25%), then open into G.
   o.exit: collapse into G with an accelerating curve, o.lead ("x" or "y") first. */
function warpSamples(F,G,r0,r1,o){o=o||{};const n=o.n||20,out=[];
 /* o.one (the app's motion): every edge and the corners go straight from F to G,
    evenly sampled in progress; the effect's own easing (the one curve, EASE) gives the timing. No flat bar, no lead axis */
 if(o.one){const E=G;for(let i=0;i<=n;i++){const t=+(i/n).toFixed(4),l=(a,b)=>a+(b-a)*t;
   const s=i===n?{left:E.left,top:E.top,width:Math.max(0,E.width),height:Math.max(0,E.height)}:{left:l(F.left,G.left),top:l(F.top,G.top),width:Math.max(0,l(F.width,G.width)),height:Math.max(0,l(F.height,G.height))};
   out.push({t,left:+s.left.toFixed(2),top:+s.top.toFixed(2),width:+s.width.toFixed(2),height:+s.height.toFixed(2),r:+Math.max(0,Math.min(l(r0,r1),s.width/2,s.height/2)).toFixed(2)})}
  out.one=true;return out}
 const lx=Math.abs(Math.log(Math.max(1,G.width)/Math.max(1,F.width))),ly=Math.abs(Math.log(Math.max(1,G.height)/Math.max(1,F.height)));
 const xl=o.lead?o.lead==="x":lx<=ly;
 let bar=null,rb=0;if(o.via){const cx=(F.left+F.width/2+G.left+G.width/2)/2,cy=(F.top+F.height/2+G.top+G.height/2)/2;
  /* the bar lies within the two boxes together (never wider than the wider one, never outside both) */
  const ul=Math.min(F.left,G.left),ur=Math.max(F.left+F.width,G.left+G.width),ut=Math.min(F.top,G.top),ub=Math.max(F.top+F.height,G.top+G.height);
  const w=Math.min(.86*Math.max(F.width,G.width),ur-ul),h=Math.min(Math.max(6,.5*Math.min(F.height,G.height)),ub-ut);
  bar={left:clampv(cx-w/2,ul,ur-w),top:clampv(cy-h/2,ut,ub-h),width:w,height:h};rb=Math.min(r0,r1,h/2)}
 for(let i=0;i<=n;i++){const t=+Math.pow(i/n,1.3).toFixed(4);let s,rr;
  if(bar){if(t<=.25){s=segRect(F,bar,t/.25,"smooth",true);rr=r0+(rb-r0)*s.p}else{s=segRect(bar,G,(t-.25)/.75,"flow",true);rr=rb+(r1-rb)*s.p}}
  else{s=segRect(F,G,t,o.exit?"in":"flow",xl);rr=r0+(r1-r0)*s.p}
  if(i===n&&!o.exit)s={left:G.left,top:G.top,width:G.width,height:G.height};
  out.push({t,left:+s.left.toFixed(2),top:+s.top.toFixed(2),width:+s.width.toFixed(2),height:+s.height.toFixed(2),r:+Math.max(0,Math.min(rr,s.width/2,s.height/2)).toFixed(2)})}
 return out}
/* the time (0..1) from which the outline holds box G for good (tol px of give) */
function revealAt(S,G,tol){tol=tol==null?7:tol;const inn=s=>s.left<=G.left+tol&&s.top<=G.top+tol&&s.left+s.width>=G.left+G.width-tol&&s.top+s.height>=G.top+G.height-tol;
 for(let i=S.length-1;i>=0;i--)if(!inn(S[i]))return i+1<S.length?S[i+1].t:1;return 0}
/* when part G lies inside the outline for good, counting the round corners. It must be m px inside, or as far
   inside as it is in the final outline (a part flush with the edge only needs the edge there, 1.5 px either way) */
function partAt(S,G,m){m=m==null?2:m;const E=S[S.length-1],ec=Math.max(0,E.r||0)*.3;
 const l=Math.max(G.left,E.left),t=Math.max(G.top,E.top),r=Math.min(G.left+G.width,E.left+E.width),b=Math.min(G.top+G.height,E.top+E.height);
 if(r<=l||b<=t)return 1;
 const nl=Math.min(m,l-E.left)-1.5,nt=Math.min(m,t-E.top)-1.5,nr=Math.min(m,E.left+E.width-r)-1.5,nb=Math.min(m,E.top+E.height-b)-1.5;
 const cornerFree=!((l<E.left+ec||r>E.left+E.width-ec)&&(t<E.top+ec||b>E.top+E.height-ec));
 const inn=s=>{if(!(s.left+nl<=l&&s.top+nt<=t&&s.left+s.width-nr>=r&&s.top+s.height-nb>=b))return false;if(!cornerFree)return true;const c=Math.max(0,s.r||0)*.3;
  return !((l<s.left+c||r>s.left+s.width-c)&&(t<s.top+c||b>s.top+s.height-c))};
 for(let i=S.length-1;i>=0;i--)if(!inn(S[i]))return i+1<S.length?S[i+1].t:1;return 0}
/* ---------- the content of a warping box rides inside its outline ----------
   The outline at time t, linear between samples (as the shell draws it). The content keeps its size and is moved with
   the outline (a translate), anchored to its top left corner (ax "l"/"r", ay "t"/"b"), so each part can come in as
   soon as there is room for it in the box, in reading order, instead of waiting until the box has reached its place */
function sampleAt(S,t){if(t<=S[0].t)return S[0];for(let i=1;i<S.length;i++)if(S[i].t>=t){const a=S[i-1],b=S[i],f=(t-a.t)/Math.max(1e-6,b.t-a.t),l=(x,y)=>x+(y-x)*f;
  return{t,left:l(a.left,b.left),top:l(a.top,b.top),width:l(a.width,b.width),height:l(a.height,b.height),r:l(a.r||0,b.r||0)}}return S[S.length-1]}
/* lockX: on a screen change content never rides sideways */
function anchorOf(S,G,lockX){return lockX?{ax:"l",ay:"t",lockX:true}:{ax:"l",ay:"t"}}
/* how far the content is moved along with the outline: never more than TRAVEL px (a big old box shrinking into a small
   new one only uncovers it; a part waits until it fits) */
function shiftAt(s,G,an){const x=an.lockX?0:an.ax==="r"?s.left+s.width-G.left-G.width:s.left-G.left,y=an.ay==="b"?s.top+s.height-G.top-G.height:s.top-G.top,k=Math.min(1,TRAVEL/Math.max(1e-9,Math.hypot(x,y)));
 return{dx:x*k,dy:y*k}} /* capped by distance, not per axis (40 px across and down is 57 px) */
/* the time (0..1) from which part g (at rest inside box G), riding with the outline, lies inside it for good: m px in,
   or as far in as it is at rest */
function fitAt(S,G,g,an,m){m=m==null?3:m;const gap=a=>Math.min(m,a)-1.5;
 const ml=gap(g.left-G.left),mr=gap(G.left+G.width-g.left-g.width),mt=gap(g.top-G.top),mb=gap(G.top+G.height-g.top-g.height);
 const ok=s=>{const d=shiftAt(s,G,an),l=g.left+d.dx,t=g.top+d.dy;return l>=s.left+ml-.01&&l+g.width<=s.left+s.width-mr+.01&&t>=s.top+mt-.01&&t+g.height<=s.top+s.height-mb+.01};
 const N=120;for(let i=N;i>=0;i--)if(!ok(sampleAt(S,i/N)))return i===N?1:(i+1)/N;return 0}
/* the outline s as a clip-path on an element whose box at rest is b, moved by d */
const outlineClip=(s,b,d)=>{d=d||{dx:0,dy:0};const l=b.left+d.dx,t=b.top+d.dy;return inset(s.top-t,l+b.width-s.left-s.width,t+b.height-s.top-s.height,s.left-l,s.r||0)};
/* keyframes of a part riding with the outline, coming in (opacity, scale .9 to 1; with an.lockX, a screen change, no
   scale: a scale pulled its headings sideways, and one on a single axis squashed its icons) from tin over dd (0..1). Before
   tin it is invisible and holds still where it will appear (a hidden layer that moves costs as much as a shown one).
   clip (the element's box at rest): the element is also cut to the outline (a whole piece riding in its own box) */
function rideFrames(S,G,an,tin,dd,clip){const ts=[...new Set(S.map(s=>s.t).filter(t=>t>tin).concat([0,tin,Math.min(1,tin+dd)]))].sort((a,b)=>a-b),out=[];
 for(const t of ts){const s=sampleAt(S,Math.max(t,tin)),d=shiftAt(s,G,an),k=dd>0?clamp01((t-tin)/dd):(t>=tin?1:0),e=1-(1-k)*(1-k);
  const f={translate:`${px(d.dx)} ${px(d.dy)}`,opacity:+e.toFixed(3),scale:an.lockX?"1":String(+(.9+.1*e).toFixed(4)),offset:+t.toFixed(5)};if(clip)f.clipPath=outlineClip(s,clip,d);out.push(f)}
 out[0].offset=0;out[out.length-1]=Object.assign({},out[out.length-1],{translate:"0px 0px",opacity:1,scale:"1",offset:1});out.linear=true;return out}
/* the outline as a clip-path on the piece itself (which stays still): its parts are cut where they pass the outline */
function pieceClip(S,b){const out=S.map(s=>({clipPath:outlineClip(s,b),offset:s.t}));out[0].offset=0;out[out.length-1].offset=1;out.linear=true;return out}
/* the top of the first line of a part: what must have room before the part comes in (the rest is uncovered as the
   outline grows; the piece is cut to the outline, so a part never shows outside it) */
const leadOf=(g,an)=>{const w=Math.min(g.width,96),h=Math.min(g.height,14);return{left:an.ax==="r"?g.left+g.width-w:g.left,top:an.ay==="b"?g.top+g.height-h:g.top,width:w,height:h}};
/* a shell draws a tile's box with transforms only (no repaint, no re-raster), as 9 slices of a resting copy of the
   tile (its own fill, border, rim and shadow): 4 corners of a fixed size that only move, 4 edges stretched only along
   their own length (a slice 1 px long: the same all along, so nothing looks stretched), and the middle (plain fill).
   The rim stays its real thickness and the shadow its real size; while the box is smaller than its two corners, the
   corners shrink as a whole (k). Each window reaches E px outside the box (the shadow) and R px in (the corner).
   The edges and middle are drawn at their longest length (Lx, Ly) and only ever scaled down, so they are drawn once
   at full size (a layer scaled up would be redrawn huge). Returns the keyframes of the 9 windows: [middle, top,
   bottom, left, right, top-left, top-right, bottom-left, bottom-right], with .Lx and .Ly. (ox, oy) = the layer's origin. */
function shellFrames(S,R,E,ox,oy,unit){ox=ox||0;oy=oy||0;R=Math.max(2,R||0);E=Math.max(0,E||0);const f=v=>+v.toFixed(2),g=v=>+Math.max(1e-4,v).toFixed(5);
 const kk=s=>Math.min(1,Math.max(0,s.width)/(2*R),Math.max(0,s.height)/(2*R));
 /* unit: the edges and middle are 1 px textures the GPU stretches (canvas slices), else drawn at their longest */
 const Lx=unit?1:Math.max(1,Math.ceil(Math.max(...S.map(s=>Math.max(0,s.width)-2*R*kk(s)+1)))),Ly=unit?1:Math.max(1,Math.ceil(Math.max(...S.map(s=>Math.max(0,s.height)-2*R*kk(s)+1))));
 const tr=(x,y,sx,sy)=>`translate(${f(x-ox)}px,${f(y-oy)}px) scale(${g(sx)},${g(sy)})`,out=[[],[],[],[],[],[],[],[],[]];
 S.forEach(s=>{const off=s.t,L=s.left,T=s.top,W=Math.max(0,s.width),H=Math.max(0,s.height),k=kk(s),r=R*k,e=E*k,iw=(W-2*r+1)/Lx,ih=(H-2*r+1)/Ly;
  const p=(i,x,y,sx,sy)=>out[i].push({transform:tr(x,y,sx,sy),offset:off});
  p(0,L+r-.5,T+r-.5,iw,ih);p(1,L+r-.5,T-e,iw,k);p(2,L+r-.5,T+H-r,iw,k);p(3,L-e,T+r-.5,k,ih);p(4,L+W-r,T+r-.5,k,ih);
  p(5,L-e,T-e,k,k);p(6,L+W-r,T-e,k,k);p(7,L-e,T+H-r,k,k);p(8,L+W-r,T+H-r,k,k)});
 out.forEach(fr=>{fr.linear=!S.one});out.Lx=Lx;out.Ly=Ly;return out}
/* one shape drawn whole, rim and shadow included, on the layer's three levels (the animation count
   sets how late a screen change's first moved frame comes). Ten slices: 0 and 9 are the fill as a cross (0 full height between the corners, 9 full
   width between them; `hi` keeps a border or inner highlight on view), 1-4 the edges (rim, shadow, a fill band), 5-8
   the corners. The layer paints all corners first, then all edges, then all fills (z-index by slice, `.oa-lv`), so where
   shapes touch or overlap the fills cover the rims inside and one rim and one shadow show around their union. A tile
   joined to a neighbour (S.ext: the neighbour's size over its own, per joined side) reaches into it with its fill and
   its edges, so no corner or rim line shows inside the group; the reach is gone after the first 40 % of the divide */
function soloFrames(S,R,E,ox,oy,hi){ox=ox||0;oy=oy||0;R=Math.max(2,R||0);E=Math.max(0,E||0);hi=Math.max(0,hi||0);const f=v=>+v.toFixed(2),g=v=>+Math.max(1e-4,v).toFixed(5);
 const kk=s=>Math.min(1,Math.max(0,s.width)/(2*R),Math.max(0,s.height)/(2*R)),X=S.ext||null;
 /* S.extFrom (a leaving row): joined from that sample on, so the reach grows in over the last 40 % before it */
 const xf=S.extFrom;
 let Q=S;if(X&&xf!=null){Q=[];S.forEach((s,i)=>{const b=S[i+1];Q.push(s);if(b&&s.t<xf-1e-9&&b.t>=xf-1e-9){const u=s.t+(b.t-s.t)*.6,l=(p,q)=>p+(q-p)*.6;
   Q.push({t:+u.toFixed(5),left:l(s.left,b.left),top:l(s.top,b.top),width:l(s.width,b.width),height:l(s.height,b.height),r:l(s.r,b.r),off:1})}})}
 else if(X){Q=[];S.forEach((s,i)=>{const b=S[i+1];Q.push(s);if(b&&s.t<1&&!(b.t<1)){const u=s.t+(b.t-s.t)*.4,l=(p,q)=>p+(q-p)*.4;
   Q.push({t:+u.toFixed(5),left:l(s.left,b.left),top:l(s.top,b.top),width:l(s.width,b.width),height:l(s.height,b.height),r:l(s.r,b.r),off:1})}})}
 const tr=(x,y,sx,sy)=>`translate(${f(x-ox)}px,${f(y-oy)}px) scale(${g(sx)},${g(sy)})`,out=[[],[],[],[],[],[],[],[],[],[]];
 Q.forEach(s=>{const off=s.t,L=s.left,T=s.top,W=Math.max(0,s.width),H=Math.max(0,s.height),k=kk(s),r=R*k,e=E*k,h=Math.min(hi,r);
  /* the reach past each joined side: the corner and its shadow, at most what the neighbour has before its far corner */
  const on=X&&!s.off&&(xf!=null?s.t>=xf-1e-9:s.t<1),z=r+e,xs=d=>on&&X[d]?Math.max(0,Math.min(z,X[d]*(d==="l"||d==="r"?W:H)-r)):0,xl=xs("l"),xr=xs("r"),xt=xs("t"),xb=xs("b");
  const p=(i,x,y,sx,sy)=>out[i].push({transform:tr(x,y,sx,sy),offset:off});
  const hl=xl?-xl:h,hr=xr?-xr:h,ht=xt?-xt:h,hb=xb?-xb:h;
  p(0,L+r-.5-xl,T+ht,W-2*r+1+xl+xr,Math.max(0,H-ht-hb));p(9,L+hl,T+r-.5-xt,Math.max(0,W-hl-hr),H-2*r+1+xt+xb);
  p(1,L+r-.5-xl,T-e,W-2*r+1+xl+xr,k);p(2,L+r-.5-xl,T+H-r,W-2*r+1+xl+xr,k);p(3,L-e,T+r-.5-xt,k,H-2*r+1+xt+xb);p(4,L+W-r,T+r-.5-xt,k,H-2*r+1+xt+xb);
  p(5,L-e,T-e,k,k);p(6,L+W-r,T-e,k,k);p(7,L-e,T+H-r,k,k);p(8,L+W-r,T+H-r,k,k)});
 out.forEach(fr=>{fr.linear=!S.one});out.Lx=1;out.Ly=1;return out}
/* how far a box-shadow list reaches past the box (px) */
function shadowReach(bs){if(!bs||bs==="none")return 0;let m=0;
 for(const one of bs.split(/,(?![^(]*\))/)){if(/\binset\b/.test(one))continue;const n=(one.replace(/(rgba?|hsla?|color|oklch|lab|lch)\([^)]*\)/g,"").match(/-?[\d.]+px/g)||[]).map(parseFloat);
  const x=n[0]||0,y=n[1]||0,b=n[2]||0,sp=n[3]||0;m=Math.max(m,Math.max(Math.abs(x),Math.abs(y))+b+sp)}return Math.min(48,Math.ceil(m)+1)}
/* where a leaving box goes: a thin line on the edge that faces the nearest new piece */
function squeezeTo(r,side){return side==="top"?{left:r.left+r.width*.3,top:r.top,width:r.width*.4,height:0}:side==="bottom"?{left:r.left+r.width*.3,top:r.top+r.height,width:r.width*.4,height:0}
 :side==="left"?{left:r.left,top:r.top+r.height*.3,width:0,height:r.height*.4}:{left:r.left+r.width,top:r.top+r.height*.3,width:0,height:r.height*.4}}
/* a whole rectangle as a visible box */
const vbox=r=>({left:r.left,top:r.top,width:r.width,height:r.height,y0:0,full:r.height});
/* the same warp as a clip-path outline on one real element (a menu, dialog, panel, fold-out): its visible box n
   ({left,top,width,height,y0,full}) opening out of rectangle F (o.back: closing into F). The content stays at its size;
   where the outline lies outside the element's own box the element is moved along (a translate) to keep it inside.
   The last frame lies `pad` outside the box so its shadow is never cut at rest. Sampled: play it with a linear easing. */
function warpClip(F,n,r0,r1,pad,o){pad=pad==null?48:pad;o=o||{};const y0=n.y0||0,full=n.full||n.height+y0;
 /* o.start (closing only): the outline it closes from when that is not the whole box (a close that takes over a running open) */
 const S=o.back?warpSamples(o.start||n,F,r1,r0,{exit:true,n:o.n||20,lead:o.lead}):warpSamples(F,n,r0,r1,{n:o.n||24,via:o.via,lead:o.lead});
 /* fr.S: the outline on screen at each sample (for a shell drawing the rim on it). o.R: the corners are those of a
    shell of corner radius R (R, or less while the outline is smaller than two corners) */
 /* o.inside (a panel whose rim a shell draws): the outline is the shape cut to the panel's own box, so the rim is never
    drawn where the panel has no body and nothing moves */
 const scr=[];const fr=S.map((s,i)=>{let w,h,l,t,dx=0,dy=0;
  if(o.inside){l=clampv(s.left,n.left,n.left+n.width);t=clampv(s.top,n.top,n.top+n.height);w=Math.max(0,clampv(s.left+s.width,n.left,n.left+n.width)-l);h=Math.max(0,clampv(s.top+s.height,n.top,n.top+n.height)-t)}
  else{w=Math.min(s.width,n.width+2*pad);h=Math.min(s.height,n.height+2*pad);l=s.left+(s.width-w)/2;t=s.top+(s.height-h)/2;
  if(l<n.left-pad)dx=l-(n.left-pad);else if(l+w>n.left+n.width+pad)dx=l+w-(n.left+n.width+pad);
  if(t<n.top-pad)dy=t-(n.top-pad);else if(t+h>n.top+n.height+pad)dy=t+h-(n.top+n.height+pad)}
  const il=l-dx-n.left,it=t-dy-n.top,r=Math.max(0,o.R!=null?Math.min(o.R,w/2,h/2):Math.min(s.r,w/2,h/2));scr.push({t:s.t,left:l,top:t,width:w,height:h,r});
  return{translate:`${px(dx)} ${px(dy)}`,clipPath:inset(y0+it,n.width-il-w,full-(y0+it+h),il,r),offset:s.t}});
 if(!o.back&&!o.inside)fr[fr.length-1]={translate:"0px 0px",clipPath:inset(-pad,-pad,-pad,-pad,r1+pad),offset:1};
 scr.one=S.one;fr.linear=!S.one;fr.S=scr;return fr}
const centre=r=>[r.left+r.width/2,r.top+Math.min(r.height,400)/2];
const area=r=>Math.max(0,r.width)*Math.max(0,r.height);
const overlap=(a,b)=>Math.max(0,Math.min(a.left+a.width,b.left+b.width)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.top+a.height,b.top+b.height)-Math.max(a.top,b.top));
/* rectangle F moved as little as possible so that it lies within G grown by cap on every side (centred on G along an
   axis where F is too big for that): the shape a thing opens out of, kept next to where it ends. Size unchanged */
function pull(F,G,cap){if(!F||!G)return F;cap=cap==null?TRAVEL:cap;
 const fit=(f,fw,g,gw)=>{const lo=g-cap,hi=g+gw+cap;return fw>=hi-lo?g+gw/2-fw/2:Math.min(Math.max(f,lo),hi-fw)};
 return{left:+fit(F.left,F.width,G.left,G.width).toFixed(2),top:+fit(F.top,F.height,G.top,G.height).toFixed(2),width:F.width,height:F.height}}
/* rectangle F kept in the content column col ({left,right}): never wider than it, never past its sides (a shape
   pulled next to a box at the column's edge, or centred on a smaller box, stuck out of it by up to 200 px) */
function inCol(F,col){if(!F||!col)return F;const W=Math.max(1,col.right-col.left),w=Math.min(F.width,W),l=clampv(F.left+(F.width-w)/2,col.left,col.right-w);
 return{left:+l.toFixed(2),top:F.top,width:+w.toFixed(2),height:F.height}}
const moved=(a,b)=>Math.abs(a.left-b.left)>.5||Math.abs(a.top-b.top)>.5;
const sameSize=(a,b)=>Math.abs(a.width-b.width)<=Math.max(3,.04*a.width)&&Math.abs(a.height-b.height)<=Math.max(3,.04*a.height);
/* what each piece does: acts[i] for new piece i = {kind, o (old index or -1), from (the rectangle it starts as), via, same}:
   still: same thing (id, data key or title), same place and size;
   slide: same thing at about the same size in a new place at most `cap` px away (the only plain move);
   warp: everything else: its outline goes from the old piece's box into its own (same: the same thing resized;
     via: a different thing of about the same size squeezes through a flat bar first). An old box farther than `cap`
     outside the new one is pulled next to it first (far: the trip is cut, it morphs where it lands, and the old spot
     squeezes away or merges like an old piece nothing took);
   enter: nothing to come from: it opens out of a flat bar at its top.
   Several new pieces taking one old piece split it: each grows out of its own part of the old box.
   Old pieces nothing took: merge = they overlap the new piece they are nearest to and flow into it;
   squeeze = they squeeze shut towards the side facing the nearest new piece (side). */
function plan(olds,news,cap,col){cap=cap==null?TRAVEL:cap;const pr=pair(olds,news),used=new Set(pr.filter(j=>j>=0)),far=new Set(),near=(a,b)=>Math.abs(a-b)<2;
 /* col (a screen change): every shape stays in the content column; it moves in both directions, at most cap px */
 const acts=news.map((n,i)=>{const j=pr[i];if(j<0)return{kind:"enter",o:-1,from:flatBar(n.r)};const r=olds[j].r,q=n.r,f=inCol(pull(r,q,cap),col),gone=moved(f,r);
  if(n.key!=null&&olds[j].key===n.key){if(near(r.left,q.left)&&near(r.top,q.top)&&near(r.width,q.width)&&near(r.height,q.height))return{kind:"still",o:j};
   if(sameSize(r,q)&&Math.hypot(r.left-q.left,r.top-q.top)<=cap)return{kind:"slide",o:j,from:r};
   if(!gone&&!sameSize(r,q))return{kind:"warp",o:j,from:r,same:true};
   far.add(j);return{kind:"warp",o:j,from:f,via:true,far:true}}
  if(gone)far.add(j);return gone?{kind:"warp",o:j,from:f,via:similar(f,q),far:true}:{kind:"warp",o:j,from:r,via:similar(r,q)}});
 /* splits: the new pieces that share one old piece divide it like they divide their own bounding box */
 const groups=new Map();acts.forEach((a,i)=>{if(a.kind==="warp"&&!a.same){const g=groups.get(a.o)||[];g.push(i);groups.set(a.o,g)}});
 for(const[j,g]of groups){if(g.length<2)continue;const o=olds[j].r;let l=1e9,t=1e9,r=-1e9,b=-1e9;
  for(const i of g){const q=news[i].r;l=Math.min(l,q.left);t=Math.min(t,q.top);r=Math.max(r,q.left+q.width);b=Math.max(b,q.top+q.height)}
  const W=Math.max(1,r-l),H=Math.max(1,b-t);
  for(const i of g){const q=news[i].r,f0={left:o.left+(q.left-l)/W*o.width,top:o.top+(q.top-t)/H*o.height,width:q.width/W*o.width,height:q.height/H*o.height},f=inCol(pull(f0,q,cap),col);
   acts[i].from=f;acts[i].via=false;acts[i].split=true;if(moved(f,f0)){acts[i].far=true;far.add(j)}else if(acts[i].far)acts[i].far=false}
  if(g.every(i=>!acts[i].far))far.delete(j)}
 const squeeze=[],merge=[];olds.forEach((o,j)=>{if((used.has(j)&&!far.has(j))||!news.length)return;const[a,b]=centre(o.r);let to=0,bd=1e18;
  news.forEach((n,i)=>{const[c,d]=centre(n.r);const dd=(a-c)**2+(b-d)**2;if(dd<bd){bd=dd;to=i}});
  const k=acts[to].kind;if((k==="warp"||k==="enter")&&overlap(o.r,news[to].r)>=.25*Math.max(1,area(o.r))){merge.push({o:j,to});return}
  const[c,d]=centre(news[to].r),dx=c-a,dy=d-b;squeeze.push({o:j,to,side:Math.abs(dy)>=Math.abs(dx)?(dy>=0?"top":"bottom"):(dx>=0?"left":"right")})});
 return{acts,squeeze,merge}}
/* the second tab row: row to row = reshape, none to row = open, row to none = close */
/* both edges move straight (no leading edge), so a bar centred at both ends stays centred all the way */
const barFrames=(x0,w0,x1,w1)=>[{transform:`translate(${px(x0)},0px)`,width:px(w0)},{transform:`translate(${px(x1)},0px)`,width:px(w1)}];
function subPlan(had,has){return had&&has?"reshape":has?"open":had?"close":"none"}
/* colours: a translucent fill is blended over the canvas so the overlapping parts of a shell never show darker */
function parseColor(s){s=String(s||"").trim();let m;
 if((m=/^#([0-9a-f]{3,8})$/i.exec(s))){let h=m[1];if(h.length<6)h=h.split("").map(c=>c+c).join("");const v=parseInt(h.slice(0,6),16);return[v>>16&255,v>>8&255,v&255,h.length>=8?parseInt(h.slice(6,8),16)/255:1]}
 if((m=/^rgba?\(([^)]*)\)$/i.exec(s))){const p=m[1].split(/[\s,\/]+/).filter(Boolean).map(x=>/%$/.test(x)?parseFloat(x)/100:parseFloat(x));if(p.length<3||p.slice(0,3).some(isNaN))return null;return[p[0],p[1],p[2],p.length>3&&!isNaN(p[3])?p[3]:1]}
 if((m=/^color\(srgb\s+([^)]*)\)$/i.exec(s))){const p=m[1].split(/[\s\/]+/).filter(Boolean).map(parseFloat);if(p.length<3||p.slice(0,3).some(isNaN))return null;return[p[0]*255,p[1]*255,p[2]*255,p.length>3&&!isNaN(p[3])?p[3]:1]}
 return null}
function blendColor(fg,canvas){const a=parseColor(fg),c=parseColor(canvas)||[0,0,0,1];if(!a||a[3]<=0)return null;
 return"rgb("+[0,1,2].map(k=>Math.round(a[k]*a[3]+c[k]*(1-a[3]))).join(",")+")"}
/* ---------- groups, merges and splits of the cohesive morph (see morphScreen) ---------- */
const MAXG=8;
const unionOf=rs=>{let l=1e9,t=1e9,r=-1e9,b=-1e9;for(const q of rs){l=Math.min(l,q.left);t=Math.min(t,q.top);r=Math.max(r,q.left+q.width);b=Math.max(b,q.top+q.height)}return{left:l,top:t,width:Math.max(0,r-l),height:Math.max(0,b-t)}};
const lerpR=(A,B,p)=>({left:A.left+(B.left-A.left)*p,top:A.top+(B.top-A.top)*p,width:A.width+(B.width-A.width)*p,height:A.height+(B.height-A.height)*p});
/* rectangle u (inside U) placed the same way inside F */
const mapTo=(u,U,F)=>({left:F.left+(u.left-U.left)/Math.max(1,U.width)*F.width,top:F.top+(u.top-U.top)/Math.max(1,U.height)*F.height,width:u.width/Math.max(1,U.width)*F.width,height:u.height/Math.max(1,U.height)*F.height});
/* boxes side by side at about the same top and height become one group; then the two neighbouring groups with the
   fewest boxes merge until there are at most MAXG. list: [{r,key}] in reading order */
function groupsOf(list){const gs=[];
 list.forEach((a,i)=>{const g=gs[gs.length-1];if(g&&g.last===i-1&&Math.abs(g.top-a.r.top)<=6&&Math.abs(g.h-a.r.height)<=Math.max(24,.3*g.h))g.m.push(i),g.last=i;else gs.push({m:[i],top:a.r.top,h:a.r.height,last:i})});
 while(gs.length>MAXG){let best=0,bc=1e18;for(let k=0;k+1<gs.length;k++){const c=gs[k].m.length+gs[k+1].m.length;if(c<bc){bc=c;best=k}}const b=gs.splice(best+1,1)[0];gs[best].m.push(...b.m);gs[best].last=b.last}
 for(const g of gs){g.r=unionOf(g.m.map(i=>list[i].r));const ks=g.m.map(i=>list[i].key);g.key=ks.every(k=>k!=null)?ks.join("+"):null}return gs}
/* the tiles of a group with the gaps between neighbours closed (each takes half of the gap): joined edge to edge */
function closeGaps(rs){return rs.map((a,i)=>{const ar=a.left+a.width,ab=a.top+a.height;let l=a.left,t=a.top,r=ar,b=ab;
 rs.forEach((q,j)=>{if(j===i)return;const qr=q.left+q.width,qb=q.top+q.height,vo=Math.min(ab,qb)-Math.max(a.top,q.top)>0,ho=Math.min(ar,qr)-Math.max(a.left,q.left)>0;
  if(vo){if(qr<=a.left+.5&&a.left-qr<48)l=Math.min(l,(qr+a.left)/2);if(q.left>=ar-.5&&q.left-ar<48)r=Math.max(r,(q.left+ar)/2)}
  if(ho){if(qb<=a.top+.5&&a.top-qb<48)t=Math.min(t,(qb+a.top)/2);if(q.top>=ab-.5&&q.top-ab<48)b=Math.max(b,(q.top+ab)/2)}});
 return{left:l,top:t,width:r-l,height:b-t}})}
/* the line a shape o merges into (or splits out of): o collapsed along its shorter side (the least travel), on the
   side that faces its neighbour N, at N's near edge but at most TRAVEL px past o, in the column. With no neighbour:
   its top line */
/* the line is half the shape's length, centred on it (a bud on the neighbour's edge), so a shape that
   opens or merges changes in width as well as height */
const BUD=.65;
function edgeLine(o,N,col){const L=edgeLine_(o,N,col);if(!L)return L;
 if(L.height<.5&&L.width>1){const w=L.width*BUD;return{left:+(L.left+(L.width-w)/2).toFixed(2),top:L.top,width:+w.toFixed(2),height:0}}
 if(L.width<.5&&L.height>1){const h=L.height*BUD;return{left:L.left,top:+(L.top+(L.height-h)/2).toFixed(2),width:0,height:+h.toFixed(2)}}return L}
function edgeLine_(o,N,col){let flat=o.height<=o.width;if(!N)return inCol(flat?{left:o.left,top:o.top,width:o.width,height:0}:{left:o.left,top:o.top,width:0,height:o.height},col);
 const cx=N.left+N.width/2-(o.left+o.width/2),cy=N.top+N.height/2-(o.top+o.height/2);
 /* the side that faces the neighbour, in either direction: a neighbour beside it (sharing rows, not columns, or farther
    to the side than up or down for its size) takes it sideways, through a line that runs up and down */
 {const vo=Math.min(o.top+o.height,N.top+N.height)-Math.max(o.top,N.top),ho=Math.min(o.left+o.width,N.left+N.width)-Math.max(o.left,N.left);
  flat=!(vo>0&&ho<=0?true:ho>0&&vo<=0?false:Math.abs(cx)/Math.max(1,o.width)>Math.abs(cy)/Math.max(1,o.height))}
 if(flat){const into=N.top<o.top+o.height&&N.top+N.height>o.top,y=into?clampv(N.top+N.height/2,o.top,o.top+o.height):clampv(cy>0?N.top:N.top+N.height,o.top-TRAVEL,o.top+o.height+TRAVEL);
  return inCol({left:o.left,top:+y.toFixed(2),width:o.width,height:0},col)}
 const into=N.left<o.left+o.width&&N.left+N.width>o.left,x=into?clampv(N.left+N.width/2,o.left,o.left+o.width):clampv(cx>0?N.left:N.left+N.width,o.left-TRAVEL,o.left+o.width+TRAVEL);
 return inCol({left:+x.toFixed(2),top:o.top,width:0,height:o.height},col)}
/* a row of old tiles (ot) becoming a row of another count (nt): from[k] = the rectangle new tile k starts as (the old tile
   it overlaps most sideways; tiles sharing one old tile divide it side by side, by their widths), free = old tiles nobody
   took, splits = old tiles divided between two or more new ones */
function sideMap(ot,nt){const take=nt.map((q,k)=>{let best=-1,bo=0;ot.forEach((r,j)=>{const ov=Math.min(r.left+r.width,q.left+q.width)-Math.max(r.left,q.left);if(ov>bo+.5){bo=ov;best=j}});
  return best>=0?best:Math.min(ot.length-1,Math.floor((k+.5)*ot.length/Math.max(1,nt.length)))});
 const from=nt.map(()=>null);let splits=0;
 ot.forEach((r,j)=>{const ks=nt.map((q,k)=>k).filter(k=>take[k]===j).sort((a,b)=>nt[a].left-nt[b].left);if(ks.length>1)splits++;const W=ks.reduce((a,k)=>a+nt[k].width,0)||1;let x=r.left;
  for(const k of ks){const w=r.width*nt[k].width/W;from[k]={left:x,top:r.top,width:w,height:r.height};x+=w}});
 return{from,free:ot.map((r,j)=>j).filter(j=>!take.includes(j)),splits}}
/* the line at x that an old tile r nobody took closes into (it merges sideways into the new tile N): BUD of its own height,
   centred, but inside the rows it shares with N. Without that a tall tile beside a flat one closes half below N's
   edge and merges into nothing there */
function sideLine(r,N,x){const a=Math.max(r.top,N.top),b=Math.min(r.top+r.height,N.top+N.height),h=Math.min(r.height*BUD,b>a?b-a:1e9),y=r.top+(r.height-h)/2;
 return{left:+x.toFixed(2),top:+(b>a?clampv(y,a,b-h):y).toFixed(2),width:0,height:+h.toFixed(2)}}
/* how far a shape's content rides with it: the part of the move from F to G that is not a change of size (a box
   growing out of its own edge does not ride), signed, capped at TRAVEL px by distance; returned as the start offset */
const exOf=(F,G)=>{const ex=(c0,w0,c1,w1)=>{const d=c0-c1,k=Math.abs(w0-w1)/2;return Math.sign(d)*Math.max(0,Math.abs(d)-k)};
 return{dx:ex(F.left+F.width/2,F.width,G.left+G.width/2,G.width),dy:ex(F.top+F.height/2,F.height,G.top+G.height/2,G.height)}};
function rideOf(F,G){const{dx,dy}=exOf(F,G),k=Math.min(1,TRAVEL/Math.max(1e-9,Math.hypot(dx,dy)));
 return{dx:+(dx*k).toFixed(2),dy:+(dy*k).toFixed(2)}}
rideOf.raw=exOf;
const nearestTo=(r,rs,skip)=>{let k=-1,bd=1e18;const[a,b]=centre(r);rs.forEach((q,i)=>{if(i===skip||!q)return;const[c,d]=centre(q),dd=(a-c)**2+(b-d)**2;if(dd<bd){bd=dd;k=i}});return k};
/* a joined group drawn as one shape until its tiles take over (the animation count sets how
   late a change's first moved frame comes; a group of 7 tiles is 70 shell runs at the click, its union 10). list: the
   tiles' samples ([0, JOIN, 1], all of one look of corner radius R). Returns the union's samples, or null unless the tiles
   are one joined shape all the way from 0 to JOIN: no gap and no overlap between them, their union moving on one straight
   line, and every outer corner drawn the same by the union and by its tile. Then the hand-over at any time before JOIN
   draws the same pixels on both sides of it (the tiles' joined sides are covered by the fills, see soloFrames) */
function unionSamples(list,R){if(!list||list.length<2)return null;R=Math.max(2,R||0);
 for(const S of list)if(!S||S.length!==3||Math.abs(S[1].t-JOIN)>1e-6||S[0].t!==0||S[2].t!==1)return null;
 const at=t=>list.map(S=>sampleAt(S,t)),U=t=>unionOf(at(t)),U0=U(0),Uj=U(JOIN),cr=(w,h)=>Math.min(R,Math.max(0,w)/2,Math.max(0,h)/2);
 for(const f of[0,.25,.5,.75,1]){const t=f*JOIN,q=at(t),u=U(t),e=lerpR(U0,Uj,f);
  if(Math.abs(u.left-e.left)>.5||Math.abs(u.top-e.top)>.5||Math.abs(u.width-e.width)>.5||Math.abs(u.height-e.height)>.5)return null;
  const a=q.reduce((s,r)=>s+area(r),0),au=area(u);if(Math.abs(a-au)>Math.max(4,.004*au))return null;
  /* a flat line (no area) is joined when its tiles cover the union's length end to end */
  if(au<1){const len=q.reduce((s,r)=>s+Math.max(r.width,r.height),0);
   /* or when every tile is that same line: a pair's bud on its seam, both tiles at width 0 there */
   const same=q.every(r=>Math.abs(r.left-u.left)<.5&&Math.abs(r.top-u.top)<.5&&Math.abs(r.width-u.width)<.5&&Math.abs(r.height-u.height)<.5);
   if(!same&&Math.abs(len-Math.max(u.width,u.height))>1)return null}
  const cu=cr(u.width,u.height);for(const r of q){const touch=Math.abs(r.left-u.left)<.5||Math.abs(r.left+r.width-u.left-u.width)<.5||Math.abs(r.top-u.top)<.5||Math.abs(r.top+r.height-u.top-u.height)<.5;
   if(touch&&Math.abs(cr(r.width,r.height)-cu)>.25)return null}}
 const smp=(t,r)=>({t,left:+r.left.toFixed(2),top:+r.top.toFixed(2),width:+Math.max(0,r.width).toFixed(2),height:+Math.max(0,r.height).toFixed(2),r:+cr(r.width,r.height).toFixed(2)});
 const S=[smp(0,U0),smp(JOIN,Uj),smp(1,unionOf(list.map(S=>S[2])))];S.one=true;return S}
/* the one curve of the app's motion: a soft ease-in-out whose speed is zero at both ends (no step), slightly front-loaded */
const EASE="cubic-bezier(.35,0,.15,1)";
/* a group stays joined until JOIN and divides after it; a leaving row's tiles close their seams until LEAVEJ and close
   into their line as one after it. JOIN = .55 = EASE at a third of the time (147 ms; the union shell hands over at
   HAND = 90 ms, before it), so seams open sideways for two thirds of the time. LEAVEJ = .81 = EASE at half the time */
const JOIN=.55,LEAVEJ=.81;
/* the seams of a row fan out from its middle while it divides and close towards it while it merges: x moved towards the
   middle of U by at most FAN px and at most half its distance from the middle and from U's sides, so U's outline stays,
   tiles joined edge to edge stay joined (one function of x) and stay in order (slope .5 to 1.5). A tile's two edges
   move the opposite way or both by at most FAN, so nothing rides more than FAN (< TRAVEL) */
const FAN=36;
const fanX=(x,U,c)=>{const M=U.left+U.width/2,h=U.width/2,a=Math.abs(x-M);return x-Math.sign(x-M)*Math.max(0,Math.min(c==null?FAN:c,a/2,(h-a)/2))};
const fanR=(r,U,c)=>{const l=fanX(r.left,U,c),q=fanX(r.left+r.width,U,c);return{left:l,top:r.top,width:Math.max(0,q-l),height:r.height}};
/* boxes of which two sit side by side (rows overlapping by half the smaller height, not overlapping sideways) */
const sideBy=rs=>rs.some((a,i)=>rs.some((b,j)=>j>i&&(b.left>=a.left+a.width-1||a.left>=b.left+b.width-1)&&Math.min(a.top+a.height,b.top+b.height)-Math.max(a.top,b.top)>=.5*Math.min(a.height,b.height)));
/* how far a joined tile u = L[k] may reach into each neighbour it is joined to (solo shells), and on which sides of U it
   is joined (inner); null when it touches none */
function joinOf(L,k,U){const u=L[k],inner={l:u.left>U.left+.5,t:u.top>U.top+.5,r:u.left+u.width<U.left+U.width-.5,b:u.top+u.height<U.top+U.height-.5},ext={};
 for(const[d,on]of Object.entries(inner)){if(!on)continue;let m=1e9;L.forEach((q,j)=>{if(j===k)return;
  const vo=Math.min(u.top+u.height,q.top+q.height)-Math.max(u.top,q.top)>.5,ho=Math.min(u.left+u.width,q.left+q.width)-Math.max(u.left,q.left)>.5;
  if(d==="r"&&vo&&Math.abs(q.left-(u.left+u.width))<1||d==="l"&&vo&&Math.abs(q.left+q.width-u.left)<1)m=Math.min(m,q.width/Math.max(1,u.width));
  if(d==="b"&&ho&&Math.abs(q.top-(u.top+u.height))<1||d==="t"&&ho&&Math.abs(q.top+q.height-u.top)<1)m=Math.min(m,q.height/Math.max(1,u.height))});
  if(m<1e9)ext[d]=+m.toFixed(4)}return{inner,ext:Object.keys(ext).length?ext:null}}
const CORE={rideOf,sideMap,sideLine,unionSamples,JOIN,LEAVEJ,FAN,fanX,fanR,sideBy,joinOf,EASE,MAXG,unionOf,lerpR,mapTo,groupsOf,closeGaps,edgeLine,nearestTo,pull,inCol,TRAVEL,sampleAt,anchorOf,shiftAt,fitAt,rideFrames,soloFrames,pieceClip,outlineClip,leadOf,barFrames,subPlan,vbox,makeCore,direction,onScreen,morph,pair,plan,similar,flatBar,inset,pillFrames,allowed,lead,follow,edge,warpSamples,revealAt,partAt,shellFrames,shadowReach,squeezeTo,warpClip,pwFrames,pwK,pwDense,parseColor,blendColor,ALLOWED:[...ALLOWED],DEF};
if(typeof document==="undefined"||!window.OA){if(typeof window!=="undefined")window.__oaMotionCore=CORE;return}

/* ---------- page wiring ---------- */
const html=document.documentElement,mq=window.matchMedia?matchMedia("(prefers-reduced-motion: reduce)"):{matches:false};
const ms=(v,d)=>{v=String(v||"").trim();const n=parseFloat(v);return isFinite(n)?(/ms$/.test(v)?n:/s$/.test(v)?n*1000:n):d};
const tok=(()=>{const cs=getComputedStyle(html),t={};for(const k of["fast","small","mid","panel","slow","exit","warp"])t[k]=ms(cs.getPropertyValue("--oa-t-"+k),DEF[k]);return t})();
const M=makeCore({variant:()=>window.__selftest&&window.__oaVariant||"",tokens:tok,ease:EASE,hidden:()=>document.hidden,settings:()=>OA.settings||{},reducedSys:()=>!!mq.matches,setTimeout:(f,t)=>setTimeout(f,t),clearTimeout:t=>clearTimeout(t)});
const T=M.T,full=()=>M.mode()==="full";
const fail=(where,e)=>{try{console.error("motion: "+where,e)}catch(_){}};
const safe=(where,f)=>function(){try{return f.apply(this,arguments)}catch(e){fail(where,e)}};
function syncMode(){html.classList.toggle("oa-reduced",M.mode()==="reduced"&&!mq.matches)}
if(mq.addEventListener)mq.addEventListener("change",syncMode);
document.addEventListener("visibilitychange",()=>{if(document.hidden)M.finishAll();syncMode()});
const R=r=>({left:r.left,top:r.top,width:r.width,height:r.height});
/* every outline in the app goes straight on the one curve (warpSamples o.one), never through a flat bar */
{const ws=warpSamples;warpSamples=function(F,G,r0,r1,o){return ws(F,G,r0,r1,Object.assign({one:true},o))}}

/* where the last action came from: the element pressed, else the focused control */
let LP=null,LK=0;
document.addEventListener("pointerdown",e=>{LP={x:e.clientX,y:e.clientY,t:performance.now(),el:e.target}},true);
document.addEventListener("keydown",()=>{LK=performance.now()},true);
const userRecent=w=>{const t=performance.now();return(LP&&t-LP.t<(w||800))||t-LK<(w||800)};
const SRC="button,a,tr,li,.card,.lcard,.kpi,.hit,.lrow,.clrow,.hrow,.chip,.pill,.sug,[data-id],[data-ch],[role=option]";
/* the rectangle a dialog, reader or panel grows out of (and goes back into) */
function source(){const t=performance.now();let el=null;
 if(LP&&t-LP.t<1500&&LP.t>=LK&&LP.el&&LP.el.closest)el=LP.el.closest(SRC)||LP.el;
 else{const a=document.activeElement;if(a&&a!==document.body&&a.getBoundingClientRect)el=a}
 if(!el||!el.isConnected)return LP&&t-LP.t<1500?{left:LP.x-20,top:LP.y-12,width:40,height:24}:null;
 const r=el.getBoundingClientRect();return r.width?R(r):null}
const radOf=el=>{try{return parseFloat(getComputedStyle(el).borderTopLeftRadius)||0}catch(e){return 0}};
/* ---------- the rim on a moving outline: a panel (menu, dialog, reader, side panel, fold-out) opens through a clip-path
   outline that cuts its own border, rim and shadow; a shell with no fill (see makeShell) draws them on the outline on
   every frame instead, in a fixed layer just above the panel. The panel keeps its own fill and glass (backdrop blur),
   clipped to the outline, so the blur is neither lost nor doubled; its own border and shadow are hidden meanwhile
   (.oa-rim) and come back in the frame the shell goes ---------- */
function rimLook(el){const cs=getComputedStyle(el),sh=parseShadows(cs.boxShadow).filter(s=>!/^(transparent|rgba\([^)]*,\s*0\))$/.test(s.c));
 const bc=["Top","Right","Bottom","Left"].map(d=>cs["border"+d+"Style"]!=="none"&&parseFloat(cs["border"+d+"Width"])>0&&!/rgba\([^)]*,\s*0\)$|transparent/.test(cs["border"+d+"Color"])?cs["border"+d+"Color"]:null);
 const bw=bc.some(Boolean)?parseFloat(cs.borderTopWidth)||parseFloat(cs.borderLeftWidth)||0:0;if(!sh.length&&!bw)return null;const rad=parseFloat(cs.borderTopLeftRadius)||0;
 return{solid:null,rad,css:`rim|${cs.boxShadow}|${bc.join(",")}|${bw}|${rad}`,E:shadowReach(cs.boxShadow),bw,bc,sh}}
/* the z-index the panel paints at: its outermost fixed ancestor's (itself included); null = a piece of the page */
function zOf(el){let z=null;for(let x=el;x&&x.nodeType===1&&x!==document.body;x=x.parentElement){const cs=getComputedStyle(x);if(cs.position==="fixed"&&cs.zIndex!=="auto")z=+cs.zIndex}return z}
function rimLayer(z,clip){const l=document.createElement("div");l.className="oa-rims";l.setAttribute("aria-hidden","true");l.inert=true;
 const c=clip||{left:0,top:0,right:innerWidth,bottom:innerHeight};
 l.style.cssText=`z-index:${z};left:${px(c.left)};top:${px(c.top)};width:${px(Math.max(0,c.right-c.left))};height:${px(Math.max(0,c.bottom-c.top))}`+(clip?";overflow:hidden":"");
 l._o={left:c.left,top:c.top};document.body.appendChild(l);return l}
/* a rim layer inside the page, next to the panel: it scrolls with the panel by itself (a layer fixed over the page
   would stay behind when the page scrolls). Only when the panel's positioned parent lies in the scrolling area */
function rimInside(el,s){const op=el.offsetParent;if(!op||op===s||!s.contains(op)||op===main)return null;
 const l=document.createElement("div");l.className="oa-rims oa-rims-in";l.setAttribute("aria-hidden","true");l.inert=true;op.appendChild(l);
 const b=l.getBoundingClientRect();l._o={left:b.left,top:b.top};return l}
/* el opens out of rectangle F (back: closes into it) through a clip-path outline, its rim drawn on the outline. o: duration,
   back, grow (the panel solid from its first frame), r0 (F's corners), pad, n, lead, via, exit/still,
   z (else zOf, else a page layer clipped to the scroller), fades ([[frames, opts]]: the opacity runs of what holds the
   panel, mirrored on the rim), onEnd (once). Returns the panel's animation or null */
/* a panel in a fixed layer opening out of its outline: a copy of the panel (a clone, in a layer with the page's styles, at the panel's z) is shown through four nested
   windows that only translate, one per corner (each rounds its own corner by R, the panel's corner radius): together
   they cut exactly the outline's rectangle with its corners. The rim shell runs on the same samples, curve and length,
   started in the same task, unpinned: everything on the compositor. The real panel stays where it is, clickable, at
   opacity 0 (.oa-winhide), and takes over in the frame the windows end. While the outline is smaller than two
   corners (the first frames of an opening) window A is scaled by k = min(1, w/2R, h/2R) (never below .1), so every
   window's corner is R*k, as round as the rim's; the inner translates are in A's scaled units and K scales back by 1/k,
   so the copy is always drawn at its own size. window.__oaClipPath (measuring only): a clip-path on the panel instead */
/* the corner windows' runs for outline samples S ({t,left,top,width,height}, screen) over a panel at rest at r0: A (top
   left) at the outline's top left, B (top right) inside A, C (bottom right) inside B, D (bottom left) inside C, each
   Wm x Hm; K (the copy's holder, inside D) keeps the copy on r0. Translates only; play linear (sampled) */
/* k never below .1: the copy's holder scales back by 1/k, and a bigger factor would raster the copy far too large */
function pwK(s,RR){return Math.max(.1,Math.min(1,s.width/(2*RR),s.height/(2*RR)))}
/* the outline samples with more in between where k changes (k and 1/k are not linear between two samples, so the
   windows' cut and the copy's scale would drift there): no two neighbours more than 4 % apart in k (counted
   without the cap at 1, so a k that reaches 1 between two samples is split finely too) */
function pwDense(S,RR){const out=[];for(let i=0;i<S.length;i++){const b=S[i];if(i){const a=S[i-1],ka=pwK(a,RR),kb=pwK(b,RR);
  const kr=x=>Math.max(.1,Math.min(x.width,x.height)/(2*RR)),m=ka<1||kb<1?Math.min(40,Math.ceil(Math.abs(Math.log(kr(b)/kr(a)))/.04)):1;
  for(let j=1;j<m;j++){const f=j/m,l=(x,y)=>x+(y-x)*f;out.push({t:+l(a.t,b.t).toFixed(5),left:l(a.left,b.left),top:l(a.top,b.top),width:l(a.width,b.width),height:l(a.height,b.height),r:l(a.r||0,b.r||0)})}}
  out.push(b)}out.one=S.one;return out}
function pwFrames(S,r0,Wm,Hm,RR){const fa=[],fb=[],fc=[],fd=[],fk=[];
 for(const s of S){const l=s.left,tp=s.top,o=s.t,k=pwK(s,RR),w=s.width/k,h=s.height/k,kk=k<1?` scale(${+k.toFixed(5)})`:"",ik=k<1?` scale(${+(1/k).toFixed(5)})`:"";
  fa.push({transform:`translate(${px(l)},${px(tp)})${kk||" scale(1)"}`,offset:o});fb.push({transform:`translate(${px(w-Wm)},0px)`,offset:o});
  fc.push({transform:`translate(0px,${px(h-Hm)})`,offset:o});fd.push({transform:`translate(${px(Wm-w)},0px)`,offset:o});
  fk.push({transform:`translate(${px((r0.left-l)/k)},${px((r0.top-tp)/k-(h-Hm))})${ik||" scale(1)"}`,offset:o})}
 for(const f of[fa,fb,fc,fd,fk]){f[0].offset=0;f[f.length-1].offset=1;f.linear=!S.one}return{fa,fb,fc,fd,fk}}
function cloneFor(el){const c=el.cloneNode(true);const a=[el,...el.querySelectorAll("*")],b=[c,...c.querySelectorAll("*")];
 for(let i=0;i<a.length&&i<b.length;i++){const s=a[i],d=b[i];
  if(s.scrollTop||s.scrollLeft){d._oaScroll=[s.scrollLeft,s.scrollTop]}
  if(s.tagName==="INPUT"||s.tagName==="TEXTAREA"){if(s.type==="checkbox"||s.type==="radio")d.checked=s.checked;else d.value=s.value}
  else if(s.tagName==="SELECT")d.selectedIndex=s.selectedIndex;
  else if(s.tagName==="CANVAS"&&s.width&&s.height)try{d.getContext("2d").drawImage(s,0,0)}catch(e){}}
 return c}
/* a mutation of real content (not a piece of the motion layer, whose classes start with "oa-"; the self-test's own
   "oa-st..." lines are content) */
const motionNode=n=>n.nodeType===1&&/(^|\s)oa-(?!st)/.test(typeof n.className==="string"?n.className:"");
const contentRec=r=>r.type==="characterData"||[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===3?!!n.data.trim():n.nodeType===1&&!motionNode(n));
function winClip(ch,el,fr,dur,lk,z,o,fin){const S=fr.S;if(!S||S.length<2||!S.every(s=>isFinite(s.left+s.top+s.width+s.height)))return null;
 const r0=R(el.getBoundingClientRect()),RR=Math.max(2,lk.rad||0);const SW=pwDense(S,RR);
 const Wm=Math.ceil(Math.max(...SW.map(s=>s.width/pwK(s,RR))))+2*RR+4,Hm=Math.ceil(Math.max(...SW.map(s=>s.height/pwK(s,RR))))+2*RR+4;
 const prev=el._oaPw;if(prev)try{prev.end("cancelled")}catch(e){}
 const {host,body}=ghostLayer(z);host.classList.add("oa-pwin");
 /* the panel's ancestors, as boxes that draw nothing (display: contents), so every selector that styles it still matches */
 let wrap=body;{const anc=[];for(let x=el.parentElement;x&&x!==document.body&&x!==document.documentElement&&!(x.classList&&x.classList.contains("oa-sbody"));x=x.parentElement)anc.unshift(x);
  for(const x of anc){const d=x.cloneNode(false);d.classList.add("oa-pwanc");d.style.setProperty("display","contents","important");wrap.appendChild(d);wrap=d}}
 const mk=(cls,rad)=>{const d=document.createElement("div");d.className="oa-pw "+cls;d.style.cssText=`position:absolute;left:0;top:0;width:${px(Wm)};height:${px(Hm)};overflow:hidden;${rad}:${px(RR)};will-change:transform;transform-origin:0 0`;return d};
 const A=mk("oa-pwa","border-top-left-radius"),B=mk("oa-pwb","border-top-right-radius"),C=mk("oa-pwc","border-bottom-right-radius"),D=mk("oa-pwd","border-bottom-left-radius");
 const K=document.createElement("div");K.className="oa-pwk";K.style.cssText="position:absolute;left:0;top:0;width:0;height:0;will-change:transform;transform-origin:0 0";
 /* ids are kept (the copy lives in its own shadow root, so nothing in the page finds it, and every #id rule still matches) */
 const cl=cloneFor(el);cl.classList.remove("oa-winhide","oa-rim");
 cl.style.setProperty("position","absolute","important");cl.style.setProperty("left","0","important");cl.style.setProperty("top","0","important");
 cl.style.setProperty("right","auto","important");cl.style.setProperty("bottom","auto","important");cl.style.setProperty("margin","0","important");
 cl.style.setProperty("transform","none","important");cl.style.setProperty("translate","none","important");cl.style.setProperty("scale","none","important");
 cl.style.setProperty("width",px(r0.width),"important");cl.style.setProperty("height",px(r0.height),"important");cl.style.setProperty("box-sizing","border-box","important");
 cl.style.setProperty("max-width","none","important");cl.style.setProperty("max-height","none","important");cl.style.setProperty("min-width","0","important");cl.style.setProperty("min-height","0","important");
 cl.style.setProperty("box-shadow","none","important");cl.style.setProperty("border-color","transparent","important");cl.style.setProperty("animation","none","important");cl.style.setProperty("transition","none","important");
 cl.style.opacity="1";/* not important: a closing's opacity run on the copy must win */cl.style.setProperty("visibility","visible","important");cl.style.setProperty("pointer-events","none","important");
 K.appendChild(cl);D.appendChild(K);C.appendChild(D);B.appendChild(C);A.appendChild(B);wrap.appendChild(A);
 for(const d of[cl,...cl.querySelectorAll("*")])if(d._oaScroll){d.scrollLeft=d._oaScroll[0];d.scrollTop=d._oaScroll[1]}
 const{fa,fb,fc,fd,fk}=pwFrames(SW,r0,Wm,Hm,RR);
 /* the first frame's places are set before the copy is shown, so a frame drawn before the runs start is never the panel whole */
 A.style.transform=fa[0].transform;B.style.transform=fb[0].transform;C.style.transform=fc[0].transform;D.style.transform=fd[0].transform;K.style.transform=fk[0].transform;
 let ended=false,left=0,Lr=null;const anims=[];
 const end=(how,quiet)=>{if(ended)return;ended=true;el._oaPw=null;if(W.mo)W.mo.disconnect();for(const a of anims)try{if(a.playState!=="finished")a.cancel()}catch(e){}try{host.remove()}catch(e){}if(Lr)try{Lr.remove()}catch(e){}
  if(el._oaWin===W)el._oaWin=null;if(!el._oaWin)unhide(el);if(!quiet)fin(how)};
 const one=how=>{if(--left<=0)end(how)};
 const W={A:host,end,anims,wins:[A,B,C,D],copy:cl,el};host._oaW=W;
 const run=(n,f)=>{left++;const a=M.run(ch,n,f,{duration:dur,still:true,onEnd:one});if(!a){left--;return false}anims.push(a);return true};
 if(!run(A,fa)||!run(B,fb)||!run(C,fc)||!run(D,fd)||!run(K,fk)){end("skipped");return null}
 /* opacity (a closing panel goes at the end): on the copy itself, never on a window (a window with opacity would cut
    the copy's glass off from what lies behind it) */
 const op=fr.filter(k=>"opacity" in k).map(k=>({opacity:k.opacity,offset:k.offset}));if(op.length>1){op.linear=!S.one;run(cl,op)}
 el.classList.add("oa-winhide");el._oaWin=W;el._oaPw=W;
 try{Lr=rimLayer(z);Lr.classList.add("oa-pwrim");const sh=makeShell(Lr,S,lk,"oa-shell",ch,dur,()=>{},false);
  if(sh.isConnected){sh._oaBody=el;sh._oaWinBox=W;if(op.length>1){const oa=M.run(ch,sh,op,{duration:dur,still:true});if(oa)(sh._anims||(sh._anims=[])).push(oa)}}
  for(const[f,oo]of o.fades||[]){M.run(ch,Lr,f,Object.assign({},oo,{still:true}));M.run(ch,host,f,Object.assign({},oo,{still:true}))}}catch(e){fail("rim",e)}
 /* content that arrives or grows while it opens (a late line, a chapter's title and text, a list that fills in): the copy
    would end on the old content and the real panel snap to the new one at the hand-over. It is re-aimed instead: a new run
    from the outline as drawn now to the panel's new box, with a fresh copy. At most 3 times per opening; a closing is going away and is never re-aimed */
 if(!o.back&&(o.reaim||0)<3){W.mo=new MutationObserver(recs=>{if(ended||W.q||!recs.some(contentRec))return;W.q=1;requestAnimationFrame(()=>{if(ended)return;
   const a=anims[0],p=a&&a.effect.getComputedTiming().progress;if(p==null)return;const s=sampleAt(S,p);if(!(s.width>0&&s.height>0))return;
   end("re-aim",true);clipRun(ch,el,{left:s.left,top:s.top,width:s.width,height:s.height},Object.assign({},o,{r0:s.r!=null?s.r:o.r0,box:null,fades:null,reaim:(o.reaim||0)+1}))})});
  W.mo.observe(el,{childList:true,subtree:true,characterData:true})}
 return anims[0]}
function clipRun(ch,el,F,o){o=o||{};let ended=false;const fin=how=>{if(ended)return;ended=true;el.classList.remove("oa-rim");if(o.onEnd)try{o.onEnd(how)}catch(e){console.error("motion: onEnd",e)}};
 const r=R(el.getBoundingClientRect());if(!r.width||!r.height){fin("skipped");return null}
 const rad=o.rad!=null?o.rad:radOf(el),lk=full()?rimLook(el):null,RR=lk?Math.max(2,lk.rad||0):null;
 if(!F||!F.width)F={left:r.left+r.width*.3,top:r.top,width:r.width*.4,height:Math.min(10,r.height)};
 /* what opened it may be far away: the outline starts next to the panel (at most TRAVEL px out), so it opens in place */
 F=pull(F,o.box||r,TRAVEL);
 const nb=o.box||vbox(r),fr=warpClip(F,nb,o.r0!=null?o.r0:Math.min(rad,F.height/2),rad,o.pad==null?48:o.pad,{back:o.back,start:o.start,n:o.n,lead:o.lead,via:o.via,R:RR,inside:!!lk||!!o.inside});
 if(o.grow){const L=fr.length-1;if(!o.back){/* opening: solid from its first frame (it starts as the shape it comes out of) */}
  else{fr[0]=Object.assign({},fr[0],{opacity:1});const k=Math.round(fr.length*.8);fr[k]=Object.assign({},fr[k],{opacity:1});fr[L]=Object.assign({},fr[L],{opacity:0})}}
 const dur=o.duration||T.warp;
 /* a panel in a fixed layer (menus, the date picker, dialogs, popovers, the reader, toasts, the job panel): a copy
    shown through a window that only translates, its rim on the same outline (winClip); both on the compositor */
 if(lk&&!(window.__selftest&&window.__oaClipPath)){const z=o.z!=null?o.z:zOf(el);if(z!=null){const w=winClip(ch,el,fr,dur,lk,z,o,fin);if(w)return w}}
 /* a panel inside the page: the outline as a clip-path, its rim pinned to the main thread with it (same frame, samples,
    length and easing) */
 const a=M.run(ch,el,fr,{duration:dur,exit:o.exit,still:o.still,onEnd:fin,pin:!!lk});if(!a||!lk)return a;
 try{let z=o.z!=null?o.z:zOf(el),Lr=null;const s=scr(),inPage=!!s&&s.contains(el);
  if(z==null&&inPage)Lr=rimInside(el,s);
  if(!Lr){if(z==null)z=40;Lr=rimLayer(z,z===40&&inPage?clipRect():null);if(inPage)Lr._scroll=s}
  el.classList.add("oa-rim");
  const sh=makeShell(Lr,fr.S,lk,"oa-shell",ch,dur,()=>{Lr.remove();el.classList.remove("oa-rim")},true);
  if(!sh.isConnected){Lr.remove();el.classList.remove("oa-rim");return a}
  sh._oaBody=el;
  const op=fr.filter(k=>"opacity" in k).map(k=>({opacity:k.opacity,offset:k.offset}));if(op.length>1){op.linear=!fr.S.one;const oa=M.run(ch,sh,op,{duration:dur,still:true,pin:true});if(oa)(sh._anims||(sh._anims=[])).push(oa)}
  for(const[f,oo]of o.fades||[])M.run(ch,Lr,f,Object.assign({},oo,{still:true}))}catch(e){fail("rim",e);el.classList.remove("oa-rim")}
 return a}

/* ---------- screen changes: the boxes of the new screen warp out of the old ones ----------
   Each changed box gets a shell (see shellFrames) in a fixed layer under the whole page: it goes from the old piece's
   box to the new one with transforms only, so nothing is repainted while it moves. The real piece sits at its final
   size and place, invisible, and is shown (a short opacity rise, its own background over the identical shell) once
   the shell holds it for good, so its text is never squashed and never outside its shell. */
const SKIP=new Set(["Graph"]);                       /* its canvas stays still (its title row and panels move) */
const order=()=>{const out=[];const gs=OA.groups().filter(g=>g!=="Settings");if(OA.groups().includes("Settings"))gs.push("Settings");
 for(const g of gs)for(const l of OA.leaves(g))out.push(l);return out};
const isLoading=()=>{const r=main.firstElementChild;return!r||r.classList.contains("oa-loading")||(r.classList.contains("empty")&&/^Loading/.test(r.textContent||""))};
let LAST={tab:null,cur:null,loading:true,group:null},inRender=0;
const scr=()=>document.getElementById("scroller");
function clipRect(){const s=scr(),r=s?s.getBoundingClientRect():{left:0,top:0,right:innerWidth,bottom:innerHeight};
 return{left:Math.max(0,r.left),top:Math.max(0,r.top),right:Math.min(innerWidth,r.right),bottom:Math.min(innerHeight,r.bottom)}}
const CARD=".card,.lcard,.kpi,section,.tcard,.hit,table";
/* the content column: what #main spans across (within the scrolling area) */
function colOf(c){const r=main.getBoundingClientRect();return{left:Math.max(c.left,r.left),right:Math.min(c.right,r.right)}}
const MAXP=16;
const kids=el=>[...el.children].filter(e=>e.tagName!=="SCRIPT"&&e.tagName!=="STYLE"&&!e.classList.contains("oa-sublens")&&!e.classList.contains("oa-rims"));
/* what a piece looks like: its fill as one solid colour (blended over the canvas), corner radius; null = no box */
let CANVAS="rgb(17,17,21)";
const canvasColor=()=>{try{return getComputedStyle(document.body).backgroundColor||CANVAS}catch(e){return CANVAS}};
/* how see-through a piece is drawn at rest: its own opacity and its parents' up to main (the plan board's written
   chapters are .78). A piece hidden for its window (.oa-winhide) counts its opacity from before it was hidden */
function opOf(el){let o=1;for(let x=el;x&&x!==main&&x.nodeType===1;x=x.parentElement){let v;
  if(x.classList.contains("oa-winhide"))v=x._oaOp!=null?x._oaOp:1;else{v=+getComputedStyle(x).opacity;if(x===el)el._oaOp=v}
  if(!(v>=0))v=1;o*=v}return o}
const alphaBy=(c,k)=>{if(k>=.999)return c;const a=parseColor(c);return a?`rgba(${a[0]},${a[1]},${a[2]},${+(a[3]*k).toFixed(4)})`:c};
/* what lies behind a piece at rest: its parents' fills up to main, laid over the canvas (a see-through chip on a card
   shows the card, not the canvas) */
function backOf(el){const up=[];for(let x=el.parentElement;x&&x!==main&&x!==document.body;x=x.parentElement)up.push(x);let c=CANVAS;
 for(let i=up.length-1;i>=0;i--){const b=getComputedStyle(up[i]).backgroundColor,a=parseColor(b);if(a&&a[3]>0)c=blendColor(alphaBy(b,opOf(up[i])),c)||c}return c}
function look(el){const cs=getComputedStyle(el),bg=cs.backgroundColor,bgi=cs.backgroundImage,grad=!!bgi&&bgi!=="none",op=opOf(el),BK=backOf(el);
 let solid=blendColor(alphaBy(bg,op),BK);
 if(!solid&&grad)solid=blendColor(alphaBy(getComputedStyle(html).getPropertyValue("--card").trim(),op),BK);
 if(!solid)return null;const bcs=["Top","Right","Bottom","Left"].map(d=>alphaBy(cs["border"+d+"Color"],op)),sd=["Top","Right","Bottom","Left"].map((d,i)=>`border-${d.toLowerCase()}:${cs["border"+d+"Width"]} ${cs["border"+d+"Style"]} ${bcs[i]}`).join(";");
 const rad=parseFloat(cs.borderTopLeftRadius)||0,shs=parseShadows(cs.boxShadow);if(op<.999)for(const x of shs)x.c=alphaBy(x.c,op);
 /* the resting copy the shell's slices show: the tile's own box, fill made solid over the canvas */
 const css=`background-color:${solid};background-image:${grad?bgi:"none"};${sd};border-radius:${cs.borderTopLeftRadius} ${cs.borderTopRightRadius} ${cs.borderBottomRightRadius} ${cs.borderBottomLeftRadius};box-shadow:${cs.boxShadow};op:${op.toFixed(3)}`;
 const bw=parseFloat(cs.borderTopWidth)||0,bc=["Top","Right","Bottom","Left"].map((d,i)=>cs["border"+d+"Style"]!=="none"&&parseFloat(cs["border"+d+"Width"])>0?bcs[i]:null);
 /* grad: a painted fill (the Overview's insight card) a shell cannot draw; its window keeps the copy's own fill */
 return{solid,rad,css,E:shadowReach(cs.boxShadow),bw,bc,sh:shs,grad,op}}
/* the screen's pieces: main's children (or one level down while there is a single plain wrapper), only those on
   screen; a plain (no fill) piece holding boxes is opened up into its children while there are at most 16 pieces.
   More than 16 on screen: their common parent is one piece (a grid of 250 cards is one block) */
function pieces(c){let lv=kids(main),d=0;while(lv.length===1&&d<3&&!lv[0].matches(CARD)&&!look(lv[0])){const k=kids(lv[0]);if(!k.length)break;lv=k;d++}
 if(!lv.length)return[];let on=onScreen(lv,c,MAXP);if(on===null)return[lv[0].parentElement];
 for(let pass=0;pass<2;pass++){const nx=[];let n=on.length;
  for(const el of on){if(!look(el)&&!el.matches("table,svg,canvas,img,input,textarea,select")){const k=onScreen(kids(el),c,MAXP);
    if(k&&k.length&&k.some(x=>look(x))&&n-1+k.length<=MAXP){nx.push(...k);n+=k.length-1;continue}}nx.push(el)}on=nx}
 return on}
function keyOf(el){if(el.id&&el!==main)return"#"+el.id;const ds=el.dataset||{};for(const k of["id","k","ch","t","book","sheet"])if(ds[k]!=null)return k+":"+ds[k];
 const h=el.querySelector&&el.querySelector(":scope>h2,:scope>h3,:scope>.chead h3,:scope>.chead h2,:scope>h1");
 return h?"h:"+el.className+"|"+(h.textContent||"").trim().slice(0,40):null}
function box(el,c){const r=DRAWN&&DRAWN.get(el)||el.getBoundingClientRect(),top=Math.max(r.top,c.top),bot=Math.min(r.bottom,c.bottom);
 return{left:r.left,top,width:r.width,height:Math.max(1,bot-top),y0:Math.max(0,top-r.top),full:r.height}}
function snap(c){const _t=performance.now();try{return snap_(c)}finally{PROF.snap=performance.now()-_t}}
/* the old screen's pieces, measured at rest: a change always ends the running one first (settleAll), so no box is
   measured mid-warp (a plan made from shapes still moving piles shells up and pushes them out of the column) */
function snap_(c){if(isLoading()||document.body.classList.contains("gfull"))return[];CANVAS=canvasColor();
 const out=pieces(c).map(el=>({key:keyOf(el),r:box(el,c),rad:radOf(el),look:look(el),el}));
 /* the old screen's root at rest: after the render it is shown once more in #oa-old, so the old content is covered by
    its shapes as they close or morph instead of vanishing at the first frame */
 const root=main.firstElementChild;if(root){const rr=root.getBoundingClientRect();out.root=root;out.rootR={left:rr.left,top:rr.top,width:rr.width};
  /* a big old screen is laid again without what lies below the visible area (read here, at rest) */
  if(bigOf(root))out.rootSkip=belowOf(root,c.bottom+120)}return out}
/* the layer the shells live in: fixed, under everything in the page (z-index -1), clipped to the scrolling area (so it
   never passes under the top bar's glass), never takes clicks */
function shapes(c){let l=document.getElementById("oa-shapes");
 if(!l){l=document.createElement("div");l.id="oa-shapes";l.setAttribute("aria-hidden","true");l.inert=true;document.body.prepend(l)}
 if(c){l.style.left=px(c.left);l.style.top=px(c.top);l.style.width=px(Math.max(0,c.right-c.left));l.style.height=px(Math.max(0,c.bottom-c.top));l._o=c}l._scroll=scr();return l}
/* one shell: the 9 slices of tile look `lk` running samples S on channel ch; removed when it ends or is cancelled.
   Not connected when it could not start (reduced motion, refused): the caller then leaves the tile as it is */
/* the resting look of a tile painted once per style on a small canvas (its own fill, border colours, rim highlights and
   shadows, the same Gaussian blur as CSS: sigma = blur / 2), cut into 9 slices: 4 corners, 4 edges 1 px long and
   the fill. Each slice is its own <canvas> (a texture: the GPU moves and stretches it, nothing is redrawn while it
   moves), so a shell costs no paint and no tiles */
const SHADOW=/,(?![^(]*\))/;
function parseShadows(bs){if(!bs||bs==="none")return[];const out=[];
 for(const one of bs.split(SHADOW)){const inset=/\binset\b/.test(one),cm=one.match(/(rgba?|hsla?|color|oklch|lab|lch)\([^)]*\)|#[0-9a-f]{3,8}\b|\b(transparent|black|white)\b/i),rest=one.replace(cm?cm[0]:"","").replace("inset","");
  const n=(rest.match(/-?[\d.]+px|\b0\b/g)||[]).map(parseFloat);out.push({inset,x:n[0]||0,y:n[1]||0,b:n[2]||0,sp:n[3]||0,c:cm?cm[0]:"rgba(0,0,0,.3)"})}return out}
function rrect(x,y,w,h,r){const p=new Path2D();r=Math.max(0,Math.min(r,w/2,h/2));if(p.roundRect)p.roundRect(x,y,w,h,r);else p.rect(x,y,w,h);return p}
const MASTERS=new Map();
function master(lk,R,E){const key=lk.css+"|"+R+"|"+E;let m=MASTERS.get(key);if(m)return m;
 const dpr=Math.max(1,window.devicePixelRatio||1),B=2*(R+E)+4,N=B+2*E,cv=document.createElement("canvas");cv.width=Math.ceil(N*dpr);cv.height=Math.ceil(N*dpr);
 const g=cv.getContext("2d");g.scale(dpr,dpr);const bw=lk.bw||0,pad=rrect(E+bw,E+bw,B-2*bw,B-2*bw,Math.max(0,R-bw)),boxP=rrect(E,E,B,B,R),far=4*N;
 /* shadows outside: never under the box (as CSS) */
 g.save();const outside=new Path2D();outside.rect(-N,-N,3*N,3*N);outside.addPath(boxP);g.clip(outside,"evenodd");
 for(const sd of lk.sh.filter(x=>!x.inset).reverse()){g.shadowColor=sd.c;g.shadowBlur=sd.b;g.shadowOffsetX=sd.x+far;g.shadowOffsetY=sd.y;g.fillStyle="#000";
  g.fill(rrect(E-sd.sp-far,E-sd.sp,B+2*sd.sp,B+2*sd.sp,R+sd.sp))}g.restore();
 if(lk.solid){g.fillStyle=lk.solid;g.fill(boxP)}/* a rim shell (lk.solid null) has no fill: the panel keeps its own */
 /* rim highlights (inset shadows): inside the padding box */
 g.save();g.clip(pad);for(const sd of lk.sh.filter(x=>x.inset).reverse()){const hole=new Path2D();hole.rect(-N-far,-N,3*N,3*N);
  hole.addPath(rrect(E+bw+sd.sp-far,E+bw+sd.sp,B-2*bw-2*sd.sp,B-2*bw-2*sd.sp,Math.max(0,R-bw-sd.sp)));
  g.shadowColor=sd.c;g.shadowBlur=sd.b;g.shadowOffsetX=sd.x+far;g.shadowOffsetY=sd.y;g.fillStyle="#000";g.fill(hole,"evenodd")}g.restore();
 /* the border, each side its own colour (clipped to its quarter of the box) */
 if(bw>0){const ring=new Path2D();ring.addPath(boxP);ring.addPath(pad);const c=E+B/2,q=[[E,E,E+B,E],[E+B,E,E+B,E+B],[E+B,E+B,E,E+B],[E,E+B,E,E]];
  q.forEach((s,i)=>{if(!lk.bc[i])return;g.save();const t=new Path2D();t.moveTo(s[0]+(s[0]-c)*.01,s[1]+(s[1]-c)*.01);t.lineTo(s[2]+(s[2]-c)*.01,s[3]+(s[3]-c)*.01);t.lineTo(c,c);t.closePath();g.clip(t);g.fillStyle=lk.bc[i];g.fill(ring,"evenodd");g.restore()})}
 m={cv,dpr,B,N,key};if(MASTERS.size>120)MASTERS.clear();MASTERS.set(key,m);return m}
/* slice k of the master as a canvas: [x, y, w, h] in the master (css px) */
function sliceOf(m,k,R,E){const B=m.B,z=E+R,mid=E+B/2-.5,lo=E+B-R;
 return[null,[mid,0,1,z],[mid,lo,1,z],[0,mid,z,1],[lo,mid,z,1],[0,0,z,z],[lo,0,z,z],[0,lo,z,z],[lo,lo,z,z]][k]}
/* built shells are kept per look and used again (a new canvas costs more than the move itself); some are built ahead
   at idle for the looks on screen */
const POOL=new Map(),PMAXPOOL=16;
function buildShell(lk,R,E){const sh=document.createElement("div"),m=master(lk,R,E),d=m.dpr;sh._key=m.key;
 for(let k=0;k<(lk.solo?10:9);k++){let e;
  if(k===0||k===9){e=document.createElement("i");e.style.cssText=`width:1px;height:1px;background:${lk.solid||"transparent"}`}
  else{const q=sliceOf(m,k,R,E);e=document.createElement("canvas");e.width=Math.max(1,Math.round(q[2]*d));e.height=Math.max(1,Math.round(q[3]*d));
   e.style.cssText=`width:${q[2]}px;height:${q[3]}px`;e.getContext("2d").drawImage(m.cv,q[0]*d,q[1]*d,q[2]*d,q[3]*d,0,0,e.width,e.height)}
  sh.appendChild(e)}
 return sh}
function poolOf(key){let p=POOL.get(key);if(!p){if(POOL.size>60)POOL.clear();POOL.set(key,p=[])}return p}
function release(sh){sh._gen=(sh._gen||0)+1;sh.remove();if(sh._bk){const b=sh._bk;sh._bk=null;if(b._front===sh){b._front=null;release(b)}}sh._So=null;sh._pend=null;sh.style.translate="";sh._scroll=null;sh._oaBody=null;sh._oaPiece=null;/* its own runs, kept when they started: getAnimations() on a just-removed shell recalculates the style of every animated element, once per shell */for(const x of sh._anims||[])if(x.playState!=="finished")try{x.cancel()}catch(_){}sh._anims=[];const p=poolOf(sh._key);if(p.length<PMAXPOOL&&!p.includes(sh))p.push(sh)}
function makeShell(L,S,lk,cls,ch,dur,onEnd,pin){const o=L._o||{left:0,top:0},R=Math.max(2,lk.rad||0),E=lk.E||0,fr=lk.solo?soloFrames(S,R,E,o.left,o.top,lk.hi):shellFrames(S,R,E,o.left,o.top,true);
 const m=master(lk,R,E),sh=poolOf(m.key).pop()||buildShell(lk,R,E),gen=sh._gen=(sh._gen||0)+1;sh.className=lk.solo?cls+" oa-lv":cls;const parts=[...sh.children];
 parts.forEach((e,k)=>{e.style.transform=fr[k][fr[k].length-1].transform});
 if(L._at&&L._at.parentNode===L)L.insertBefore(sh,L._at);else L.appendChild(sh);sh._S=S;sh._lk=lk;sh._R=R;sh._E=E;sh._t0=performance.now();sh._dur=dur;let left=parts.length,fin=false;
 /* a fixed layer over the scrolling area: the shell keeps up with the page when it scrolls meanwhile (scrollFollow) */
 sh._scroll=L._scroll||null;if(sh._scroll){const p=scrollOf(sh._scroll);sh._sx=p.sx;sh._sy=p.sy;scrollFollow()}
 /* gen: a shell the watchdog took back (and maybe gave to another box) is never released twice */
 const end=()=>{if(fin||--left>0)return;fin=true;if(sh._gen===gen)release(sh);if(onEnd)try{onEnd()}catch(e){console.error("motion: onEnd",e)}};
 /* a rim shell under a fill shell (lk.under): its middle is always covered by the fill over it, so it is neither drawn
    nor animated (the largest area of the two, drawn twice per shape before: GPU fill at 2,560 px) */
 const skip0=!!lk.under;parts[0].style.display=skip0?"none":"";if(skip0)left--;
 /* in a screen change, a slice that holds still for the whole run (the top corners and edge of a card that grows
    downwards, a tile that only changes height) is not run at all: it keeps its place by its own transform (set above to
    its last frame, which is every frame), so there are fewer animations to start, style and commit before the first
    frame. The fill (part 0) always runs: drawnNow and the self-tests read a shell's progress from it */
 const held=(k,f)=>!pin&&k>0&&(ch==="view-sh"||ch==="view-sq")&&!NOHELD()&&f.length>1&&f.every(x=>x.transform===f[0].transform&&Object.keys(x).length===2);
 sh._anims=[];for(let k=skip0?1:0;k<parts.length;k++){if(held(k,fr[k])){left--;continue}const a=M.run(ch,parts[k],fr[k],{duration:dur,still:true,onEnd:end,pin});if(!a){fin=true;if(sh._gen===gen)release(sh);break}sh._anims.push(a)}
 return sh}
/* measuring only (self-test variant "noheld"): every slice and window part runs */
const NOHELD=()=>!!(window.__selftest&&/noheld/.test(window.__oaVariant||""));
/* a piece takes over from its shell or window with its transitions off for two frames: a card whose box-shadow or
   opacity has a transition (.oapl-c, .lcard) would play it after the change had ended */
const NOTR=new Set();let NOTRF=0;
const notr=el=>{el.classList.add("oa-notr");NOTR.add(el);if(!NOTRF)NOTRF=requestAnimationFrame(()=>{NOTRF=requestAnimationFrame(()=>{NOTRF=0;for(const e of NOTR)e.classList.remove("oa-notr");NOTR.clear()})})};
function unbare(el){if(!el)return;const had=el.classList.contains("oa-bare")||el.classList.contains("oa-shelled");el.classList.remove("oa-shelled","oa-bare");if(had)notr(el)}
function unhide(el){if(el.classList.contains("oa-winhide")){el.classList.remove("oa-winhide");notr(el)}}
/* failsafe: a piece draws its own box again the moment its shell is gone */
function sweepBare(){for(const el of document.querySelectorAll(".oa-bare"))if(!el._oaShell||!el._oaShell.isConnected){unbare(el);el._oaShell=null;el._oaParts=null}}
function vis(e){const r=e.getBoundingClientRect();return r.width>0&&r.height>0}
/* only boxes can be moved (a translate does nothing on an inline element) */
const movable=e=>!/^(inline|contents|none)$/.test(getComputedStyle(e).display);
/* while a screen changes, pieces passing the right edge must not make the page scroll sideways */
let XC=0;function xclip(){main.classList.add("oa-xclip");if(XC)return;XC=1;
 /* a timer, not requestAnimationFrame: a rAF loop asks for a main-thread frame at every refresh, and each such frame
    recalculates the style of every animated element */
 const tick=()=>{sweepBare();if(M.running("view")>0||M.running("view-sh")>0)setTimeout(tick,60);else{main.classList.remove("oa-xclip");XC=0}};setTimeout(tick,60)}
/* shells drawn in a fixed layer over the scrolling area (#oa-shapes, a rim layer over the page) move with the page when
   it scrolls during their run, so a box and its rim never part */
let SF=0;function scrollFollow(){if(SF)return;SF=1;const s=scr();if(!s)return;
 s.addEventListener("scroll",()=>{for(const sh of document.querySelectorAll("#oa-under>div,#oa-shapes>div,#oa-flat>div,#oa-old>div,#oa-win>div,.oa-rims>div"))if(sh._scroll===s)
  sh.style.translate=`${px(sh._sx-s.scrollLeft)} ${px(sh._sy-s.scrollTop)}`},{passive:true})}
/* a whole screen (or a block of many boxes) opens in place out of a line at the top of what shows of it: the outline
   grows, the content never moves */
function openWhole(el){el=el||main;const c=clipRect(),n=box(el,c);if(!n.width||!n.height)return null;if(el===main)xclip();
 return M.run("view",el,warpClip(flatBar({left:n.left+n.width*.08,top:n.top,width:n.width*.84,height:n.height}),n,5,radOf(el),48,{n:8}),{duration:T.warp,still:true,pin:true})}
/* ---------- one smooth, cohesive morph ----------
   One clock: everything in a change starts in the same frame, on one curve (EASE) and one duration (T.warp), pinned to
   the main thread so outlines and the content cut to them never drift. One technique: an old shape that has a
   counterpart morphs straight into it; an old shape with none merges into the edge of its nearest neighbour; a new
   shape with none splits out of its nearest neighbour's edge. Few, calm shapes: boxes side by side in a row move as
   one group (at most MAXG groups), joined edge to edge until the last third, when the group divides into its tiles.
   One surface: shapes in flight are plain fills with no rim or shadow of their own; the layer they sit in draws one
   rim (a 1 px ring) and one shadow around their union (#oa-shapes, a compositor filter), so where shapes touch or
   overlap their outlines join. Content moves with its shape: each box's content is cut to its own outline (no fade,
   no pop) and rides along up and down (never sideways, at most TRAVEL px). An interrupted change starts the next one
   from the shapes as drawn at that moment (drawnNow). */
const MAXLV=16,LVT=6;let LASTPLAN=null,DRAWN=null,GSEQ=0;
/* a shape in flight: its fill only (no rim, no shadow); the layer draws the union's one rim and shadow */
const flatLook=lk=>({solid:lk.solid,rad:lk.rad,E:0,css:"flat|"+lk.solid,bw:0,bc:[],sh:[]});
/* the layer's filter for a look: its 1 px ring (box-shadow 0 0 0 Npx) as four 1 px offsets, then its outer shadows */
function surfaceOf(lk){const sh=(lk&&lk.sh||[]).filter(x=>!x.inset),ring=sh.find(x=>!x.x&&!x.y&&!x.b&&x.sp>0),f=[];
 if(ring){const w=Math.min(2,ring.sp);f.push(`drop-shadow(${w}px 0 0 ${ring.c})`,`drop-shadow(-${w}px 0 0 ${ring.c})`,`drop-shadow(0 ${w}px 0 ${ring.c})`,`drop-shadow(0 -${w}px 0 ${ring.c})`)}
 for(const x of sh)if(x!==ring&&(x.b||x.x||x.y))f.push(`drop-shadow(${x.x}px ${x.y}px ${x.b}px ${x.c})`);return f.join(" ")}
/* the layer for shapes whose look has no rim or shadow (no filter) */
function flatLayer(c){let l=document.getElementById("oa-flat");
 if(!l){l=document.createElement("div");l.id="oa-flat";l.setAttribute("aria-hidden","true");l.inert=true;document.body.prepend(l)}
 if(c){l.style.left=px(c.left);l.style.top=px(c.top);l.style.width=px(Math.max(0,c.right-c.left));l.style.height=px(Math.max(0,c.bottom-c.top));l._o=c}l._scroll=scr();return l}
/* one surface without a filter: every shape is drawn twice on the same clock. Its rim and shadow (its own look without the inner
   highlights) go in #oa-under, under every shape; its fill goes in #oa-shapes over all of them, inset by the border's
   width. So where shapes touch or overlap the fills cover the rims inside, and one rim and one shadow show around their
   union; nothing is filtered, every frame is transforms of textures */
function underLayer(c){let l=document.getElementById("oa-under");
 if(!l){l=document.createElement("div");l.id="oa-under";l.setAttribute("aria-hidden","true");l.inert=true}
 /* first in the body: under #oa-shapes and #oa-flat (same z-index, earlier in the page); moved only while empty */
 if(document.body.firstElementChild!==l&&!l.children.length)document.body.prepend(l);
 if(c){l.style.left=px(c.left);l.style.top=px(c.top);l.style.width=px(Math.max(0,c.right-c.left));l.style.height=px(Math.max(0,c.bottom-c.top));l._o=c}l._scroll=scr();return l}
const underLook=lk=>({under:true,solid:lk.solid,rad:lk.rad,E:lk.E||0,css:"rim|"+lk.css,bw:lk.bw||0,bc:lk.bc||[],sh:(lk.sh||[]).filter(x=>!x.inset)});
const hasRim=lk=>!!lk&&((lk.bw||0)>0&&(lk.bc||[]).some(Boolean)||(lk.sh||[]).some(x=>!x.inset));
/* the surface mode: "solo" (default: each shape one 10-slice shell with its rim, on the layer's
   levels), or for measuring only "under" (a rim shell per shape in #oa-under), "filter" (a layer filter)
   and "none" */
/* the measuring switches (__oaSurface, __oaVariant, __oaClipPath) work only in the self-test (window.__selftest) */
const surfMode=()=>!window.__selftest?"solo":window.__oaSurface||(window.__oaNoSurface||/nosurf/.test(window.__oaVariant||"")?"none":/undersurf/.test(window.__oaVariant||"")?"under":"solo");
/* a shape's look drawn whole by one shell (soloFrames): `hi` is how far in from its edge a border or inner highlight
   shows, which the fill cross leaves on view */
const soloLook=lk=>({solo:true,solid:lk.solid,rad:lk.rad,E:lk.E||0,css:"solo|"+lk.css,bw:lk.bw||0,bc:lk.bc||[],sh:lk.sh||[],
 hi:(lk.bw||0)+Math.max(0,...(lk.sh||[]).filter(x=>x.inset).map(x=>Math.max(Math.abs(x.x),Math.abs(x.y))+x.b+Math.max(0,x.sp)))});
/* a shape: its fill shell in L (returned), and under it its rim and shadow shell in U on the same samples */
const rimW=lk=>hasRim(lk)?Math.min(lk.bw||0,3):0;
const frontLook=(lk,under)=>{const f=flatLook(lk),bw=under?rimW(lk):0;if(bw)f.rad=Math.max(0,(lk.rad||0)-bw);return f};
function shapeShell(L,U,S,lk,cls,ch,D,onEnd){const _t=performance.now();try{return shapeShell_(L,U,S,lk,cls,ch,D,onEnd)}finally{PROF.shell=(PROF.shell||0)+performance.now()-_t}}
function shapeShell_(L,U,S,lk,cls,ch,D,onEnd){if(L._solo){const sh=makeShell(L,S,soloLook(lk),cls,ch,D,onEnd,false);sh._So=S;return sh}
 const bw=U?rimW(lk):0;let Sf=S;
 if(bw){const J=S.inner;Sf=S.map(s=>{const j=!!J&&s.t<1,l=j&&J.l?0:bw,t=j&&J.t?0:bw,r=j&&J.r?0:bw,b=j&&J.b?0:bw;
   return{t:s.t,left:s.left+l,top:s.top+t,width:Math.max(0,s.width-l-r),height:Math.max(0,s.height-t-b),r:Math.max(0,s.r-bw)}});Sf.one=S.one}
 const sh=makeShell(L,Sf,frontLook(lk,!!U),cls,ch,D,onEnd,false);sh._So=S;
 if(U&&hasRim(lk)&&sh.isConnected){const b=makeShell(U,S,underLook(lk),cls,ch,D,null,false);if(b.isConnected){sh._bk=b;b._front=sh}}
 return sh}
/* the drawn outline of each box whose shell is moving, from the shell's own progress (no layout read): a change that
   cuts in starts from these */
function drawnNow(){const m=new Map();for(const sh of document.querySelectorAll("#oa-shapes>.oa-shell,#oa-flat>.oa-shell")){const p=sh._oaPiece,S=sh._So||sh._S;if(!(p||sh._pend)||!S||!S.one)continue;
  const a=sh.children[0]&&sh.children[0].getAnimations()[0];if(!a)continue;const pr=a.effect.getComputedTiming().progress;if(pr==null)continue;
  const sc=sh._scroll,dx=sc?sh._sx-sc.scrollLeft:0,dy=sc?sh._sy-sc.scrollTop:0,put=(el,q)=>{const l=q.left+dx,t=q.top+dy;m.set(el,{left:l,top:t,width:q.width,height:q.height,right:l+q.width,bottom:t+q.height})};
  /* a union shell stands for its tiles until they take over: each tile as its own samples draw it now */
  if(sh._pend){for(const x of sh._pend)put(x.el,sampleAt(x.S,pr))}else put(p,sampleAt(S,pr))}return m}
/* the hand-over of a union shell to its tiles. The tiles' shells are made HAND ms after the
   click, after the change's first frames are on screen, while the compositor runs it; each of their runs is put on the
   union's own start time, so at every moment the tiles draw the outline the union draws, and the union goes in the same
   task (one commit, one frame). make(n,S): the tile's shell (tileShell) */
const HAND=90;
function unionRun(sh,list,make){const gen=sh._gen;let tries=0;
 const go=()=>{if(!sh.isConnected||sh._gen!==gen)return;const a=(sh._anims||[])[0];if(!a)return;
  if(a.startTime==null){if(++tries<30)setTimeout(go,16);return}
  /* self-test (cohere, window.__oaHandProbe): every outer corner slice of the union against the nearest corner slice of
     its tiles in this very frame, as laid out (px); seamless when none is more than 1 px off */
  const P=window.__selftest&&window.__oaHandProbe,R4=e=>{const r=e.getBoundingClientRect();return[r.left,r.top,r.right,r.bottom]},ub=P?[5,6,7,8].map(k=>R4(sh.children[k])):null,ts=[];
  /* the tiles take the union's place among the layer's levels: appended last they would cover the
     group's own old content, laid right after the union */
  const UL=sh.parentNode;if(UL)UL._at=sh.nextSibling;
  try{for(const[n,S]of list){if(n.el._oaShell===sh)n.el._oaShell=null;let t=null;try{t=make(n,S)}catch(e){fail("union tiles",e)}
   if(!t){unbare(n.el);continue}
   for(const x of t._anims||[])try{x.startTime=a.startTime}catch(e){}
   t._t0=sh._t0;ts.push(t);if(t._scroll&&sh._scroll===t._scroll){t._sx=sh._sx;t._sy=sh._sy;t.style.translate=sh.style.translate}}}finally{if(UL)UL._at=null}
  if(P&&P.push)try{const tb=ts.flatMap(t=>[5,6,7,8].map(k=>R4(t.children[k])));let mx=0;
   for(const u of ub){let m=1e9;for(const q of tb)m=Math.min(m,Math.max(...u.map((v,i)=>Math.abs(v-q[i]))));mx=Math.max(mx,m)}
   P.push({max:+mx.toFixed(2),tiles:ts.length,of:list.length,progress:+(a.effect.getComputedTiming().progress||0).toFixed(3)})}catch(e){}
  release(sh)};
 setTimeout(go,HAND)}
/* the old content is covered, never gone at frame 0. The old screen's root (taken out of
   #main by the render) is laid once more, inert and hidden, in #oa-old over the shapes and under the page, at the place
   and width it had; only its pieces show, each cut to an outline on the change's clock. Ids and names are taken off
   first, so nothing finds or groups with the old copy */
function oldLayer(olds,c){const root=olds&&olds.root,rr=olds&&olds.rootR;let l=document.getElementById("oa-old");
 if(!root||!rr||!rr.width||root.isConnected&&!(l&&l.contains(root)))return null;holdEnd(true);
 if(!l){l=document.createElement("div");l.id="oa-old";l.setAttribute("aria-hidden","true");l.inert=true}
 if(root.parentNode)root.remove();l.textContent="";
 if(olds.rootSkip){for(const k of olds.rootSkip)if(k!==root&&root.contains(k))k.remove();olds.rootSkip=null}const after=[...document.body.children].filter(e=>/^oa-(under|shapes|flat)$/.test(e.id)).pop();
 if(l.parentNode!==document.body||l.previousElementSibling!==after){if(after)after.after(l);else document.body.prepend(l)}
l.style.left=px(c.left);l.style.top=px(c.top);l.style.width=px(Math.max(0,c.right-c.left));l.style.height=px(Math.max(0,c.bottom-c.top));
 const z=CR?CR.z:parseFloat(getComputedStyle(main).zoom)||1,w=document.createElement("div");
 w.style.cssText="position:absolute;left:0;top:0;"+(CR?CR.font:fontCss(main));
 for(const e of [root,...root.querySelectorAll("[id],[name],[autofocus]")]){e.removeAttribute("id");e.removeAttribute("name");e.removeAttribute("autofocus")}
 root.style.position="absolute";root.style.margin="0";root.style.left=px((rr.left-c.left)/z);root.style.top=px((rr.top-c.top)/z);root.style.width=px(rr.width/z);root.style.visibility="hidden";
 for(const e of root.querySelectorAll(".oa-oldbare"))e.classList.remove("oa-oldbare");
 w.appendChild(root);l.appendChild(w);w._scroll=scr();if(w._scroll){const p=scrollOf(w._scroll);w._sx=p.sx;w._sy=p.sy;scrollFollow()}return l}
/* end of the old copy: when its last cut ends (or it is cancelled) */
function oldDone(){const l=document.getElementById("oa-old");if(l){l.textContent="";l._hold=0}for(const a of document.querySelectorAll("#oa-shapes>.oa-win"))a.remove()}
/* a change that meets "Loading": the old screen stays as it was, still, in #oa-old (the placeholder is hidden) until the
   content arrives and the change plays from it; at most HOLD ms, then "Loading" shows as before */
const HOLD=1200;
/* the timer ends only its own hold, and only while the hold is still on (#main.oa-hold): once the content arrived, the
   change owns #oa-old and its windows end it. On expiry "Loading" shows, and content that comes later opens in place out of
   flat bars instead of bringing the old screen back over it (its pending olds become none) */
function holdOld(olds,c){const L=oldLayer(olds,c);if(!L)return false;const root=olds.root;root.style.visibility="visible";
 const h=L._hold=performance.now();main.classList.add("oa-hold");
 setTimeout(()=>{if(L._hold!==h||!main.classList.contains("oa-hold"))return;holdEnd();oldDone();if(PEND&&PEND.olds===olds)PEND.olds=[]},HOLD);return true}
function holdEnd(keep){main.classList.remove("oa-hold");const l=document.getElementById("oa-old");if(l&&!keep)l._hold=0}
/* the old copy laid out and read before the change writes anything else (read once, then only writes, so
   the change costs one layout, not one per window) */
function oldPrep(olds,c){const L=oldLayer(olds,c);if(!L)return null;const els=olds.map(o=>o.el&&L.contains(o.el)?o.el:null);
 return{L,rs:els.map(e=>e?e.getBoundingClientRect():null)}}
function oldCover(olds,OB,og,OGO,c,D,TS,lineOf,st,OP){st.old=0;if(!OP)return;const L=OP.L;
 const job=[];olds.forEach((o,k)=>{const el=o.el,r=OP.rs[k];if(!el||!r||!L.contains(el))return;
  if(o.look){const i=OB.indexOf(o),gi=og.findIndex(g=>g.m.includes(i)),G0=OGO.get(gi),G=G0&&G0.tiles?(G0.tiles.get(i)?{leave:G0.tiles.get(i)}:null):G0;if(!G||G.still)return;
   job.push({el,o,G,r})}else job.push({el,o,G:null,r})});
 /* their boxes as laid out again (read in oldPrep, before anything moved), then each is taken out into its own window */
 const rs=job.map(j=>j.r),wrap=L.firstElementChild,z=CR?CR.z:parseFloat(getComputedStyle(main).zoom)||1;let left=0;
 const LS0=document.getElementById("oa-shapes"),LS=LS0&&LS0._solo&&LS0._o&&LS0._o.left===c.left&&LS0._o.top===c.top?LS0:null;
 L._o={left:c.left,top:c.top};
 job.forEach((j,k)=>{const b=rs[k];if(!b.width||!b.height)return;const eb={left:b.left,top:b.top,width:b.width,height:b.height},G=j.G;let rect,ts;
  if(!G){ts=TS;rect=t=>({l:eb.left-8,r:eb.left+eb.width+8,T:eb.top+eb.height*t,B:eb.top+eb.height})}/* text: covered from its top line down */
  else if(G.leave){ts=tsOf(TS,G.leave);rect=t=>{const s=sampleAt(G.leave,t);return{l:s.left,r:s.left+s.width,T:s.top,B:s.top+s.height}}}/* closes with its shape */
  else{ts=TS;rect=t=>{const{O,L:y}=lineOf(G,t);return{l:O.left,r:O.left+O.width,T:Math.max(y,O.top),B:O.top+O.height}}}/* below the line that runs down its shape */
  const ws=winSamples(ts,rect,null);j.el._oaShape0=!G?eb:G.leave?sampleAt(G.leave,0):lineOf(G,0).O;j.el._oaWin0=ws[0];j.el._oaBase=eb;
  const ctx=ctxWrap(j.el,wrap),fw=document.createElement("div");fw.className="oa-winf";fw.style.cssText=wrap.style.cssText;fw.style.position="static";
  j.el.style.position="static";j.el.style.margin="0";j.el.style.boxSizing="border-box";j.el.style.visibility="visible";if(j.o.look)j.el.classList.add("oa-oldbare");
  if(ctx.inner){ctx.inner.appendChild(j.el);fw.appendChild(ctx.top)}else fw.appendChild(j.el);
  j.el.style.width=px(eb.width/z);j.el.style.height=px(eb.height/z);left++;
  /* where it is drawn: over every new shape, old text would stand on the new panels coming in. In the
     solo surface each old window is laid among the shapes' levels instead: text under every shape (first, level -1),
     a leaving piece's content right over its own closing shape (whose fill is one level down, .oa-lvlo, level 0), a morphing piece's over its group's shapes; every
     shape laid after it (the new panels) covers it */
  let PL=L;if(LS){PL=LS;const after=G&&(G.leave?[...LS.children].find(x=>x._So===G.leave):[...LS.children].filter(x=>x._grp!=null&&x._grp===G.gt).pop());
   if(after){LS._at=after.nextSibling;LS._z=G.leave?0:1}else if(G&&!G.leave){LS._at=null;LS._z=1}else{LS._at=LS.firstChild;LS._z=-1}}
  let w=null;try{w=winRun(PL,fw,eb,ws,"view-old",D,()=>{if(--left<=0)oldDone()},1)}finally{if(LS){LS._at=null;LS._z=null}}if(w){j.el._oaWinA=w.A;w.A._oaOld=1;w.A._oaKind=!G?"text":G.leave?"leave":"morph";w.A._oaGrp=G&&G.gt||null;w.A._oaCopy=j.el;st.old++}else left--});
 if(left<=0)oldDone()}
/* ---------- windows: content cut to a moving rectangle by transforms only ----------
   A clip-path animated per frame makes the main thread repaint every piece every frame. A window is three boxes: A (overflow hidden) whose top-left corner is the rectangle's top-left, B inside
   it (overflow hidden) whose bottom-right corner is the rectangle's bottom-right, so their overlap is the rectangle, and
   C inside B, moved back so its content sits at its page place (plus its ride). All three only translate, on one clock,
   so the compositor runs them and the main thread is idle while they move. The content is a copy of the piece laid in
   shallow copies of its parents (their classes, none of their layout), so the page's rules match it as they match the
   piece; the real piece is hidden meanwhile (.oa-winhide) and takes over in the frame the window ends. */
function ctxWrap(el,stop){let top=null,inner=null;
 for(let a=el.parentElement;a&&a!==stop&&a!==document.body;a=a.parentElement){const c=a.cloneNode(false);c.removeAttribute("id");c.removeAttribute("style");c.removeAttribute("name");
  for(const[k,v]of[["display","block"],["position","static"],["padding","0"],["margin","0"],["border","0"],["width","auto"],["height","auto"],["min-height","0"],["max-width","none"],["background","none"],["box-shadow","none"],["transform","none"],["overflow","visible"],["gap","0"],["filter","none"]])c.style.setProperty(k,v,"important");
  if(inner)c.appendChild(top);else inner=c;top=c}
 return{top,inner}}
/* the line height a copy inherits: the page's is a number (body 14px/1.45), so a 13 px line in a card is 18.85 px; the
   computed font of #main gives it as 20.3px, which every copied line would inherit, each 1.5 px too tall. A probe at
   twice the font size tells a number (its line doubles) from a length; kept until #main's font changes */
let LHK=null,LHV="normal";
const lineOf_=el=>{const cs=getComputedStyle(el),k=cs.font+"|"+cs.lineHeight;if(k===LHK)return LHV;LHK=k;const lh=cs.lineHeight;if(lh==="normal"||!el.isConnected)return LHV=lh;
 const p=document.createElement("i");p.setAttribute("aria-hidden","true");p.style.cssText="position:absolute;visibility:hidden;font-size:200%";el.appendChild(p);const l2=parseFloat(getComputedStyle(p).lineHeight),a=parseFloat(lh);p.remove();
 return LHV=Math.abs(l2-2*a)<=.02*a?String(+(a/parseFloat(cs.fontSize)).toFixed(5)):lh};
const fontCss=el=>{const cs=getComputedStyle(el);return`zoom:${parseFloat(cs.zoom)||1};font:${cs.font};line-height:${lineOf_(el)};color:${cs.color};letter-spacing:${cs.letterSpacing};text-align:${cs.textAlign}`};
function winLayer(c){let l=document.getElementById("oa-win");
 if(!l){l=document.createElement("div");l.id="oa-win";l.setAttribute("aria-hidden","true");l.inert=true}
 const old=document.getElementById("oa-old"),after=old&&old.parentNode===document.body?old:[...document.body.children].filter(e=>/^oa-(under|shapes|flat|old)$/.test(e.id)).pop();
 if(!l.children.length&&(l.parentNode!==document.body||l.previousElementSibling!==after)){if(after)after.after(l);else document.body.prepend(l)}
 if(c){l.style.left=px(c.left);l.style.top=px(c.top);l.style.width=px(Math.max(0,c.right-c.left));l.style.height=px(Math.max(0,c.bottom-c.top));l._o=c}l._scroll=scr();return l}
/* where a window's content lands. The browser rounds a line of text to a pixel row inside its layer, and the
   layer to a pixel on its own; a copy laid at 0 in a layer moved to 848.95 rounds otherwise than the page's own line at
   848.95 + 12.2. So the layer lands on a whole device pixel and the rest of the place is padding inside it (winRun_), as
   on the page; and the three translates, which add up to that place, keep four decimals (px rounds each to a tenth) */
const pxf=v=>+(+v).toFixed(4)+"px",dpFloor=v=>{const d=window.devicePixelRatio||1;return Math.floor(v*d)/d};
/* ws: [{t,l,T,r,B,dx,dy}] the window's rectangle and the content's ride at each sample (play linear, the run's curve);
   base: the content's page rect at rest; node: what is shown (sized to base); parent: the layer (with _o) */
function winRun(parent,node,base,ws,ch,D,onEnd,z){const _t=performance.now();try{return winRun_(parent,node,base,ws,ch,D,onEnd,z)}finally{PROF.winRun=(PROF.winRun||0)+performance.now()-_t}}
function winRun_(parent,node,base,ws,ch,D,onEnd,z){const o=parent._o||{left:0,top:0},Wm=Math.ceil(Math.max(1,...ws.map(w=>w.r-w.l)))+2,Hm=Math.ceil(Math.max(1,...ws.map(w=>w.B-w.T)))+2;
 const A=document.createElement("div"),B=document.createElement("div"),C=document.createElement("div");A.className="oa-win";B.className="oa-winb";C.className="oa-winc";
 A.style.width=B.style.width=px(Wm);A.style.height=B.style.height=px(Hm);
 const bx=dpFloor(base.left),by=dpFloor(base.top);C.style.padding=`${pxf(base.top-by)} 0 0 ${pxf(base.left-bx)}`;
 C.appendChild(node);B.appendChild(C);A.appendChild(B);const f=w=>w.t;
 const fa=ws.map(w=>({transform:`translate(${pxf(w.l-o.left)},${pxf(w.T-o.top)})`,offset:f(w)})),fb=ws.map(w=>({transform:`translate(${pxf(w.r-Wm-w.l)},${pxf(w.B-Hm-w.T)})`,offset:f(w)})),
  fc=ws.map(w=>({transform:`translate(${pxf(bx+(w.dx||0)-(w.r-Wm))},${pxf(by+(w.dy||0)-(w.B-Hm))})`,offset:f(w)}));
 for(const fr of[fa,fb,fc]){fr[0].offset=0;fr[fr.length-1].offset=1}/* samples in progress: the run's one curve times them */
 A.style.transform=fa[0].transform;B.style.transform=fb[0].transform;C.style.transform=fc[0].transform;if(parent._z!=null)A.style.zIndex=parent._z;
 if(parent._at&&parent._at.parentNode===parent)parent.insertBefore(A,parent._at);else parent.appendChild(A);
 A._scroll=parent._scroll||null;if(A._scroll){const p=scrollOf(A._scroll);A._sx=p.sx;A._sy=p.sy;scrollFollow()}A._ws=ws;A._base=base;
 /* a part of the window that holds still for the whole run (A of a tile whose line runs down it, B of a
    window that only moves) keeps its place by its own transform instead of a run; C (the content) always runs */
 const still=fr=>(ch==="view"||ch==="view-old")&&!NOHELD()&&fr.every(x=>x.transform===fr[0].transform);
 const ps=[[A,fa],[B,fb],[C,fc]].filter(([e,fr],i)=>i===2||!still(fr));
 let left=ps.length,fin=false;const end=how=>{if(fin||--left>0&&how!=="cancelled")return;fin=true;A.remove();if(onEnd)try{onEnd(how)}catch(e){console.error("motion: onEnd",e)}};
 const xs=ps.map(([e,fr])=>M.run(ch,e,fr,{duration:D,still:true,onEnd:end}));if(xs.some(x=>!x)){xs.forEach(x=>{try{x&&x.cancel()}catch(_){}});end("cancelled");return null}
 return{A,anim:xs[xs.length-1]}}
/* ---------- pills by transforms only ----------
   A pill that changes width (the tab lens, the second row's lens and bar, the title row's "as of" and chapter pills)
   is not a width or clip-path animation (re-laid and repainted on the main thread every frame) but two clippers of the
   pill's height and radius that only translate: A (its left end at the pill's left edge) holds B (its right end at
   the pill's right edge), so their overlap is the pill with both ends round. B carries the pill's own fill and inner
   rim; A carries its outer shadow (a filter, drawn by the GPU); a content copy (o.node) rides in C at its page place.
   el: the real pill, hidden while the copy runs (visibility; o.hide "op": opacity, so it stays clickable). x/w: left
   edge and width in el's offset parent (x0,w0 -> x1,w1), y: its translate y. Returns the run or null (el untouched). */
const outerShadow=bs=>{const f=[];for(const s of parseShadows(bs))if(!s.inset&&(s.b||s.x||s.y||s.sp))f.push(`drop-shadow(${s.x}px ${s.y}px ${+(s.b/2).toFixed(1)}px ${s.c})`);return f.join(" ")||"none"};
const innerShadow=bs=>(!bs||bs==="none")?"none":bs.split(SHADOW).filter(s=>/\binset\b/.test(s)).join(",")||"none";
function pillRun(ch,el,x0,w0,x1,w1,y,D,o){o=o||{};if(!el||!el.parentNode)return null;const h=o.h||el.offsetHeight;if(!h||!(w0>0)||!(w1>0))return null;
 const cs=getComputedStyle(el),Wm=Math.ceil(Math.max(w0,w1))+1,rad=Math.min(h/2,parseFloat(cs.borderTopLeftRadius)||h/2),top=o.top!=null?o.top:el.offsetTop;
 /* the wrappers are <i>: each says font-style/weight inherit, or the browser's own i{font-style:italic} reaches a copy
    of the second row's labels (labelsOpen) and draws them italic for the whole change */
 const A=document.createElement("i"),B=o.node?document.createElement("i"):el.cloneNode(false);A.className="oa-pill";A.setAttribute("aria-hidden","true");
 if(!o.node){B.removeAttribute("id");B.classList.add("oa-pillb")}
 A.style.cssText=`font-style:inherit;font-weight:inherit;position:absolute;display:block;left:0;top:${px(top)};width:${px(Wm)};height:${px(h)};margin:0;padding:0;overflow:hidden;border-radius:${px(rad)};pointer-events:none;z-index:${cs.zIndex==="auto"?0:cs.zIndex};filter:${o.node?"none":outerShadow(cs.boxShadow)};transform-origin:0 0`;
 B.style.cssText=`${o.node?"font-style:inherit;font-weight:inherit;":""}position:absolute;display:block;left:0;top:0;right:auto;bottom:auto;width:${px(Wm)};height:${px(h)};margin:0;overflow:hidden;border-radius:${px(rad)};pointer-events:none;opacity:1;transition:none;animation:none;transform-origin:0 0;box-shadow:${o.node?"none":innerShadow(cs.boxShadow)}`;
 /* its look comes from its computed style (an id rule or an inline colour would not reach the copy) */
 if(!o.node){B.style.background=cs.background;B.style.border=cs.border;B.style.boxSizing=cs.boxSizing;const bf=cs.backdropFilter;if(bf&&bf!=="none")B.style.backdropFilter=bf}
 const fa=[{transform:`translate(${px(x0)},${px(y||0)})`},{transform:`translate(${px(x1)},${px(y||0)})`}],fb=[{transform:`translate(${px(w0-Wm)},0px)`},{transform:`translate(${px(w1-Wm)},0px)`}];
 let C=null,fc=null;if(o.node){C=document.createElement("i");C.className="oa-pillc";C.style.cssText="font-style:inherit;font-weight:inherit;position:absolute;display:block;left:0;top:0;pointer-events:none;transform-origin:0 0";C.appendChild(o.node);B.appendChild(C);
  /* C keeps the content at its page place (o.at: its left in the same frame as x) while A and B move */
  const at=o.at||0;fc=[{transform:`translate(${px(at-x0-(w0-Wm))},0px)`},{transform:`translate(${px(at-x1-(w1-Wm))},0px)`}]}
 A.style.transform=fa[0].transform;B.style.transform=fb[0].transform;if(C)C.style.transform=fc[0].transform;A.appendChild(B);A._oaOwner=el;A._oaCopy=o.node||null;A._oaB=B;
 const hide=o.hide==="op"?"opacity":"visibility",hv=o.hide==="op"?"0":"hidden";
 /* in a row (o.parent): inside a box of the row's size that clips (overflow:clip), so the clippers' spare width never
    widens the scrolling area */
 let W=null;if(o.parent){W=document.createElement("i");W.className="oa-pillbox";W.setAttribute("aria-hidden","true");
  W.style.cssText="font-style:inherit;font-weight:inherit;position:absolute;display:block;left:0;top:0;right:0;bottom:0;overflow:clip;pointer-events:none;z-index:"+(cs.zIndex==="auto"?0:cs.zIndex);W.appendChild(A);o.parent.appendChild(W)}else el.after(A);
 const prev=el._oaPill;if(prev&&prev.isConnected){const pw=prev.parentNode;prev.remove();if(pw&&pw.classList&&pw.classList.contains("oa-pillbox"))pw.remove()}el._oaPill=A;if(!o.keep)el.style.setProperty(hide,hv,"important");
 let fin=false;const end=how=>{if(fin)return;fin=true;A.remove();if(W)W.remove();if(el._oaPill===A){el._oaPill=null;if(!o.keep)el.style.removeProperty(hide)}if(o.onEnd)try{o.onEnd(how)}catch(e){console.error("motion: onEnd",e)}};
 const xs=[[A,fa],[B,fb]].concat(C?[[C,fc]]:[]).map(([e,fr])=>M.run(ch,e,fr,{duration:D,still:!o.exit,exit:!!o.exit,onEnd:how=>{if(how!=="finished"||e===A)end(how)}}));
 if(xs.some(x=>!x)){xs.forEach(x=>{try{x&&x.cancel()}catch(_){}});end("skipped");return null}
 /* a leaving pill ends as a line on its edge: it goes over the last 20 % like every closing, never whole in one frame */
 if(o.exit)M.run(ch,A,[{opacity:1,offset:0},{opacity:1,offset:.8},{opacity:0,offset:1}],{duration:D,exit:true});
 return xs[0]}
/* the samples of a window: rect(t) -> {l,T,r,B}, ride d0 going to 0 on the same samples; ts: the sample offsets */
const winSamples=(ts,rect,d0)=>ts.map(t=>Object.assign({t,dx:d0?d0.dx*(1-t):0,dy:d0?d0.dy*(1-t):0},rect(t)));
const tsOf=(...S)=>[...new Set([0,.125,.25,.375,.5,.625,.75,.875,1].concat(...S.filter(Boolean).map(x=>x.map(s=>s.t))))].sort((a,b)=>a-b);
/* scale: a piece with more than CAP elements (a 1,200-row chapter list is ~21,000) is copied without
   the parts that lie wholly below the visible area, and the old screen's root is laid again without them, so a change
   adds a screenful of copied elements instead of doubling the page's style and layout work. Only what lies below goes:
   leaving out later siblings never moves earlier ones, and every copy keeps its box size from the real piece. The
   reads happen in the change's read phase (snap, before the render; morphScreen's CR block) */
const CAP=1500;
const bigOf=el=>!!el&&el.getElementsByTagName("*").length>CAP;
function belowOf(el,bot,out){out=out||[];for(const k of el.children){const r=k.getBoundingClientRect();
  if(r.top>bot&&(r.width||r.height)){out.push(k);continue}if(k.children.length&&k.getElementsByTagName("*").length>CAP/8)belowOf(k,bot,out)}return out}
function cloneSkip(el,skip){if(!skip||!skip.length)return el.cloneNode(true);const S=new Set(skip),A=new Set();
 for(const k of skip)for(let a=k.parentElement;a&&a!==el&&!A.has(a);a=a.parentElement)A.add(a);
 const rec=e=>{const c=e.cloneNode(false);for(const k of e.childNodes){if(S.has(k))continue;c.appendChild(k.nodeType===1&&A.has(k)?rec(k):k.cloneNode(true))}return c};return rec(el)}
/* a copy of a new piece in a window in #oa-win; the piece itself is hidden until the window ends */
function newWin(L,el,base,ws,ch,D,bareBox){const ctx=ctxWrap(el,main),cl=cloneSkip(el,el._oaSkip);el._oaSkip=null;cl.removeAttribute("id");for(const e of cl.querySelectorAll("[id],[name],[autofocus]")){e.removeAttribute("id");e.removeAttribute("name");e.removeAttribute("autofocus")}
 cl.classList.remove("oa-winhide");if(bareBox)cl.classList.add("oa-winbare");cl.style.setProperty("margin","0","important");cl.style.boxSizing="border-box";cl.style.position="static";cl.style.transform="none";cl.style.translate="none";
 const fw=document.createElement("div");fw.className="oa-winf";fw.style.cssText=CR?CR.font:fontCss(main);const z=CR?CR.z:parseFloat(getComputedStyle(main).zoom)||1;
 if(ctx.inner){ctx.inner.appendChild(cl);fw.appendChild(ctx.top)}else fw.appendChild(cl);
 const sizeOf={style:cl.style};el.classList.add("oa-winhide");
 const w=winRun(L,fw,base,ws,ch,D,()=>{if(el._oaWin===w)el._oaWin=null;if(!el._oaWin)unhide(el)},1);
 if(!w){el.classList.remove("oa-winhide");return null}cl.style.width=px(base.width/z);cl.style.height=px(base.height/z);el._oaWin=w;w.A._oaOwner=el;w.A._oaCopy=cl;return w}

/* the canvas behind a new text window, in #oa-shapes (solo surface only), when old content lies under it at any time */
function backRun(A,D){const LS=document.getElementById("oa-shapes");if(!LS||!LS._solo||!A._ws)return null;const ws=A._ws,box=w=>({l:w.l,r:w.r,T:w.T,B:w.B});
 const fin=box(ws[ws.length-1]),hit=[...LS.children].some(o=>o._oaOld&&o._ws&&o._ws.some(q=>q.r>fin.l&&q.l<fin.r&&q.B>fin.T&&q.T<fin.B));if(!hit)return null;
 const base={left:fin.l,top:fin.T,width:Math.max(1,fin.r-fin.l),height:Math.max(1,fin.B-fin.T)},n=document.createElement("div");
 n.style.cssText=`width:${px(base.width)};height:${px(base.height)};background:${CANVAS}`;
 LS._at=[...LS.children].find(x=>x._grp!=null&&/:n\d+$/.test(x._grp))||null;LS._z=1;
 let w=null;try{w=winRun(LS,n,base,ws.map(q=>({t:q.t,l:q.l,r:q.r,T:q.T,B:q.B,dx:0,dy:0})),"view",D,null)}finally{LS._at=null;LS._z=null}
 if(w)w.A.classList.add("oa-back");return w}
/* the screen change. Returns the animations of the real pieces */
/* CR: what a change reads of the page (scroll, zoom, font), taken once before its first write; the shells and windows
   use it instead of reading again after writing, which would force a style and layout pass per shell */
let CR=null;const scrollOf=s=>CR&&CR.s===s?CR:{sx:s.scrollLeft,sy:s.scrollTop};
let PROF={},AP={};function changeScreen(olds,c,opt){try{return morphScreen(olds,c,opt)}finally{CR=null}}
function morphScreen(olds,c,opt){const _t0=performance.now();PROF={};opt=opt||{};CANVAS=canvasColor();const ps=pieces(c),out=[];PROF.pieces=performance.now()-_t0;if(!ps.length){holdEnd();oldDone();return out}
 /* xclip before any read: it clamps the scroller's sideways scroll, which the shells take as their start (a read before
    it put every shell 4 px off in the stalled pileup run) */
 /* both early returns end a hold first: otherwise #main stays hidden behind the frozen old screen until
    the hold's timer */
 xclip();if(ps.length===1&&ps[0]===main&&olds.length){holdEnd();oldDone();openWhole(main);return M.anims("view")}
 /* every read first: the new boxes, the text pieces, scroll and font, then the old copy laid out and read once */
 const news=ps.map(el=>({el,key:keyOf(el),r:box(el,c),rad:radOf(el),look:look(el)})),col=colOf(c),D=T.warp;
 for(const n of news){if(!n.look)n.br=n.el.getBoundingClientRect();n.el._oaSkip=bigOf(n.el)?belowOf(n.el,c.bottom+120):null}
 {const s=scr();CR={s,sx:s?s.scrollLeft:0,sy:s?s.scrollTop:0,z:parseFloat(getComputedStyle(main).zoom)||1,font:fontCss(main)}}
 let OP=null;try{OP=oldPrep(olds,c)}catch(e){fail("old content",e)}PROF.read=performance.now()-_t0;
 const NB=news.filter(n=>n.look),OB=olds.filter(o=>o.look),ng=groupsOf(NB),og=groupsOf(OB);
 const P=plan(og.map(g=>({key:g.key,r:g.r})),ng.map(g=>({key:g.key,r:g.r})),TRAVEL,col);PROF.plan=performance.now()-_t0;
 const st={groups:0,leaving:0,still:0,text:0,open:0,tiles:0,sideways:0,widthMax:0,acts:[],js:[]},jobs=[];
 /* the one surface: the look most boxes have gives the layer's rim and shadow; a box of another look moves in the
    plain layer (no filter) */
 const SM=surfMode(),LU=SM==="under"?underLayer(c):null,LF=shapes(c),LP=flatLayer(c),LW=winLayer(c),cnt=new Map();
 let SF="",bn=0;if(SM==="filter"){for(const n of NB.concat(OB)){const f=surfaceOf(n.look);cnt.set(f,(cnt.get(f)||0)+1)}for(const[f,k]of cnt)if(f&&k>bn){bn=k;SF=f}}
 LF.style.filter=SF||"none";LF._solo=SM==="solo";LP._solo=SM==="solo";const layerOf=lk=>SM!=="filter"||SF&&surfaceOf(lk)===SF?LF:LP;
 const shell=(S,lk,cls,ch,onEnd)=>shapeShell(layerOf(lk),LU,S,lk,cls,ch,D,onEnd);
 const sample=(t,r,rad)=>({t,left:+r.left.toFixed(2),top:+r.top.toFixed(2),width:+Math.max(0,r.width).toFixed(2),height:+Math.max(0,r.height).toFixed(2),r:+Math.max(0,Math.min(rad,r.width/2,r.height/2)).toFixed(2)});
 /* leaving: old groups nothing took (or whose trip was cut) merge into the edge of the nearest new group, tile by tile */
 /* a leaving group merges as one shape: the outline around its boxes closes into the near edge of its neighbour */
 /* what each old group does, for its content: {leave:S} closes with its shape, {F,U} is covered by its group's line */
 const OGO=new Map(),TS=[0,.125,.25,.375,.5,.625,.75,.875,1];
 /* every shell of one group carries the group's token (_grp): the self-test counts a group dividing or merging along its
    seams as one grouped shape */
 const GT=++GSEQ;let lvt=0;
 let lv=0;for(const z of P.squeeze.concat(P.merge)){const g=og[z.o],N=ng[z.to]?ng[z.to].r:null,U=g.r,Lw=edgeLine(U,N,col),o=OB[g.m[0]];st.leaving++;if(lv>=MAXLV)continue;lv++;
  if(Lw.width<.5&&Lw.height>.5)st.sideways++;const tok=GT+":o"+z.o,rs=g.m.map(i=>OB[i].r);
  /* a leaving row of tiles side by side: its tiles merge sideways first, their seams closing towards
     the row's middle until LEAVEJ, then close into the line as one. At most LVT tiles a change go this way (each is a
     shell of 10 runs; the animation count sets how late the first frame comes); a longer row closes as one shape */
  if(g.m.length>1&&lvt+g.m.length<=LVT&&sideBy(rs)){lvt+=g.m.length;st.sideways++;const gl=closeGaps(rs),fl=gl.map(r=>fanR(r,U)),Uj=lerpR(U,Lw,LEAVEJ),tiles=new Map();
   g.m.forEach((i,k)=>{const lk=OB[i].look,S=[sample(0,rs[k],lk.rad),sample(LEAVEJ,mapTo(fl[k],U,Uj),lk.rad),sample(1,mapTo(fl[k],U,Lw),0)];S.one=true;
    const J=joinOf(fl,k,U);if(J.ext){S.ext=J.ext;S.extFrom=LEAVEJ}const sh=shell(S,lk,"oa-sq","view-sq",null);if(sh){sh._grp=tok;if(sh.classList.contains("oa-lv"))sh.classList.add("oa-lvlo")}tiles.set(i,S)});
   OGO.set(z.o,{tiles});continue}
  const S=[sample(0,U,o.look.rad),sample(1,Lw,0)];S.one=true;const sh=shell(S,o.look,"oa-sq","view-sq",null);if(sh){sh._grp=tok;if(sh.classList.contains("oa-lv"))sh.classList.add("oa-lvlo")}OGO.set(z.o,{leave:S})}
 /* a group that morphs into its counterpart: one line runs down its outline on the change's clock; the new content
    shows above it, the old content below it, so the two never overlap and neither pops (design point 5) */
 const lineOf=(G,t)=>{const O=lerpR(G.F,G.U,t);return{O,L:O.top+O.height*t}};
 /* the new groups */
 const tileShell=(n,S)=>{S.one=true;
  if(n.el._oaShell&&n.el._oaShell.isConnected)release(n.el._oaShell); /* one shell per box */
  const sh=shell(S,n.look,"oa-shell","view-sh",()=>{if(n.el._oaShell===sh){n.el._oaShell=null;n.el._oaParts=null;unbare(n.el)}});
  if(!sh.isConnected)return null;
  n.el._oaShell=sh;sh._oaPiece=n.el;sh._grp=n.gt;n.el.classList.add("oa-shelled","oa-bare");return sh};
 const tileRun=(n,S,G,U)=>{S.one=true;st.tiles++;
  if(!U&&!tileShell(n,S)){st.tiles--;return}
  /* its content: a copy in a window that is its own outline (above the group's line), riding with the shape in both
     directions by the part of its move that is not a change of size (at most TRAVEL px), on the same curve */
  const eb={left:n.r.left,top:n.r.top-(n.r.y0||0),width:n.r.width,height:n.r.full||n.r.height},d0=rideOf(S[0],S[S.length-1]);
  const ws=winSamples(tsOf(S),t=>{const s=sampleAt(S,t),y=G?lineOf(G,t).L:1e9;return{l:s.left,r:s.left+s.width,T:s.top,B:Math.min(s.top+s.height,y)}},d0);
  const w=newWin(LW,n.el,eb,ws,"view",D,!(n.look&&n.look.grad));if(w)out.push(w.anim)};
 /* a tile that stays where it is while its content changes: only the line runs over it */
 const lineRun=(n,G)=>{const eb={left:n.r.left,top:n.r.top-(n.r.y0||0),width:n.r.width,height:n.r.full||n.r.height};
  const w=newWin(LW,n.el,eb,winSamples(TS,t=>({l:eb.left,r:eb.left+eb.width,T:eb.top,B:Math.min(eb.top+eb.height,lineOf(G,t).L)}),null),"view",D,false);if(w)out.push(w.anim)};
 /* re-counted rows split into separate tiles; the change keeps at most MAXG shapes, so rows only split while the count
    allows it (largest first is not needed: rows are few) and the rest move as one joined group as before */
 const SIDE=new Set();{let n=ng.filter((g,gi)=>P.acts[gi].kind!=="still").length+og.filter((h,oi)=>!P.acts.some(x=>x.o===oi)).length;
  ng.forEach((g,gi)=>{const a=P.acts[gi],o=a.o>=0?og[a.o]:null;if(a.kind==="still"||!o||a.far||a.kind==="enter"||o.m.length===g.m.length||g.m.length<2&&!sideBy(o.m.map(i=>OB[i].r)))return;
   const extra=g.m.length-1+sideMap(o.m.map(i=>OB[i].r),g.m.map(i=>NB[i].r)).free.length;if(n+extra<=MAXG){n+=extra;SIDE.add(gi)}})}
 ng.forEach((g,gi)=>{const a=P.acts[gi];st.acts.push(a.kind+(a.far?"/far":"")+(a.split?"/split":"")+(g.m.length>1?"/group"+g.m.length:""));
  if(a.kind==="still"){st.still+=g.m.length;if(a.o>=0)OGO.set(a.o,{still:true});return}st.groups++;
  const o=a.o>=0?og[a.o]:null,one=!!o&&!a.far&&o.m.length===g.m.length&&(o.key!=null&&o.key===g.key||g.m.length===1);
  /* nothing to come from, or its old shape is farther than TRAVEL (its old spot merges away): it splits out of the edge
     of the nearest shape on screen when it starts (an old one), else of its nearest new neighbour; never a copy of
     the old shape appearing next to it */
  let F;if(a.kind==="enter"||a.far){const ko=nearestTo(g.r,og.map(h=>h.r));let N=ko>=0?og[ko].r:null;
   if(!N){const k=nearestTo(g.r,ng.map((h,j)=>P.acts[j].kind!=="enter"?h.r:null),gi),k2=k<0?nearestTo(g.r,ng.map(h=>h.r),gi):k;N=k2>=0?ng[k2].r:null}F=edgeLine(g.r,N,col);if(F.width<.5&&F.height>.5)st.sideways++;
   /* a whole row that opens with nothing old to come from grows from a shorter bud, so it opens out sideways as much as down */
   else if(a.kind==="enter"&&g.m.length>1&&F.height<.5&&F.width>1){const w=F.width*.45;F={left:+(F.left+(F.width-w)/2).toFixed(2),top:F.top,width:+w.toFixed(2),height:0}}}
  else F=a.from;
  const rs=g.m.map(i=>NB[i].r),gl=closeGaps(rs),U=g.r,rg=rideOf.raw(F,U);let fc=Math.max(0,Math.min(FAN,TRAVEL-2-Math.hypot(rg.dx,rg.dy))),fl=gl.map(r=>fanR(r,U,fc));
  /* no tile of a group rides past TRAVEL (a tile cut alone breaks the joints and the union shell): a row opening from a
     short bud spreads its outer tiles sideways, so the bud grows towards the row's length and the fan shrinks until each
     tile's ride fits */
  /* a row of tiles side by side that opens with nothing old to come from (or from too far away): neighbours pair up and
     each pair splits sideways out of an up-and-down bud on its seam (a quarter of the height), a tile left alone opens
     from a bud at its middle; the seams open over the whole run and no tile rides more than half a gap (one bud for the
     whole row would spread its outer tiles sideways past TRAVEL, or have to stay nearly the row's length) */
  const own=(a.kind==="enter"||a.far)&&g.m.length>1&&F.height<.5&&sideBy(rs),pr=rs.map(()=>-1);
  if(own)for(let k=0;k+1<rs.length;k++){if(pr[k]>=0)continue;const a1=rs[k],b1=rs[k+1],vo=Math.min(a1.top+a1.height,b1.top+b1.height)-Math.max(a1.top,b1.top);
   if(vo>=.5*Math.min(a1.height,b1.height)&&b1.left>=a1.left+a1.width-1&&b1.left-(a1.left+a1.width)<=40){pr[k]=k+1;pr[k+1]=k}}
  if(g.m.length>1&&!own){const worst=()=>Math.max(...fl.map((u,k)=>{const e=rideOf.raw(mapTo(u,U,F),gl[k]);return Math.hypot(e.dx,e.dy)}));
   for(let i=0;i<8&&worst()>TRAVEL-1;i++){const fh=F.height<.5&&F.width>0&&F.width<U.width-.5,fv=F.width<.5&&F.height>0&&F.height<U.height-.5;
    if(fh){const w=Math.min(U.width,F.width+(U.width-F.width)/2.5);F={left:+(F.left+F.width/2-w/2).toFixed(2),top:F.top,width:+w.toFixed(2),height:0}}
    else if(fv){const h=Math.min(U.height,F.height+(U.height-F.height)/2.5);F={left:F.left,top:+(F.top+F.height/2-h/2).toFixed(2),width:0,height:+h.toFixed(2)}}
    else if(fc>.5){fc=fc>4?fc/2:0;fl=gl.map(r=>fanR(r,U,fc))}else break}}
  const G=o&&!a.far&&a.kind!=="enter"?{F,U,gt:GT+":n"+gi}:null;if(G)OGO.set(a.o,G);
  g.m.forEach((i,k)=>{const n=NB[i],q=n.r,rad=n.look.rad;n.gt=GT+":n"+gi;
   if(one&&g.m.length>1){const or=OB[o.m[k]].r;if(Math.abs(or.left-q.left)<1&&Math.abs(or.top-q.top)<1&&Math.abs(or.width-q.width)<1&&Math.abs(or.height-q.height)<1){st.still++;if(G)lineRun(n,G);return}
    return jobs.push({n,S:[sample(0,inCol(pull(or,q,TRAVEL),col),rad),sample(1,q,rad)],G})}
   /* a row that becomes a row of another count (three columns into two and back, two side by side into one card):
      each new tile starts as the old tile it overlaps most; tiles that share one old tile split it side by side; an
      old tile no new one took merges sideways into the nearest new tile (below). In both directions, at most TRAVEL px */
   if(SIDE.has(gi)&&G&&o&&o.m.length!==g.m.length){const ot=o.m.map(i=>OB[i].r),sh=sideMap(ot,g.m.map(i=>NB[i].r));const s0=sh.from[k];
    return jobs.push({n,S:[sample(0,inCol(pull(s0,q,TRAVEL),col),rad),sample(1,q,rad)],G,side:sh})}
   if(g.m.length===1)return jobs.push({n,S:[sample(0,F,rad),sample(1,q,rad)],G});
   /* a group: joined edge to edge while it moves, it divides into its tiles after JOIN (a third of the time; keyframe
      offsets are progress along EASE). Side by side tiles start as the slices of a row whose seams sit nearer its
      middle (fanR) and fan out to their places while the seams open: the division runs sideways for two thirds of
      the time */
   /* a pair is one joined shape until JOIN, like any group (its bud a line on its seam,
      the pair's union growing out of it), so it starts as one union shell (10 runs at the click instead of 20) and
      its seam opens sideways from a third of the time to the end. A pair the union cannot draw (tiles of other heights)
      still moves as these two tiles, joined until JOIN */
   if(own){const p=pr[k];
    /* the bud is a short pill on the seam, long enough that its narrower tile starts 2 corner radii wide (a line of width 0 gives tiles narrower than their corners
       early on, so the union's corners and the tiles' differ and no union is drawn); the seam stays where it is */
    if(p>=0&&!(window.__selftest&&/nopair/.test(window.__oaVariant||""))){const a0=Math.min(k,p),pg=closeGaps([rs[a0],rs[a0+1]]),Up=unionOf(pg),hb=Up.height*.25,x=pg[0].left+pg[0].width,
      bw=Math.min(Up.width*.5,2*Math.max(2,rad||0)*Up.width/Math.max(1,Math.min(pg[0].width,pg[1].width))),Fp={left:+(x-bw*pg[0].width/Up.width).toFixed(2),top:+(Up.top+(Up.height-hb)/2).toFixed(2),width:+bw.toFixed(2),height:+hb.toFixed(2)},u=pg[k-a0];
     const S=[sample(0,mapTo(u,Up,Fp),rad),sample(JOIN,mapTo(u,Up,lerpR(Fp,Up,JOIN)),rad),sample(1,q,rad)];
     const J=joinOf(pg,k-a0,Up);S.inner=J.inner;if(J.ext)S.ext=J.ext;return jobs.push({n,S,G,grp:gi+"p"+a0})}
    const x=q.left+q.width/2,h=q.height*.25;
    return jobs.push({n,S:[sample(0,{left:+x.toFixed(2),top:+(q.top+(q.height-h)/2).toFixed(2),width:0,height:+h.toFixed(2)},rad),sample(1,q,rad)],G})}
   {const u=fl[k],S=[sample(0,mapTo(u,U,F),rad),sample(JOIN,mapTo(u,U,lerpR(F,U,JOIN)),rad),sample(1,q,rad)];
    /* the sides where it is joined to a neighbour: its fill is not inset there while joined, so the fills meet and no
       rim line shows inside the group (with the fill inset on every side the group read as separate tiles); and how
       far it may reach into the neighbour on each joined side (solo shells): the narrowest touching neighbour's size
       over its own */
    const J=joinOf(fl,k,U);S.inner=J.inner;if(J.ext)S.ext=J.ext;
    jobs.push({n,S,G,grp:gi})}});
  /* the old tiles of a re-counted row that no new tile took: each merges sideways into the edge of the nearest new tile,
     always through an up-and-down line at that tile's near side (at most TRAVEL past its own), at its own height: when
     the new row sits higher or lower the line stays sideways (edgeLine would squash it up or down) */
  if(SIDE.has(gi)&&G&&o&&o.m.length!==g.m.length){const ot=o.m.map(i=>OB[i].r),nt=g.m.map(i=>NB[i].r),sh=sideMap(ot,nt);st.sideways+=sh.splits;
   sh.free.forEach(j=>{const r=ot[j],lk=OB[o.m[j]].look,N=nt[nearestTo(r,nt)],rt=r.left+r.width/2>N.left+N.width/2,
     x=clampv(rt?N.left+N.width:N.left,r.left-TRAVEL,r.left+r.width+TRAVEL),Lw=inCol(sideLine(r,N,x),col);st.leaving++;if(Lw.width<.5&&Lw.height>.5)st.sideways++;
    const S=[sample(0,r,lk.rad),sample(1,Lw,0)];S.one=true;const sq=shell(S,lk,"oa-sq","view-sq",null);if(sq)sq._grp=GT+":n"+gi})}});
 /* the screen as a whole never lurches: the mean sideways move of all shapes (the part that is not a change of size)
    is taken out of the shapes that move sideways, so they change in place relative to each other. A
    joined group shifts as one (its fanned tiles ride unevenly, and shifting only the riding ones breaks the joints and
    the union shell); the shift is found by bisection on the sum (a growing tile's ride stays 0 when it shifts a little,
    a tile of fixed width takes all of it) */
 {const ky=j=>j.kg!=null?"g"+j.kg:j.grp!=null?"g"+j.grp:j.side&&j.G?j.G:j,lim=TRAVEL-.5;
  /* drawn shapes: a joined group is one union shell until its tiles take over, then each tile is one shape; the shift
     balances both counts at once */
  let units,NU;
  /* a group whose union cannot be drawn (its tiles' corners or looks differ, unionMiss below) shows its tiles from the
     first frame, so it counts as tiles here too */
  const asTiles=()=>{let n=0;const by=new Map();for(const j of jobs)if(j.grp!=null)(by.get(j.grp)||by.set(j.grp,[]).get(j.grp)).push(j);
   for(const[k,g]of by){const lk=g[0].n.look;if(SM!=="solo"||g.some(j=>j.n.look.css!==lk.css||j.n.look.rad!==lk.rad)||!unionSamples(g.map(j=>j.S),lk.rad)){n++;(st.unionMiss=st.unionMiss||[]).push("tiles");for(const j of g){j.kg=k;delete j.grp}}}return n>0};asTiles();
  const mkUnits=()=>{units=[];const gm=new Map();jobs.forEach((j,i)=>{if(j.grp!=null){let u=gm.get(j.grp);if(!u){u={is:[]};gm.set(j.grp,u);units.push(u)}u.is.push(i)}else units.push({is:[i]})});NU=Math.max(1,units.length)};mkUnits();
  const NJ=Math.max(1,jobs.length),moved=(i,s,on)=>{const a=jobs[i].S[0];return on&&on[i]&&s?{left:a.left-s,top:a.top,width:a.width,height:a.height}:a};
  const uRide=(u,s,on)=>{if(u.is.length<2){const i=u.is[0],S=jobs[i].S;return rideOf.raw(moved(i,s,on),S[S.length-1]).dx}
   return rideOf.raw(unionOf(u.is.map(i=>moved(i,s,on))),unionOf(u.is.map(i=>{const S=jobs[i].S;return S[S.length-1]}))).dx};
  const both=(s,on)=>units.reduce((t,u)=>t+uRide(u,s,on),0)/NU+jobs.reduce((t,j,i)=>t+rideOf.raw(moved(i,s,on),j.S[j.S.length-1]).dx,0)/NJ;
  /* the cap below can undo part of the shift: shift and cap twice */
  const balance=()=>{for(let pass=0;pass<2;pass++){shift:{const mv=jobs.map(j=>rideOf(j.S[0],j.S[j.S.length-1]).dx),mvU=new Set();
   jobs.forEach((j,i)=>{if(Math.abs(mv[i])>.5)mvU.add(ky(j))});const on=jobs.map(j=>mvU.has(ky(j))),k=mv.filter(x=>Math.abs(x)>.5).length,m=both(0,null)/2;
   if(!k||Math.abs(m)<=1)break shift;
   /* the shift that brings the sum to 0: the sum falls as the shift grows (each ride is a clamp of it), so bisect */
   const sumAt=s=>both(s,on);
   let lo=-2*TRAVEL,hi=2*TRAVEL;for(let it=0;it<24;it++){const mid=(lo+hi)/2;if(sumAt(mid)>0)lo=mid;else hi=mid}const per=(lo+hi)/2;
   jobs.forEach((j,i)=>{if(!on[i])return;const a=j.S[0],f=inCol({left:a.left-per,top:a.top,width:a.width,height:a.height},col);
    j.S[0]=sample(0,f,a.r);if(j.S.length>2){const b=j.S[1];j.S[1]=sample(b.t,inCol({left:b.left-per*(1-b.t),top:b.top,width:b.width,height:b.height},col),b.r)}})}
  for(const j of jobs){const a=j.S[0],z=j.S[j.S.length-1],big=1e9,e=rideOf.raw(a,z),h=Math.hypot(e.dx,e.dy);
   if(h>lim){const k=1-lim/h;j.S[0]=sample(0,inCol({left:a.left-e.dx*k,top:a.top-e.dy*k,width:a.width,height:a.height},col),a.r)}}}};
  const worst=()=>Math.max(Math.abs(units.reduce((t,u)=>t+uRide(u,0,null),0)/NU),Math.abs(jobs.reduce((t,j,i)=>t+rideOf.raw(j.S[0],j.S[j.S.length-1]).dx,0)/NJ));
  /* the shift and its cap can themselves part a group: looked at again after each balance */
  const settle=()=>{balance();for(let k=0;k<3&&asTiles();k++){mkUnits();balance()}};settle();
  /* when the unions' mean and the tiles' mean cannot both stay inside 3.75 px, the pairs give up their union (their
     tiles still grow from the seam, joined until JOIN) and the shift runs again */
  if(worst()>3.75&&jobs.some(j=>typeof j.grp==="string"&&j.grp.includes("p"))){for(const j of jobs)if(typeof j.grp==="string"&&j.grp.includes("p"))delete j.grp;mkUnits();settle();st.pairsSplit=1}
  /* still too far: every group shows its tiles from the start (they stay joined until JOIN and still shift as one), so
     only one count is left to balance */
  if(worst()>3.75&&jobs.some(j=>j.grp!=null)){for(const j of jobs)if(j.grp!=null){j.kg=j.grp;delete j.grp}mkUnits();settle();st.groupsSplit=1}
  st.worst=+worst().toFixed(2);
  st.meanShift=+(both(0,null)/2).toFixed(2)}
 /* a joined group starts as one union shell (unionSamples); its tiles take over before JOIN (unionRun) */
 const UJ=new Map();st.unions=0;if(SM==="solo"&&!(window.__selftest&&/nounion/.test(window.__oaVariant||""))){const by=new Map();for(const j of jobs)if(j.grp!=null)(by.get(j.grp)||by.set(j.grp,[]).get(j.grp)).push(j);
  st.unionMiss=st.unionMiss||[];for(const g of by.values()){const lk=g[0].n.look;if(g.length<2)continue;if(g.some(j=>j.n.look.css!==lk.css||j.n.look.rad!==lk.rad)){st.unionMiss.push("look");continue}
   const S=unionSamples(g.map(j=>j.S),lk.rad);if(!S){st.unionMiss.push("samples");continue}const sh=shell(S,lk,"oa-shell oa-union","view-sh",()=>{for(const j of g)if(j.n.el._oaShell===sh){j.n.el._oaShell=null;unbare(j.n.el)}});
   if(!sh.isConnected)continue;sh._grp=g[0].n.gt;sh._pend=g.map(j=>({el:j.n.el,S:j.S}));for(const j of g){if(j.n.el._oaShell&&j.n.el._oaShell.isConnected)release(j.n.el._oaShell);j.n.el._oaShell=sh;j.n.el.classList.add("oa-shelled","oa-bare");UJ.set(j,sh)}
   st.unions++;unionRun(sh,g.map(j=>[j.n,j.S]),tileShell)}}
 for(const j of jobs){const a=j.S[0],z=j.S[j.S.length-1];st.widthMax=Math.max(st.widthMax,Math.abs(a.width-z.width));st.js.push([a.left,a.top,a.width,a.height,z.left,z.top,z.width,z.height].map(Math.round).concat(j.S.ext?1:0));tileRun(j.n,j.S,j.G,UJ.get(j))}
 /* the old content (design point 5): each old piece shown once more, cut to what its shape does */
 PROF.tiles=performance.now()-_t0;try{oldCover(olds,OB,og,OGO,c,D,TS,lineOf,st,OP)}catch(e){fail("old content",e);oldDone()}PROF.old=performance.now()-_t0;
 /* what has no box of its own: text is uncovered from its top line down, a block of many boxes opens as one */
 news.forEach(n=>{if(n.look)return;
  const r=n.br,eb={left:r.left,top:r.top,width:r.width,height:r.height};if(!eb.width||!eb.height)return;
  /* a block of many boxes opens as one out of a bar at its top; text is uncovered from its top line down */
  const blk=!!n.el.querySelector(CARD);if(blk)st.open++;else st.text++;
  const w=newWin(LW,n.el,eb,winSamples(TS,blk?t=>({l:eb.left+eb.width*.08*(1-t),r:eb.left+eb.width*(1-.08*(1-t)),T:eb.top,B:eb.top+Math.min(eb.height,10)+(eb.height-Math.min(eb.height,10))*t})
   :t=>({l:eb.left-8,r:eb.left+eb.width+8,T:eb.top,B:eb.top+eb.height*t}),null),"view",D,false);if(w)out.push(w.anim);
  /* new text over old content: a text piece (or a block) that comes in where an old piece's content still shows
     brings the page's own canvas with it, laid among the shapes over the old content and under every new shape, on its
     window's samples; so the new lines are never drawn over old ones */
  if(w)try{backRun(w.A,D)}catch(e){fail("text backing",e)}});
 st.shapes=st.groups+st.leaving;st.oldR=OB.map(o=>o.r);st.newR=NB.map(n=>n.r);st.og=og.map(g=>g.m.length);st.ng=ng.map(g=>g.m.length);LASTPLAN=st;PROF.all=performance.now()-_t0;PROF.n=news.length;return out}

/* the second row and its sliding pill */
let SUB={x:null,w:null,g:null};
function placeSubLens(animate,from){const st=document.getElementById("subtabs");if(!st)return;const on=st.querySelector("button.on"),g=OA.groupOf(OA.tab());
 let ln=st.querySelector(":scope>.oa-sublens");
 if(!on||!document.getElementById("subrow").classList.contains("on")){if(ln)ln.remove();st.classList.remove("oa-lensed");SUB={x:null,w:null,g:null};return}
 if(!ln){ln=document.createElement("i");ln.className="oa-sublens";ln.setAttribute("aria-hidden","true");st.prepend(ln)}
 const x=on.offsetLeft,y=on.offsetTop,w=on.offsetWidth,h=on.offsetHeight;if(!w)return;
 ln.style.transform=`translate(${x}px,${y}px)`;ln.style.width=w+"px";ln.style.height=h+"px";st.classList.add("oa-lensed");
 if(from){M.cancel("sublens");pillRun("sublens",ln,from.x,from.w,x,w,y,T.warp)}
 else if(animate&&SUB.g===g&&SUB.x!=null&&(SUB.x!==x||SUB.w!==w)){M.cancel("sublens");pillRun("sublens",ln,SUB.x,SUB.w,x,w,y,T.warp)}
 SUB={x,w,g}}
const _tabStrip=tabStrip;
tabStrip=function(){const r=_tabStrip.apply(this,arguments);if(!inRender)try{placeSubLens(false)}catch(e){fail("sub lens",e)}return r};
/* the main tab lens (bible_page.html placeLens): it jumps (no CSS transition) and this slides and stretches it */
if(typeof placeLens==="function"){const _placeLens=placeLens;
 placeLens=function(){let x0=null,w0=null;try{x0=lensX;w0=lensW}catch(e){}const r=_placeLens.apply(this,arguments);
  try{if(x0!=null&&lensX!=null&&(x0!==lensX||w0!==lensW)&&lensW){M.cancel("lens");pillRun("lens",LENS,x0,w0,lensX,lensW,0,T.warp)}}catch(e){fail("tab lens",e)}
  return r}}

/* rows and cards that stay when a list is re-sorted or filtered slide to their new places, at most TRAVEL px: one that
   moved farther comes only the last TRAVEL px of the way */
const ROWS="tbody>tr,.lrow,.clrow,.hrow,ul.tl>li,.card[data-id],.kcard,[data-ch]:not(button)";
const rowKey=el=>{const ds=el.dataset||{};for(const k of["id","ch","k","n","bid","book"])if(ds[k]!=null)return k+":"+ds[k];
 const c=el.cells&&el.cells[0];return c?"c:"+(c.textContent||"").trim().slice(0,60):null};
function rowSnap(c){const els=onScreen(main.querySelectorAll(ROWS),c,80);if(!els)return null;const m=new Map();
 for(const el of els){const k=rowKey(el);if(k!=null&&!m.has(k))m.set(k,el.getBoundingClientRect())}return m}
function rowFlip(before,c){const els=onScreen(main.querySelectorAll(ROWS),c,80);if(!els)return 0;let n=0;
 for(const el of els){const o=before.get(rowKey(el));if(!o)continue;const r=el.getBoundingClientRect(),dx=o.left-r.left,dy=o.top-r.top;
  if(Math.abs(dx)<.5&&Math.abs(dy)<.5)continue;const k=Math.min(1,TRAVEL/Math.hypot(dx,dy)),mx=dx*k,my=dy*k;if(M.run("rows",el,[{translate:`${mx.toFixed(1)}px ${my.toFixed(1)}px`},{translate:"0 0"}],{duration:T.warp,still:true}))n++}
 return n}

const gearSvg=()=>{const g=document.getElementById("oagear");return g&&g.querySelector("svg")};
/* ---------- title row: the book picker slides (and reshapes) to its new place when that is a short way, else it
   squeezes through a flat bar where it lands; the "as of" text and chapter pill squeeze shut in place on global screens
   (and open back in). Leaving, the real element is hidden at
   once (display:none, as the app expects) and an inert copy of it squeezes away; coming back, the real one opens ---------- */
/* ---------- the second tab row is one piece on every group that has one: row to row it stretches or compresses
   (a bar behind the labels with its real width, so its ends stay round and it stays centred); the labels are
   uncovered as it grows; the selected pill glides from its old place. No row before: it opens. None after: it shuts */
let SUBFROM=null;
const subBar=()=>document.getElementById("oa-subbar");
function subSnap(){const row=document.getElementById("subrow"),st=document.getElementById("subtabs");if(!row||!st||!row.classList.contains("on"))return null;
 const b=subBar(),run=b&&M.running("subbar")>0,r=(run?b:st).getBoundingClientRect(),ln=st.querySelector(":scope>.oa-sublens");
 return{r:R(r),lens:ln&&ln.offsetWidth?R(ln.getBoundingClientRect()):null,bg:getComputedStyle(run?b:st).backgroundColor,sh:getComputedStyle(run?b:st).boxShadow}}
function subEnd(){const b=subBar();if(b)b.remove();const st=document.getElementById("subtabs");if(st)st.classList.remove("oa-barmorph","oa-labhide")}
/* the second row's labels uncovered by the bar's edges as it grows, by transforms only (a clip-path runs on the main
   thread and holds the screen change's first frames back). A copy of the labels rides in a pill
   window (pillRun with a node) cut to the bar's moving outline; the real labels stay clickable underneath at opacity 0
   while the real lens keeps sliding. A row scrolled sideways keeps the clip-path (its copy would show the wrong part) */
function labelsOpen(st,n,rr,l,r,rad){
 if(!st.scrollLeft&&!st.classList.contains("ovf")&&st.offsetParent===st.parentElement){const cl=st.cloneNode(true);cl.removeAttribute("id");
  for(const e of[...cl.querySelectorAll(".oa-sublens,.oa-pill,.oa-pillbox")])e.remove();for(const e of cl.querySelectorAll("[id]"))e.removeAttribute("id");
  for(const b of cl.querySelectorAll("button.on")){b.style.background="none";b.style.boxShadow="none"}
  cl.classList.remove("oa-barmorph","oa-labhide","oa-lensed");cl.setAttribute("aria-hidden","true");cl.inert=true;
  cl.style.cssText=`position:static;display:${getComputedStyle(st).display};margin:0;box-sizing:border-box;width:${px(n.width)};max-width:none;height:${px(n.height)};background:transparent;box-shadow:none;overflow:hidden`;
  const x1=n.left-rr.left,a=pillRun("subbar",st,x1+l,n.width-l-r,x1,n.width,0,T.warp,{node:cl,at:x1,keep:true,onEnd:()=>st.classList.remove("oa-labhide")});
  if(a){st.classList.add("oa-labhide");return}}
 M.run("subbar",st,[{clipPath:inset(0,r,0,l,rad)},{clipPath:inset(0,0,0,0,rad)}],{duration:T.warp,still:true})}
function subMove(old){M.cancel("subbar");subEnd();
 const row=document.getElementById("subrow"),st=document.getElementById("subtabs"),has=!!(row&&st&&row.classList.contains("on")),kind=subPlan(!!old,has);
 if(kind==="none")return kind;
 /* every case is a bar of the row's own look (fill, rim, shadow) at its real width, so the rim keeps its thickness
    and the ends stay round on every frame; the labels are uncovered by the same edges */
 if(kind==="close"){const o=old.r,h=o.height,b=document.createElement("div");b.className="oa-ddshape";b.setAttribute("aria-hidden","true");
  b.style.cssText=`left:0;top:${px(o.top)};height:${px(h)};border-radius:${px(h/2)};background:${old.bg};box-shadow:${old.sh||"none"}`;document.body.appendChild(b);
  /* it closes into a dot at its centre by transforms only (pillRun), the dot going in the last quarter */
  const cx=o.left+o.width/2,a=pillRun("subbar",b,o.left,o.width,cx-h/2,h,0,T.warp,{exit:true,top:o.top,onEnd:()=>b.remove()});
  if(!a){b.remove();return kind}M.run("subbar",b._oaPill||a.effect.target,[{opacity:1,offset:0},{opacity:1,offset:.75},{opacity:0}],{duration:T.warp,exit:true});return kind}
 const n=R(st.getBoundingClientRect()),h=n.height,rad=h/2,cs=getComputedStyle(st),rr=row.getBoundingClientRect();
 const o=kind==="open"?{left:n.left+n.width/2-h/2,width:h}:old.r;
 const b=document.createElement("i");b.id="oa-subbar";b.setAttribute("aria-hidden","true");
 b.style.cssText=`top:${px(n.top-rr.top)};height:${px(h)};border-radius:${px(rad)};background:${cs.backgroundColor};box-shadow:${cs.boxShadow}`;row.prepend(b);st.classList.add("oa-barmorph");
 /* the bar's new width by transforms only (pillRun); opening, it grows out of a dot at the row's centre */
 const a=pillRun("subbar",b,o.left-rr.left,o.width,n.left-rr.left,n.width,0,T.warp,{onEnd:subEnd});if(!a){subEnd();return kind}
 /* the labels: uncovered as the bar grows (the same edges, the same timing); a shrinking bar ends inside them anyway */
 const l=Math.max(0,o.left-n.left),r=Math.max(0,(n.left+n.width)-(o.left+o.width));
 if(l>.5||r>.5)labelsOpen(st,n,rr,l,r,rad);
 if(old&&old.lens){const w=old.lens.width;SUBFROM={x:Math.max(0,Math.min(old.lens.left-n.left,n.width-w))+st.scrollLeft,w}}
 return kind}

const ctrlsEl=()=>document.querySelector(".titlerow .ctrls");
const pickerEl=()=>{const c=ctrlsEl();return c&&c.querySelector(":scope>.pill:not(.atctl)")};
function ctlSnap(){const c=ctrlsEl(),p=pickerEl();if(!c||!p)return null;const pr=p.getBoundingClientRect();
 return{g:document.body.classList.contains("global"),ctr:R(c.getBoundingClientRect()),pick:pr.width?R(pr):null,
  atc:[...c.querySelectorAll(":scope>.atctl:not(.oa-leaving)")].map(el=>{const gh=el._oaGhost&&el._oaGhost.isConnected?el._oaGhost:null,src=gh||el,cs=getComputedStyle(src),
    A=src._oaPill&&src._oaPill.isConnected?src._oaPill:null,shown=!gh&&cs.display!=="none";
   /* while its pill window runs: the outline drawn now (A's left end, B's right end), so a re-render carries on from it */
   let cur=null;if(A&&A.firstElementChild){const a=A.getBoundingClientRect(),b=A.firstElementChild.getBoundingClientRect(),l=a.left,w=Math.min(a.right,b.right)-l;if(w>.5)cur={pill:{left:l,width:w}}}
   return{el,l:src.offsetLeft,t:src.offsetTop,w:src.offsetWidth,h:src.offsetHeight,shown,cur}})}}
/* the outline a running clip shows now, as a rectangle on screen (r: the element's box); null when there is none */
function insetRect(r,cp){const m=/inset\(\s*([-\d.]+)px(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?(?:\s+([-\d.]+)px)?/.exec(cp||"");if(!m)return null;
 const t=+m[1],ri=m[2]!=null?+m[2]:t,b=m[3]!=null?+m[3]:t,l=m[4]!=null?+m[4]:ri,w=r.width-l-ri,h=r.height-t-b;return w>.5&&h>.5?{left:r.left+l,top:r.top+t,width:w,height:h}:null}
function leaveDone(gh){if(gh._oaOf&&gh._oaOf._oaGhost===gh)gh._oaOf._oaGhost=null;gh.remove()}
function ghostOf(el){const gh=el.cloneNode(true);gh.classList.add("oa-leaving");gh.removeAttribute("id");gh.querySelectorAll("[id]").forEach(x=>x.removeAttribute("id"));gh.setAttribute("aria-hidden","true");gh.inert=true;
 gh._oaOf=el;el._oaGhost=gh;el.after(gh);return gh}
function ctlMove(pre){if(!pre)return;M.cancel("ctrl");const c=ctrlsEl(),p=pickerEl();if(!c||!p)return;const ctr=c.getBoundingClientRect(),g=document.body.classList.contains("global");
 const pr=p.getBoundingClientRect();
 if(pre.pick&&pr.width&&(Math.abs(pre.pick.left-pr.left)>.5||Math.abs(pre.pick.top-pr.top)>.5||Math.abs(pre.pick.width-pr.width)>.5)){
  /* it never travels (a slide or a clip from its old place drew it over the "as of" pill, and it jumped sideways): a
     new width stretches or compresses in place from its old width at its own left edge, its rim on the outline; a
     plain move needs nothing (it sits where the title row puts it) */
  const n=vbox(pr),rad=radOf(p);
  if(pre.pick.width<pr.width-.5)ctlPill(c,p,pr,pr.left,pre.pick.width,pr.left,pr.width,{})}
 for(const a of pre.atc){const el=a.el,rad=radOf(el)||a.h/2;
  if(g&&(a.shown||a.cur)){/* leaving: it stays where it was (out of the flow) and squeezes shut into its own right edge */
   if(el._oaGhost)leaveDone(el._oaGhost);const gh=ghostOf(el);gh.style.left=px(pre.ctr.left+a.l-ctr.left);gh.style.top=px(pre.ctr.top+a.t-ctr.top);
   /* a re-render while it moves carries on from the outline it shows now, still through clipRun (a bare clip would cut its rim) */
   const gr=gh.getBoundingClientRect(),st=a.cur&&a.cur.pill;
   /* never drawn over another control (the picker may now stand where it was): then it just goes */
   if(covers(gr)){leaveDone(gh);continue}
   const x=ctlPill(c,gh,gr,st?st.left:gr.left,st?st.width:gr.width,gr.right-2,2,{exit:true,ghost:true,onEnd:()=>leaveDone(gh)});
   if(!x)leaveDone(gh)}
  else if(!g&&(pre.g||a.cur)){if(el._oaGhost)leaveDone(el._oaGhost);const r=el.getBoundingClientRect();if(!r.width)continue;
   /* opens in place from its right edge (clip only: its box never moves, so its neighbours never overlap it) */
   const now=a.cur&&a.cur.pill;
   ctlPill(c,el,r,now?now.left:r.right-3,now?now.width:3,r.left,r.width,{})}}}
/* a title-row pill (the picker, "as of", the chapter pill) changes width by transforms only: a copy of it shows through
   a pill window in the row (pillRun) that runs from x0,w0 to x1,w1 (screen px); the real one is see-through meanwhile
   (still clickable). ghost: el is the leaving copy itself, shown through the window and removed with it */
/* a copy loses its ids, and with them id rules (#atv: weight 600, min-width 1.5em; the copy's range input sat 6.9 px
   left at the hand-over): those elements keep the look their id gave them inline */
function pillIds(src,cp){const a=[...src.querySelectorAll("*")],b=[...cp.querySelectorAll("*")];
 b.forEach((e,i)=>{const s=a[i];if(!s)return;if(e.id){const cs=getComputedStyle(s);for(const k of["font-weight","min-width","color","font-variant-numeric","width","display"])e.style.setProperty(k,k==="width"?s.getBoundingClientRect().width+"px":cs.getPropertyValue(k))}
  e.removeAttribute("id");e.removeAttribute("name")})}
function ctlPill(c,el,r,x0,w0,x1,w1,o){const cr=c.getBoundingClientRect(),cl=cr.left+c.clientLeft,ct=cr.top+c.clientTop;
 let node;if(o.ghost){node=el;el.style.position="static";el.style.left=el.style.top="";el.style.margin="0"}
 else{node=el.cloneNode(true);node.removeAttribute("id");pillIds(el,node);node.inert=true;node.style.margin="0"}
 node.style.width=px(r.width);node.style.height=px(r.height);node.style.boxSizing="border-box";
 /* out of the line box of its holder (an inline-flex pill would sit on a baseline there, a few px off the real one);
    absolute keeps its own layout inside */
 node.style.position="absolute";node.style.left=node.style.top="0px";
 /* text set after the copy was taken (the chapter number of "as of") is copied in as it lands, so the copy's content
    sits where the real one's does at the hand-over */
 let mo=null;if(!o.ghost){mo=new MutationObserver(()=>{const f=el.cloneNode(true);
   pillIds(el,f);node.replaceChildren(...f.childNodes)});mo.observe(el,{childList:true,subtree:true,characterData:true})}
 const done=o.onEnd;
 const x=pillRun("ctrl",el,x0-cl,w0,x1-cl,w1,0,T.warp,{node,at:r.left-cl,top:r.top-ct,h:r.height,parent:c,hide:"op",keep:!!o.ghost,exit:o.exit,onEnd:how=>{if(mo)mo.disconnect();if(done)done(how)}});
 if(!x&&mo)mo.disconnect();return x}
/* does rectangle r lie over a control of the title row that is shown (the page title, refresh, the picker ...)? */
function covers(r){const row=document.querySelector(".titlerow");if(!row)return false;
 for(const e of row.querySelectorAll("#pageTitle,#refresh,.ctrls>*")){if(e.classList.contains("oa-leaving")||e.classList.contains("atctl"))continue;const q=e.getBoundingClientRect();
  if(q.width&&q.height&&Math.min(r.right,q.right)-Math.max(r.left,q.left)>1&&Math.min(r.bottom,q.bottom)-Math.max(r.top,q.top)>1)return true}return false}

/* ---------- ending a change, and the watchdog ----------
   settleAll: a new screen change first ends the running one completely: every run of the screen, the title row, the
   title and the second row is cancelled (each element is back at rest at once), every shell, rim and leaving copy
   is gone, and only then is the old screen measured. So there is one generation of shells at a time and no plan is
   made from boxes that are still moving.
   sweep: anything with no running animation left (a shell, rim layer, leaving copy, a piece still marked as drawn by
   its shell, a rim, closing or veiled class, a stand-in) is removed or cleared and logged. The watchdog runs it every
   250 ms while anything of the kind is on the page; every run also has its own timer (M.run) besides its finish event. */
const CHANGE=["view","view-sh","view-sq","view-old","rows","ctrl","chrome","subbar","sublens"];
const SWEPT={n:0,log:[]};
const live=e=>e.getAnimations().some(a=>a.pending||a.playState==="running"||a.playState==="paused");
const liveIn=e=>e.getAnimations({subtree:true}).some(a=>a.pending||a.playState==="running"||a.playState==="paused");
function sweep(why){let n=0;const note=(k,e)=>{n++;SWEPT.n++;if(SWEPT.log.length<40)SWEPT.log.push(why+": "+k);try{console.warn("motion "+why+": removed a leftover "+k,e||"")}catch(_){}};
 for(const sh of document.querySelectorAll("#oa-under>div,#oa-shapes>div:not(.oa-win),#oa-flat>div,.oa-rims>div"))if(sh.isConnected&&![...sh.children].some(live)){const b=sh._oaBody;release(sh);if(b&&b.classList.contains("oa-rim")&&!live(b))b.classList.remove("oa-rim");note("shell")}
 for(const l of document.querySelectorAll(".oa-rims"))if(!l.children.length){l.remove();note("rim layer")}
 for(const a of document.querySelectorAll("#oa-win>div,#oa-shapes>.oa-win"))if(!liveIn(a)){a.remove();note("window")}
 for(const h of document.querySelectorAll(".oa-pwin"))if(!h._oaW||!h._oaW.anims.some(a=>a.playState==="running"||a.pending)){if(h._oaW)h._oaW.end("cancelled");else h.remove();note("panel window")}
 for(const el of document.querySelectorAll(".oa-winhide"))if(!el._oaWin||!el._oaWin.A.isConnected){unhide(el);el._oaWin=null;note("hidden piece")}
 {const ol=document.getElementById("oa-old");if(ol&&ol.children.length&&!liveIn(ol)&&![...document.querySelectorAll("#oa-shapes>.oa-win")].some(liveIn)&&!(ol._hold&&performance.now()-ol._hold<HOLD+200)){oldDone();holdEnd();note("old content")}}
 if(main.classList.contains("oa-hold")&&!(document.getElementById("oa-old")||{})._hold){main.classList.remove("oa-hold");note("hold class")}
 for(const g of document.querySelectorAll(".oa-leaving"))if(!liveIn(g)){if(g._oaOf)leaveDone(g);else g.remove();note("leaving copy")}
 for(const el of document.querySelectorAll(".oa-rim"))if(!live(el)){el.classList.remove("oa-rim");note("rim class")}
 for(const el of document.querySelectorAll(".oa-bare,.oa-shelled"))if(!el._oaShell||!el._oaShell.isConnected){unbare(el);el._oaShell=null;el._oaParts=null;note("shelled piece")}
 for(const el of document.querySelectorAll(".oa-closing"))if(!liveIn(el)){el.classList.remove("oa-closing");el.style.opacity="";note("closing class")}
 for(const v of document.querySelectorAll(".oa-veil,.oa-ddshape"))if(!live(v)){v.remove();note("stand-in")}
 for(const h of document.querySelectorAll(".oa-veiled"))if(!h._oaV||!h._oaV.isConnected){h.classList.remove("oa-veiled");h._oaV=null;note("veiled class")}
 if(main.classList.contains("oa-xclip")&&!M.running("view")&&!M.running("view-sh")&&!liveIn(main)){main.classList.remove("oa-xclip");XC=0}
 {const st=document.getElementById("subtabs");if((subBar()||st&&st.classList.contains("oa-barmorph"))&&!M.running("subbar")){subEnd();note("second-row bar")}}
 return n}
const WATCH="#oa-win>div,.oa-winhide,#oa-old>div,#main.oa-hold,#oa-under>div,#oa-shapes>div,#oa-flat>div,.oa-rims,.oa-leaving,.oa-rim,.oa-bare,.oa-shelled,.oa-closing,.oa-veil,.oa-veiled,.oa-ddshape,#oa-subbar,#main.oa-xclip";
let WD=0;function armWatch(){if(!WD)WD=setTimeout(watchdog,250)}
/* while runs go, the sweep waits (each run has its own end and a timer that forces it): the sweep reads every piece's
   animations, which recalculates the style of every animated element (3-7 ms in the middle of a change). It still runs at least once a second while things keep moving */
let SWEPT_AT=0;
function watchdog(){WD=0;try{const now=performance.now();if(M.running()===0||now-SWEPT_AT>1000){SWEPT_AT=now;sweep("watchdog")}if(M.running()>0||document.querySelector(WATCH))armWatch()}catch(e){fail("watchdog",e)}}
{const run0=M.run;M.run=function(){const _t=performance.now();if(M.running()===0)SWEPT_AT=_t;const a=run0.apply(this,arguments);PROF.run=(PROF.run||0)+performance.now()-_t;PROF.runs=(PROF.runs||0)+1;if(a)armWatch();return a}}
/* screenOnly: the same tab's content arriving after "Loading" (or a re-render mid-change) ends only the screen's runs;
   the title row, title and second row keep going (cancelling them made the refresh button jump to its place) */
function settleAll(screenOnly){let n=0;for(const c of screenOnly?CHANGE.slice(0,5):CHANGE)n+=M.cancel(c);n+=sweep("settle");return n}

const _render=render;
const COST={n:0,ms:0,max:0},cost=t=>{const d=performance.now()-t;COST.n++;COST.ms+=d;if(d>COST.max)COST.max=d};
/* the running screen change (a same-tab re-render during it carries on from the current shapes) and a change that met
   a "Loading" placeholder (it plays when the real content arrives) */
let RUN=null,PEND=null,WARM=0,LASTCOST=null;
render=function(){let pre=null,t0=performance.now();
 try{const t=OA.tab(),c=OA.cur();const tabChanged=LAST.tab!==null&&t!==LAST.tab,bookChanged=LAST.cur!==null&&c!==LAST.cur;
  const moving=(M.running("view")>0||M.running("view-sh")>0)&&RUN&&RUN.tab===t&&!tabChanged&&!bookChanged;
  /* the title's width as drawn now (mid-change too): its next change starts from there, so nothing after it jumps */
  const tw0=(()=>{const pt=document.getElementById("pageTitle");return pt&&pt.offsetParent?titleDrawnW(pt)||pt.getBoundingClientRect().width:0})();
  /* a new change (or a re-render while one runs) first ends the running one; everything is measured at rest */
  /* the shapes as drawn now: a change that cuts in starts from them instead of snapping to rest (one generation) */
  DRAWN=full()?drawnNow():null;
  if(tabChanged||bookChanged){holdEnd();oldDone();settleAll()}else if(LAST.loading||moving)settleAll(true);
  pre={t,c,arrive:tabChanged||bookChanged||LAST.loading,moved:tabChanged||bookChanged,group:OA.groupOf(t),from:LAST.tab,root:main.firstElementChild,clip:clipRect(),moving,ctl:null,title:null};
  {const pt=document.getElementById("pageTitle");if(pt&&pt.offsetParent){const r=pt.getBoundingClientRect(),cs=getComputedStyle(pt),tx=parseFloat((cs.translate||"").split(" ")[0])||0;
   if(r.width)pre.title={x:tx,r:R(r),w:tw0||r.width,text:pt.textContent,font:cs.font,ls:cs.letterSpacing,color:cs.color}}}
  if(full()){try{pre.ctl=ctlSnap()}catch(e){fail("title row (before)",e)}try{pre.sub=subSnap()}catch(e){fail("second row (before)",e)}}
  /* the sideways clip first: it clamps a sideways scroll to 0, and the old boxes must be measured after
     that, like the new ones */
  if(full()&&!SKIP.has(t)&&(moving||pre.moved&&!SKIP.has(LAST.tab))){xclip();pre.clip=clipRect()}
  if(full()&&!SKIP.has(t)){
   if(moving)pre.olds=snap(pre.clip);
   else if(pre.moved)pre.olds=SKIP.has(LAST.tab)?[]:snap(pre.clip);
   else if(!pre.arrive&&userRecent(900))pre.rows=rowSnap(pre.clip)}
  DRAWN=null;
  if(pre.moved){M.cancel("view");M.cancel("view-sh");M.cancel("view-sq");M.cancel("view-old");M.cancel("rows");RUN=null;PEND=null}
  /* only a real change ends the title's glide; content replacing "Loading" never does */
  if(pre.moved)M.cancel("chrome")}catch(e){fail("render (before)",e);pre=null}
 const tb=performance.now()-t0;cost(t0);const r0=performance.now();inRender++;let out;try{out=_render.apply(this,arguments)}finally{inRender--}
 if(pre)pre.ms=performance.now()-r0;const tr=performance.now()-r0;
 t0=performance.now();try{if(pre)afterRender(pre)}catch(e){fail("render (after)",e)}LASTCOST={before:+tb.toFixed(1),render:+tr.toFixed(1),after:+(performance.now()-t0).toFixed(1),prof:Object.fromEntries(Object.entries(PROF).map(([k,v])=>[k,+(+v).toFixed(1)])),ap:Object.fromEntries(Object.entries(AP).map(([k,v])=>[k,+(+v).toFixed(1)]))};cost(t0);
 /* self-test only: how many elements the change added, by layer (the style pass of the click scales with it) */
 if(window.__selftest)try{const nd={all:document.getElementsByTagName("*").length,main:main.getElementsByTagName("*").length};for(const id of["oa-win","oa-old","oa-under","oa-shapes","oa-flat"]){const l=document.getElementById(id);nd[id]=l?l.getElementsByTagName("*").length:0}nd.canvas=document.getElementsByTagName("canvas").length;LASTCOST.nodes=nd}catch(e){}
 try{REMO.takeRecords()}catch(e){}return out};
/* content that arrives or grows while a screen change runs without a render (a module filling in a list, an image, a
   line added by itself): the change ends on the old layout and every piece below it would jump at the hand-over. It is
   re-aimed instead, like a same-tab re-render: from the shapes as drawn now to the new layout. Mutations made by render itself are dropped (takeRecords above) */
let REAIMQ=0;
function reaim(){REAIMQ=0;try{if(inRender||!RUN||!full()||isLoading()||RUN.tab!==OA.tab()||SKIP.has(OA.tab()))return;
  if(!(M.running("view")>0||M.running("view-sh")>0)||(RUN.reaims||0)>=3)return;RUN.reaims=(RUN.reaims||0)+1;
  DRAWN=drawnNow();settleAll(true);xclip();const olds=snap(clipRect());DRAWN=null;settleAll(true);RUN.t0=performance.now();changeScreen(olds,clipRect(),{dir:RUN.dir})}
 catch(e){DRAWN=null;fail("re-aim",e)}}
const REMO=new MutationObserver(recs=>{if(inRender||REAIMQ||!RUN||!recs.some(contentRec))return;
 if(!(M.running("view")>0||M.running("view-sh")>0))return;REAIMQ=1;requestAnimationFrame(reaim)});
REMO.observe(main,{childList:true,subtree:true,characterData:true});
function afterRender(pre){const t=OA.tab(),g=OA.groupOf(t),root=main.firstElementChild,same=root===pre.root,now=performance.now();
 const gfull=t==="Graph"&&document.body.classList.contains("gfull");
 if(t==="Settings")try{injectSetting()}catch(e){fail("settings",e)}
 const _ap=performance.now();AP={};if(pre.ctl)try{ctlMove(pre.ctl)}catch(e){fail("title row",e)}AP.ctl=performance.now()-_ap;
 const titleOn=pre.arrive&&pre.from!==t&&pre.from!=null;let TP=null;if(titleOn)try{TP=titlePrep(pre.title)}catch(e){fail("title (read)",e)}AP.tprep=performance.now()-_ap;
 /* the second row and its lens before the screen: they read their layout, and read after the screen's
    shells and windows were written that would be a style pass over all of them;
    here it shares the one the title's reads just took. Their runs still start in the same frame as the screen's */
 if(titleOn&&g!==LAST.group&&LAST.group!=null)try{subMove(pre.sub)}catch(e){fail("second row",e)}AP.sub=performance.now()-_ap;
 placeSubLens(pre.from!=null&&pre.from!==t,SUBFROM);SUBFROM=null;AP.lens=performance.now()-_ap;
 if(pre.moving){/* same tab while a change runs: untouched DOM keeps going; new DOM warps on from the current shapes */
  if(!same&&root&&!isLoading()&&RUN&&pre.olds){settleAll(true);RUN.t0=now;changeScreen(pre.olds,clipRect(),{dir:RUN.dir})}}
 else if(!same&&root&&!gfull){
  const dir=pre.moved&&pre.from!==t?direction(pre.from,t,order()):0;
  let olds=pre.olds;
  if(!olds&&PEND&&PEND.tab===t&&now-PEND.at<4000){olds=PEND.olds;pre.ms=Math.max(pre.ms,0)}
  if(isLoading()){if(olds){PEND={tab:t,olds,dir,at:now};if(M.mode()==="full")try{holdOld(olds,clipRect())}catch(e){fail("hold",e)}}}
  else if(olds){PEND=null;if(SKIP.has(t)){}else if(M.mode()==="reduced")M.run("view",main,[{opacity:0},{opacity:1}],{duration:T.fade});
   else{RUN={tab:t,olds,dir,t0:now};changeScreen(olds,clipRect(),{dir})}}
  else if(pre.arrive&&!SKIP.has(t)){if(M.mode()==="reduced")M.run("view",main,[{opacity:0},{opacity:1}],{duration:T.fade});
   else if(!WARM){/* the first real screen: its pieces open out of flat bars (this also warms every path a change uses) */
    WARM=1;RUN={tab:t,olds:[],dir:0,t0:now};warmSqueeze();changeScreen([],clipRect(),{})}
   else if(pre.from!==t||pre.c!==LAST.cur)openWhole(main)}
  else if(pre.rows&&pre.rows.size)rowFlip(pre.rows,clipRect())}
 AP.view=performance.now()-_ap;if(titleOn){
  try{titleGo(TP)}catch(e){fail("title",e)}AP.title=performance.now()-_ap;
  const gs=gearSvg();if(gs&&(t==="Settings")!==(pre.from==="Settings"))
   M.run("chrome",gs,[{rotate:t==="Settings"?"-90deg":"90deg"},{rotate:"0deg"}],{duration:T.warp,still:true})}
 try{ITEMS.takeRecords()}catch(e){}
 try{ITEMS.takeRecords()}catch(e){}LAST={tab:t,cur:OA.cur(),loading:isLoading(),group:g};warmLater()}
/* paint the resting looks of what is on screen now while the app is idle, so the next change finds them ready */
let WL=0;function warmLater(){if(WL)return;WL=1;const go=()=>{WL=0;try{if(M.running("view-sh")>0)return warmLater();const c=clipRect();CANVAS=canvasColor();
 const need=new Map();for(const el of pieces(c)){const lk0=look(el);if(!lk0)continue;for(const lk of surfMode()==="solo"?[soloLook(lk0)]:hasRim(lk0)?[frontLook(lk0,true),underLook(lk0)]:[flatLook(lk0)]){const R=Math.max(2,lk.rad||0),E=lk.E||0,m=master(lk,R,E),n=need.get(m.key);need.set(m.key,{lk,R,E,n:(n?n.n:0)+1})}}
 for(const[k,v]of need){const p=poolOf(k);for(let i=p.length;i<Math.min(8,v.n+1);i++)p.push(buildShell(v.lk,v.R,v.E))}}catch(e){fail("warm",e)}};
 (window.requestIdleCallback||setTimeout)(go,{timeout:1500})}
/* the page title is plain text: it never slides and never stretches. The title's own width goes from the old title's
   width to the new one's (one width animation, the engine's curve), so the refresh button and anything else after it in
   the row is carried along by the layout in every frame, glued to the title's right edge, and ends exactly at its place
   (this glide is allowed past TRAVEL, like the selection pills). Meanwhile the old title squeezes shut towards the line across its
   middle and the new one opens out of the same line, both cut to that moving width, in the title row itself: no copy
   is laid over the page. The old one is gone by 52 %, the
   new one starts at 40 %: they only meet as two thin slices. A new change while one runs starts from the width the
   title has at that moment (pre.title.w is measured before settleAll) */
/* the reads apart from the writes. titlePrep runs before the screen change writes its
   shells and windows (the page is laid out once for both); run after them, its first layout read would restyle and re-lay
   the whole page with every new shell in it */
function titlePrep(old){const pt=document.getElementById("pageTitle"),row=pt&&pt.parentElement;if(!pt||!pt.offsetParent||!old||!old.text||!row)return null;
 if(old.text===pt.textContent&&Math.abs((old.w||0)-pt.getBoundingClientRect().width)<.5)return null;
 const n=pt.getBoundingClientRect();if(!n.width)return null;const w0=old.w||old.r.width,w1=n.width;
 const rr=row.getBoundingClientRect(),items=[...row.children].filter(e=>e!==pt&&!e.classList.contains("oa-win")&&e.offsetParent&&movable(e));
 const now=items.map(e=>e.getBoundingClientRect().left);let was=now;
 if(Math.abs(w1-w0)>.5){pt.style.width=px(w0);pt.style.flex="none";was=items.map(e=>e.getBoundingClientRect().left);pt.style.width="";pt.style.flex=""}
 const cs=getComputedStyle(pt);return{pt,row,old,n,w0,w1,rr,items,now,was,text:pt.textContent,font:cs.font,ls:cs.letterSpacing,color:cs.color,pad:cs.padding}}
function titleGo(P){if(!P)return;const{pt,row,old,n,w0,w1,rr,items,now,was}=P;if(!pt.isConnected||pt.textContent!==P.text)return;
 const h=n.height,pv=Math.ceil(h*.35),mid=Math.max(0,h/2-1),D=T.warp;
 /* compositor only: the title keeps its new width from the first frame and
    the items after it in the row glide (translate) from where the old width put them; both titles are shown through
    windows in the row (nested boxes that only translate), cut to the same moving width, so no frame re-lays the row */
 const L={_o:{left:rr.left,top:rr.top},_scroll:null,appendChild:e=>{e.style.left="0px";e.style.top="0px";e.style.zIndex="1";e.style.pointerEvents="none";row.appendChild(e)}};
 const ts=[0,.1,.2,.3,.4,.42,.5,.52,.6,.7,.8,.9,1],wAt=t=>w0+(w1-w0)*t,oT=n.top-pv,oB=n.bottom+pv,lT=n.top+mid,lB=n.bottom-mid,lerp=(a,b,k)=>a+(b-a)*Math.max(0,Math.min(1,k));
 const oldWs=winSamples(ts,t=>{const k=t<=.5?t/.5:1,T0=lerp(oT,lT,k),B0=t<=.5?lerp(oB,lB,k):lerp(lB,lT,(t-.5)/.02);return{l:n.left-6,r:n.left+wAt(t),T:T0,B:Math.max(T0,B0)}});
 const newWs=winSamples(ts,t=>{const B0=t<.4?lT:t<.42?lerp(lT,lB,(t-.4)/.02):lerp(lB,oB,(t-.42)/.58),T0=t<.42?lT:lerp(lT,oT,(t-.42)/.58);return{l:n.left-6,r:n.left+wAt(t),T:T0,B:Math.max(T0,B0)}});
 const text=(s,font,ls,color,pad)=>{const g=document.createElement("div");g.className="oa-tclone";g.textContent=s;g.style.cssText=`white-space:nowrap;box-sizing:border-box;height:${px(h)};padding:${pad||0};margin:0;font:${font};letter-spacing:${ls};color:${color}`;return g};
 const go=text(old.text,old.font,old.ls,old.color,P.pad),gn=text(P.text,P.font,P.ls,P.color,P.pad);
 const base={left:n.left,top:n.top};
 const wo=winRun(L,go,base,oldWs,"chrome",D,null);if(wo)wo.A.classList.add("oa-tghost");
 pt.classList.add("oa-winhide");
 const wn=winRun(L,gn,base,newWs,"chrome",D,()=>{if(pt._oaWin===wn)pt._oaWin=null;if(!pt._oaWin)pt.classList.remove("oa-winhide")});
 if(!wn){pt.classList.remove("oa-winhide");return}wn.A.classList.add("oa-tghost");pt._oaWin=wn;pt._oaTw={w0,w1};
 items.forEach((e,i)=>{const d=was[i]-now[i];if(Math.abs(d)>.5)M.run("chrome",e,[{translate:`${px(d)} 0px`},{translate:"0px 0px"}],{duration:D,still:true})})}
/* the width the title is drawn at now (a change that cuts in starts from it): its window's, while one runs */
function titleDrawnW(pt){const w=pt&&pt._oaWin,q=pt&&pt._oaTw;if(!w||!q||!w.A.isConnected)return 0;const a=w.anim,p=a&&a.effect.getComputedTiming().progress;return p==null?0:q.w0+(q.w1-q.w0)*p}
/* one leaving shell at startup in the canvas colour (invisible, under the first screen's shells), so the first real
   one finds its paths ready */
function warmSqueeze(){const c=clipRect(),L=flatLayer(c);CANVAS=canvasColor();const r={left:c.left+40,top:c.top+40,width:200,height:100};
 makeShell(L,warpSamples(r,squeezeTo(r,"top"),12,0,{exit:true,lead:"y",n:16}),{solid:CANVAS,rad:12,E:0,css:`background:${CANVAS}`,bw:0,bc:[],sh:[]},"oa-sq","view-sq",Math.round(T.warp*.45))}

/* ---------- the dim and blur behind a dialog or the reader: a stand-in in the same look (.oa-veil, just under the
   host) eases in from the first frame (or out), while the host's own background and blur are off (.oa-veiled). The
   host itself is never faded, so the panel on it is solid from its first frame. In the end the two look the same. */
function veil(ch,host,dur,inn,parent,end){let done=false;const fin=()=>{if(done)return;done=true;v.remove();if(host._oaV===v){host._oaV=null;host.classList.remove("oa-veiled")}if(end)end()};
 if(host._oaV){host._oaV.remove();host._oaV=null}host.classList.remove("oa-veiled");
 const cs=getComputedStyle(host),r=host.getBoundingClientRect(),bf=cs.backdropFilter||cs.webkitBackdropFilter||"none",v=document.createElement("div");
 v.className="oa-veil";v.setAttribute("aria-hidden","true");
 v.style.cssText=`position:fixed;left:${px(r.left)};top:${px(r.top)};width:${px(r.width)};height:${px(r.height)};z-index:${cs.zIndex==="auto"?0:cs.zIndex};margin:0;padding:0;border:0;pointer-events:none;background:${cs.backgroundColor};backdrop-filter:${bf};-webkit-backdrop-filter:${bf}`;
 const par=parent||host.parentNode;if(!par){if(end)end();return null}par.insertBefore(v,host);host._oaV=v;host.classList.add("oa-veiled");
 const a=M.run(ch,v,inn?[{opacity:0},{opacity:1}]:[{opacity:1},{opacity:0}],{duration:dur,still:true,onEnd:fin});
 if(!a)fin();return a}
/* ---------- closing in place: the element keeps showing (class oa-closing) while it animates back, is invisible
   underneath (inline opacity 0, so the last frame can never flash it back), then the class and style go ---------- */
function closeInPlace(ch,el,anims,after){el.classList.add("oa-closing");el.style.opacity="0";let left=anims.length;
 const end=()=>{if(--left>0)return;el.classList.remove("oa-closing");el.style.opacity="";if(after)after()};
 if(!left){left=1;end();return}
 /* an entry is [target, frames, options], or a function that starts its own run and calls end once */
 for(const x of anims){if(typeof x==="function"){let once=false;x(()=>{if(!once){once=true;end()}});continue}const[tgt,fr,o]=x;M.run(ch,tgt,fr,Object.assign({exit:true,onEnd:end},o))}}
function clearClosing(ch,el){M.cancel(ch);if(el&&el.classList.contains("oa-closing")){el.classList.remove("oa-closing");el.style.opacity=""}}

/* ---------- dropdowns: grow out of the control's middle, go back into it ---------- */
const ddm=()=>document.getElementById("ddmenu");
let DDSRC=null,inOpen=0;
function ddGlide(){const m=ddm();if(!m||!m.classList.contains("on"))return;const it=m.querySelector(".ddi.act");let gl=m.querySelector(":scope>.oa-ddglide");
 if(!it){if(gl)gl.style.opacity="0";return}const fresh=!gl;
 if(fresh){gl=document.createElement("b");gl.className="oa-ddglide";gl.setAttribute("aria-hidden","true");m.prepend(gl);gl.style.transition="none"}
 gl.style.opacity="1";gl.style.width=it.offsetWidth+"px";gl.style.height=it.offsetHeight+"px";gl.style.transform=`translate(${it.offsetLeft}px,${it.offsetTop}px)`;
 if(fresh){void gl.offsetWidth;gl.style.transition=""}m.classList.add("oa-glide")}
const _ddAct=ddAct;ddAct=function(){const r=_ddAct.apply(this,arguments);try{ddGlide()}catch(e){fail("dropdown glide",e)}return r};
function ddShape(m){return{p:R(m.getBoundingClientRect()),rad:radOf(m)}}
const _ddOpen=ddOpen;
ddOpen=function(sel){const m0=ddm();clearClosing("dd",m0);inOpen++;let r;try{r=_ddOpen.apply(this,arguments)}finally{inOpen--}
 try{const m=ddm();if(m&&m.classList.contains("on")){const c=(sel.closest(".pill")||sel).getBoundingClientRect();DDSRC=R(c);const s=ddShape(m);
   clipRun("dd",m,DDSRC,{grow:true,duration:T.warp,rad:s.rad})}}
 catch(e){fail("dropdown open",e)}return r};
const _ddClose=ddClose;
/* the menu itself is closed at once (class, display, state); a stand-in in its look squeezes back into the control */
function ddStandIn(m){const c=getComputedStyle(m),b=document.createElement("div"),r=m.getBoundingClientRect();b.className="oa-ddshape";b.setAttribute("aria-hidden","true");
 b.style.cssText=`left:${px(r.left)};top:${px(r.top)};width:${px(r.width)};height:${px(r.height)};border-radius:${c.borderTopLeftRadius};background:${c.backgroundColor};`+
  `box-shadow:${c.boxShadow};backdrop-filter:${c.backdropFilter};border:${c.borderTopWidth} ${c.borderTopStyle} ${c.borderTopColor}`+(+c.zIndex>0?`;z-index:${c.zIndex}`:"");document.body.appendChild(b);return b}
ddClose=function(){const m=ddm(),was=!!(m&&m.classList.contains("on"));let s=null,b=null;
 try{if(was&&!inOpen&&full()){M.cancel("dd");s=ddShape(m);b=ddStandIn(m)}}catch(e){fail("dropdown close",e)}
 const r=_ddClose.apply(this,arguments);
 if(s&&b)try{m.removeAttribute("aria-activedescendant");
  clipRun("dd-x",b,DDSRC,{back:true,grow:true,rad:s.rad,duration:T.exit,exit:true,onEnd:()=>b.remove()})}catch(e){fail("dropdown exit",e);b.remove()}
 return r};

/* ---------- the date picker (bible_page.html dpOpen / dpClose): the same as a dropdown, out of its field ---------- */
let DPSRC=null;
if(typeof dpOpen==="function"&&typeof dpClose==="function"){const _dpOpen=dpOpen,_dpClose=dpClose;
 dpOpen=function(inp){const r=_dpOpen.apply(this,arguments);
  try{const m=document.getElementById("dpmenu");if(m&&m.classList.contains("on")&&inp){M.cancel("dp");DPSRC=R(inp.getBoundingClientRect());clipRun("dp",m,DPSRC,{grow:true,duration:T.warp})}}catch(e){fail("date picker open",e)}
  return r};
 dpClose=function(){const m=document.getElementById("dpmenu"),was=!!(m&&m.classList.contains("on"));let b=null,rad=0;
  try{if(was&&full()){M.cancel("dp");rad=radOf(m);b=ddStandIn(m)}}catch(e){fail("date picker close",e)}
  const r=_dpClose.apply(this,arguments);
  if(b)try{if(m.classList.contains("on"))b.remove();else clipRun("dp-x",b,DPSRC,{back:true,grow:true,rad,duration:T.exit,exit:true,onEnd:()=>b.remove()})}catch(e){fail("date picker exit",e);b.remove()}
  return r}}

/* ---------- the job panel (40-workflow.js, shown by clearing [hidden]) and the reminder bar (80-extras.js) open out
   of a thin bar across their middle, the width first ---------- */
const midBar=r=>({left:r.left+r.width*.3,top:r.top+r.height/2-2,width:r.width*.4,height:4});
function openBar(ch,el){const r=el.getBoundingClientRect();if(r.width&&r.height)clipRun(ch,el,midBar(R(r)),{r0:2,pad:40,n:20,duration:T.warp,still:true})}
const JOBS=new WeakSet();
function watchJob(el){if(JOBS.has(el))return;JOBS.add(el);let was=!el.hidden;
 new MutationObserver(safe("job panel",()=>{const on=!el.hidden;if(on&&!was&&full())openBar("job",el);was=on})).observe(el,{attributes:true,attributeFilter:["hidden"]})}
{const j=document.querySelector(".wfpanel");if(j)watchJob(j)}

/* ---------- reader: grows out of the row or button that opened it (next to it, at most TRAVEL px out), goes back into
   it; chapter to chapter the text opens in place out of a flat bar at its top ---------- */
const RD=document.getElementById("reader");let RSRC=null,rOn=RD&&RD.classList.contains("on");
if(RD)new MutationObserver(safe("reader",()=>{const on=RD.classList.contains("on");if(on===rOn)return;rOn=on;const p=RD.querySelector(".rpanel");
 if(on){clearClosing("reader",RD);RSRC=source();if(!p)return;const pr=p.getBoundingClientRect();
  veil("reader",RD,T.warp,true);clipRun("reader",p,RSRC,{grow:true,duration:T.warp})}
 else{M.cancel("reader");if(!full()||!p)return;RD.classList.add("oa-closing");const pr=p.getBoundingClientRect();
  /* the reader's layer stays fully there (the panel squeezes solid); only its dim and blur ease out */
  closeInPlace("reader",RD,[[RD,[{opacity:1},{opacity:1}],{duration:T.exit}],end=>veil("reader",RD,T.exit,false,null,end),
   end=>clipRun("reader",p,RSRC,{back:true,grow:true,duration:T.exit,exit:true,onEnd:end})])}}))
 .observe(RD,{attributes:true,attributeFilter:["class"]});
const _openChapter=openChapter;
openChapter=async function(n){const was=RD&&RD.classList.contains("on"),from=rch;const r=await _openChapter.apply(this,arguments);
 try{if(was&&RD.classList.contains("on")&&from&&rch===n&&from!==n){const b=document.getElementById("rbody");M.cancel("reader-page");const r=b&&R(b.getBoundingClientRect());
  if(r&&r.width&&r.height)M.run("reader-page",b,warpClip(flatBar({left:r.left+r.width*.08,top:r.top,width:r.width*.84,height:r.height}),vbox(r),3,0,0,{n:20}),{duration:T.warp,still:true})}}catch(e){fail("reader page",e)}
 return r};

/* ---------- dialogs and popovers: whatever .oamodal / .rd-pop is added to <body> ---------- */
const POP=".oamodal,.rd-pop";
/* a removed dialog plays its close inside a closed shadow root with the page's styles: still the only copy on screen,
   and no document query, getElementById or elementFromPoint can find it */
let SHEET=null,SHEETK="";
function sheet(){const ss=[...document.querySelectorAll("style")],k=ss.map(s=>s.textContent.length).join(",");if(SHEET&&k===SHEETK)return SHEET;
 const txt=ss.map(s=>s.textContent).join("\n").replace(/:root\b/g,".oa-sroot").replace(/(^|[\s,>+~(){}])html(?=[\s,.:#[>{+~)])/g,"$1.oa-sroot").replace(/(^|[\s,>+~(){}])body(?=[\s,.:#[>{+~)])/g,"$1.oa-sbody");
 const s=new CSSStyleSheet();s.replaceSync(txt);SHEET=s;SHEETK=k;return s}
function ghostLayer(z){const host=document.createElement("div");host.className="oa-ghost";host.setAttribute("aria-hidden","true");host.inert=true;
 host.style.cssText=`position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:${z};contain:strict;margin:0;padding:0`;
 const sr=host.attachShadow({mode:"closed"});sr.adoptedStyleSheets=[sheet()];
 const root=document.createElement("div");root.className="oa-sroot "+html.className;root.style.cssText=html.style.cssText+";position:absolute;inset:0;margin:0;padding:0;background:none;overflow:visible;pointer-events:none";
 const body=document.createElement("div");body.className="oa-sbody "+document.body.className;
 body.style.cssText="position:absolute;inset:0;margin:0;padding:0;background:none;display:block;overflow:visible;min-height:0;height:auto";
 root.appendChild(body);sr.appendChild(root);document.body.appendChild(host);return{host,body}}
function openPop(el){const s=source();el._oaSrc=s;{const pp=el.classList.contains("oamodal")?el.querySelector(".oampanel"):el;if(pp)pp._oaRad=radOf(pp)}
 if(el.classList.contains("oamodal")){const p=el.querySelector(".oampanel");veil("modal",el,T.warp,true);
  if(p)clipRun("modal",p,s,{grow:true,duration:T.warp})}
 else clipRun("pop",el,s,{grow:true,duration:T.warp})}
function closePop(el){if(!full())return;const modal=el.classList.contains("oamodal"),p=modal?el.querySelector(".oampanel"):el;if(!p)return;
 const z=modal?200:120,{host,body}=ghostLayer(z);body.appendChild(el);const pr=R(p.getBoundingClientRect());el.style.opacity="0";
 const g=M.addGhost("pop",host,T.exit);let left=modal?2:1;const end=()=>{if(--left<=0)M.dropGhost(g)};
 /* the dialog's layer stays fully there (the panel squeezes solid); only its dim and blur ease out */
 if(modal){M.run("pop-exit",el,[{opacity:1},{opacity:1}],{duration:T.exit,exit:true,onEnd:end});veil("pop-exit",el,T.exit,false,body)}
 if(modal)p.style.opacity="1";
 clipRun("pop-exit",p,el._oaSrc,{back:true,grow:true,rad:p._oaRad||12,duration:T.exit,exit:true,onEnd:end,z})}
new MutationObserver(safe("popups",recs=>{for(const r of recs){
 for(const n of r.addedNodes)if(n.nodeType===1&&n.isConnected){if(n.matches(POP))openPop(n);
  else if(n.matches(".wfpanel")){watchJob(n);if(!n.hidden&&full())openBar("job",n)}else if(n.matches(".oareminder")&&full())openBar("remind",n)}
 for(const n of r.removedNodes)if(n.nodeType===1&&n.matches(POP)&&!n.isConnected&&!n.parentNode)closePop(n)}}))
 .observe(document.body,{childList:true});

/* ---------- graph settings panel and its sections, the graph's details panel (the canvas itself stays still) ---------- */
document.addEventListener("click",safe("graph panels",e=>{const t=e.target.closest&&e.target.closest("[data-gset],[data-gsec]");if(!t)return;const s=R(t.getBoundingClientRect());
 setTimeout(safe("graph panels",()=>{if(t.dataset.gset!=null){const on=document.getElementById("gset"),p=on&&on.querySelector(".gpanel");
   if(p&&on.classList.contains("on")&&p.getBoundingClientRect().width)clipRun("panel",p,s,{grow:true,duration:T.warp})}
  else{const sec=t.parentElement,b=sec&&sec.classList.contains("on")&&sec.querySelector(".gsb");if(b){const r=R(b.getBoundingClientRect());
   if(r.width&&r.height)clipRun("panel",b,{left:r.left,top:r.top,width:r.width,height:2},{r0:1,pad:8,n:20,lead:"x",duration:T.warp,still:true})}}}),0)}));
{let side=document.body.classList.contains("gsideon");
 new MutationObserver(safe("side panel",()=>{const s=document.body.classList.contains("gsideon");if(s===side)return;side=s;
  if(s){const p=document.querySelector(".gside");const r=p&&p.getBoundingClientRect();
   if(r&&r.width)clipRun("panel",p,{left:r.right-6,top:r.top+r.height*.35,width:6,height:r.height*.3},{r0:3,pad:24,n:24,duration:T.warp,still:true})}}))
 .observe(document.body,{attributes:true,attributeFilter:["class"]})}

/* ---------- fold-outs (the user opened a <details>): its parts open out of a flat bar at their top ---------- */
document.addEventListener("toggle",safe("details",e=>{const d=e.target;if(!d||d.tagName!=="DETAILS"||!d.open||!LP||performance.now()-LP.t>800||!d.contains(LP.el))return;
 const ks=[...d.children].filter(k=>k.tagName!=="SUMMARY");if(!ks.length||ks.length>12)return;
 ks.forEach(k=>{const r=R(k.getBoundingClientRect());if(!r.width||!r.height)return;
  clipRun("details",k,{left:r.left+r.width*.04,top:r.top,width:r.width*.92,height:2},{r0:1,pad:8,n:20,duration:T.warp,still:true})})}),true);

/* ---------- switches, check boxes and segmented choices that a module re-renders on click ---------- */
function refind(old,sel,r){if(old.isConnected)return old;if(old.id){const x=document.getElementById(old.id);if(x)return x}
 if(!r)return null;const x=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return x&&x.closest?x.closest(sel):null}
document.addEventListener("click",safe("controls",e=>{if(!e.target.closest)return;
 const seg=e.target.closest(".seg2:not(#subtabs)"),sw=e.target.closest(".gsw2,[role=switch]"),cb=e.target.closest("input[type=checkbox],input[type=radio]");
 if(seg&&e.target.closest("button")){const on=seg.querySelector(":scope>button.on");if(!on)return;const sr=seg.getBoundingClientRect(),or=on.getBoundingClientRect();
  const post=()=>{const s2=refind(seg,".seg2",sr);if(!s2)return;const n2=s2.querySelector(":scope>button.on");if(!n2||n2===on&&s2===seg)return;
   const nr=n2.getBoundingClientRect(),base=s2.getBoundingClientRect();if(Math.abs(nr.left-or.left)<1&&Math.abs(nr.width-or.width)<1)return;
   M.cancel("seg");s2.querySelectorAll(":scope>.oa-seglens").forEach(x=>x.remove());const ln=document.createElement("i");ln.className="oa-seglens";ln.setAttribute("aria-hidden","true");
   const x0=or.left-sr.left,x1=nr.left-base.left,y=nr.top-base.top;ln.style.cssText=`width:${nr.width}px;height:${nr.height}px;transform:translate(${x1}px,${y}px);border-radius:${getComputedStyle(n2).borderTopLeftRadius}`;
   s2.classList.add("oa-segmove");s2.prepend(ln);
   pillRun("seg",ln,x0,or.width,x1,nr.width,y,T.warp,{top:0,onEnd:()=>{ln.remove();s2.classList.remove("oa-segmove")}})};
  setTimeout(safe("seg",post),0);return}
 if(sw){const was=sw.classList.contains("on")||sw.getAttribute("aria-checked")==="true",r=sw.getBoundingClientRect();
  let fin=false;const post=()=>{if(fin)return;const s2=refind(sw,".gsw2,[role=switch]",r);if(!s2||s2===sw)return;const now=s2.classList.contains("on")||s2.getAttribute("aria-checked")==="true";if(now===was)return;fin=true;
   if(s2.classList.contains("gsw2"))M.run("switch",s2,[{transform:`translateX(${now?0:12}px)`},{transform:`translateX(${now?12:0}px)`}],{duration:T.small,pseudo:"::after",still:true})};
  setTimeout(safe("switch",post),0);setTimeout(safe("switch",post),150);return}
 if(cb){const r=cb.getBoundingClientRect();setTimeout(safe("checkbox",()=>{const c2=refind(cb,"input",r);if(c2&&c2.checked)M.run("check",c2,[{scale:".8"},{scale:"1"}],{duration:T.small,still:true})}),0)}}));

/* ---------- toasts (00-core.js toast): they open out of a thin bar at their right end and squeeze back into it through
   clipRun, so their ring, coloured edge and shadow ride on the outline (a CSS clip cut them, and they showed up only at
   the end). The CSS animation and fades are off for them (.oa-js); a closed toast stays hidden until it is removed ---------- */
/* r is an R() box: it has no right edge */
function toastBar(r){return{left:r.left+r.width-6,top:r.top+r.height*.3,width:6,height:r.height*.4}}
function toastSeen(el){if(el._oaT)return;el._oaT=1;el.classList.add("oa-js");
 new MutationObserver(safe("toast",()=>{const on=el.classList.contains("on");if(on===el._oaOn)return;el._oaOn=on;const r=R(el.getBoundingClientRect());if(!r.width){if(!on)el.style.visibility="hidden";return}
  M.cancel("toast-"+(el._oaId||(el._oaId=++TID)));
  if(on){el.classList.remove("oa-tclose");el.style.visibility="";clipRun("toast-"+el._oaId,el,toastBar(r),{r0:3,pad:30,n:20,duration:T.warp,still:true})}
  else{el.classList.add("oa-tclose");clipRun("toast-"+el._oaId,el,toastBar(r),{back:true,grow:true,r0:3,pad:30,n:16,duration:T.exit,exit:true,onEnd:()=>{el.style.visibility="hidden"}})}})).observe(el,{attributes:true,attributeFilter:["class"]})}
let TID=0;
function toastBox(box){if(box._oaT)return;box._oaT=1;for(const t of box.children)toastSeen(t);
 new MutationObserver(recs=>{for(const r of recs)for(const n of r.addedNodes)if(n.nodeType===1&&n.classList.contains("oatoast"))toastSeen(n)}).observe(box,{childList:true})}
{const b=document.getElementById("oatoasts");if(b)toastBox(b);
 new MutationObserver(recs=>{for(const r of recs)for(const n of r.addedNodes)if(n.id==="oatoasts")toastBox(n)}).observe(document.body,{childList:true})}

/* ---------- items added to a list right after a click (a new note, idea, comment ...) ---------- */
const ITEM="li,tr,.lrow,.clrow,.card,.chip,[data-id]";
const ITEMS=new MutationObserver(safe("list items",recs=>{if(inRender||!full()||!userRecent(900))return;const add=[];
 for(const r of recs){if(r.target===main)continue;for(const n of r.addedNodes)if(n.nodeType===1&&n.matches(ITEM))add.push(n)}
 if(!add.length||add.length>3)return;for(const n of add){const r=n.getBoundingClientRect();if(!r.width)continue;const rad=radOf(n);
  clipRun("items",n,flatBar(R(r)),{r0:Math.min(rad,5),pad:24,n:20,duration:T.warp})}}))
;ITEMS.observe(main,{childList:true,subtree:true});

/* ---------- Settings: "Reduce motion" (stored as reduce_motion; Windows' own setting is always followed too) ---------- */
function injectSetting(){const size=document.getElementById("oasSize");if(!size||document.getElementById("oaMotion"))return;const row=size.closest(".oasrow");if(!row)return;
 const on=!!(OA.settings&&OA.settings.reduce_motion),d=document.createElement("div");d.className="oasrow";
 d.innerHTML=`<div><div class="oaslab">Reduce motion</div><div class="mute oashint">A new view comes in with a short fade; menus, panels and dialogs open at once. Nothing moves or changes shape.${mq.matches?" Windows already asks for less motion, so the app follows that.":""}</div></div>`
  +`<div class="oasctl"><button class="gsw2 ${on?"on":""}" id="oaMotion" role="switch" aria-checked="${on}" title="Reduce motion"></button></div>`;
 row.after(d);const b=d.querySelector("#oaMotion");
 b.onclick=async()=>{const want=!(OA.settings&&OA.settings.reduce_motion);b.disabled=true;const r=await OA.call("settings.set",{values:{reduce_motion:want}});b.disabled=false;
  if(r&&r.settings){OA.settings=Object.assign({},OA.settings||{},r.settings);const dd=OA.data("Settings");if(dd&&dd.s)dd.s.settings=r.settings}else{OA.toast("Not saved: "+(r&&r.error||"no answer"),"error");return}
  const now=!!OA.settings.reduce_motion;b.classList.toggle("on",now);b.setAttribute("aria-checked",now);syncMode();if(now)M.finishAll();OA.toast(now?"Less motion":"Full motion","ok")}}
{let tries=0;const t=setInterval(()=>{syncMode();if(OA.settings||++tries>40)clearInterval(t)},250)}

/* ---------- for checks: state of the motion system ---------- */
/* title bar: on a book's screen the logo stands a few px higher with the book's title under it; on a screen
   with no book (#wtitle.nb, set by the page's render) the logo rests in the middle of the bar and the title is squeezed
   shut. The page only switches the class; this plays the move as a run of the change: made in the same task, the warp's
   duration and curve, and from where the last one had got to when a change is cut short (a CSS transition shortens
   itself when it turns round, and a change has one duration). The two rest states are read from the
   CSS at the first move (not at load: the bar is not drawn yet then), so the numbers live only there. */
{const wt=document.getElementById("wtitle"),lg=wt&&wt.querySelector(".wlogo"),bk=document.getElementById("wtt");
 if(wt&&lg&&bk&&window.MutationObserver&&window.DOMMatrixReadOnly)safe("title bar",()=>{
  const read=()=>{const a=new DOMMatrixReadOnly(getComputedStyle(lg).transform),b=new DOMMatrixReadOnly(getComputedStyle(bk).transform);return[a.m42,b.m11,b.m22]};
  let nb=wt.classList.contains("nb");const rest={};
  new MutationObserver(safe("title bar",()=>{const to=wt.classList.contains("nb");if(to===nb)return;nb=to;
   if(!wt.getClientRects().length)return;/* the bar is not drawn (the browser's story bible): nothing to play, and no transform to read */
   let f=null;if(!rest.ok){rest[to]=read();wt.classList.toggle("nb");rest[!to]=read();wt.classList.toggle("nb");rest.ok=1}/* (its own two class changes come back here as to===nb) */
   else if(M.running("wtitle"))f=read();
   f=f||rest[!to];const t=rest[to];M.cancel("wtitle");
   M.run("wtitle",lg,[{transform:`translateY(${f[0]}px)`},{transform:`translateY(${t[0]}px)`}],{duration:T.warp,still:true});
   M.run("wtitle",bk,[{transform:`scale(${f[1]},${f[2]})`},{transform:`scale(${t[1]},${t[2]})`}],{duration:T.warp,still:true})})).observe(wt,{attributes:true,attributeFilter:["class"]})})()}
OA.motion=window.__oaMotion={prof:()=>PROF,lastCost:()=>LASTCOST,swept:()=>({n:SWEPT.n,log:SWEPT.log.slice()}),sweep:()=>sweep("check"),lastPlan:()=>LASTPLAN,mode:M.mode,running:M.running,ghosts:M.ghostCount,finishAll:M.finishAll,anims:M.anims,tokens:()=>Object.assign({},T),easing:EASE,
 stats:()=>Object.assign({},M.stats,{hookMs:Math.round(COST.ms),hookMax:+COST.max.toFixed(1),hooks:COST.n}),
 /* everything that could be left half-done: running animations, ghost hosts, closing classes, inline motion styles */
 leftovers(){const a=document.getAnimations?document.getAnimations().filter(x=>x.playState==="running"&&x.effect&&x.effect.getTiming&&x.effect.getTiming().iterations!==Infinity).length:0;
  return{running:M.running(),ghosts:M.ghostCount(),docAnimations:a,ghostHosts:document.querySelectorAll(".oa-ghost").length,closing:document.querySelectorAll(".oa-closing").length}}};
syncMode();
})();
