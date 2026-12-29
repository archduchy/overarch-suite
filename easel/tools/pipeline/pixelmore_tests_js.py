"""The page side of pixelmore_test.py: one script per group, run in the hub's own page."""
GROUPS = {}

GROUPS["review"] = r"""
 setView('anims');await T.wait(300);
 T.ok('cards have Review',document.querySelectorAll('#alist .rvopen').length===3);
 T.ok('nothing is new at the first start',!document.querySelector('.newdot'));
 await T.open('wave');T.ok('opens over the page',!RVE.rv.hidden&&getComputedStyle(RVE.rv).position==='fixed'&&MORE.quiet);
 T.ok('all frames',RW.A.n===24&&Math.abs(RW.A.total-2000)<1,[RW.A.n,RW.A.total]);
 T.ok('plays',await T.until(()=>RW.f>2,4000));
 T.key(' ');T.ok('Space pauses',!RW.play);const f0=RW.f;T.key('ArrowRight');T.ok('arrow steps',RW.f===(f0+1)%24);T.key('Home');T.ok('Home',RW.f===0);T.key('End');T.ok('End',RW.f===23);
 T.key('Home');T.key('ArrowRight',{shiftKey:true});T.ok('Shift arrow steps five',RW.f===5);T.key('1');T.ok('key 1 is quarter speed',RW.sp===.25);T.key('4');T.ok('key 4 is double',RW.sp===2);
 /* the time line: drag to a frame, Shift+drag picks a range that loops */
 const tl=RVE.tl.getBoundingClientRect(),pt=(f,type,o)=>{const x=tl.left+8+(tl.width-16)*(f+.5)/24;RVE.tl.dispatchEvent(new PointerEvent(type,Object.assign({clientX:x,clientY:tl.top+10,button:0,buttons:1,pointerId:1,bubbles:true},o||{})))};RVE.tl.setPointerCapture=()=>{};
 pt(9,'pointerdown');pt(15,'pointermove');pt(15,'pointerup');T.ok('time line scrubs',RW.f===15&&!RW.play,RW.f);
 pt(4,'pointerdown',{shiftKey:true});pt(7,'pointermove',{shiftKey:true});pt(7,'pointerup',{shiftKey:true});T.ok('Shift drag makes a range',RW.in===4&&RW.out===7&&RW.play);
 let seen=new Set(),bad=0;await T.until(()=>{seen.add(RW.f);if(RW.f<4||RW.f>7)bad++;return false},700);T.ok('only the range plays',!bad&&seen.size>=3,[...seen]);
 T.key('l');T.ok('L clears the range',RW.in==null&&RW.out==null);
 T.key('p');T.ok('play once starts at the first frame',RW.once&&RW.play);T.ok('and holds the last',await T.until(()=>!RW.play&&RW.f===23,4000));T.key('p');T.key('p');RW.play=false;RW.once=false;
 /* zoom: whole numbers only, at the pointer, with a map */
 const z0=RW.z;T.key('+');T.ok('zoom in',RW.z>z0&&Number.isInteger(RW.z));T.key('0');T.ok('fit',RW.z===z0);const mr=RVE.main.getBoundingClientRect(),P={clientX:mr.left+mr.width/2+z0*10+2,clientY:mr.top+mr.height/2+3,ctrlKey:true,deltaY:-1,bubbles:true,cancelable:true},a0=toArt(P);
 RVE.main.dispatchEvent(new WheelEvent('wheel',P));const a1=toArt(P);T.ok('Ctrl+wheel keeps the spot under the pointer',RW.z>z0&&Math.abs(a0.x-a1.x)<=1&&Math.abs(a0.y-a1.y)<=1,[a0,a1]);
 T.ok('no browser zoom',window.devicePixelRatio===1);RW.z=16*dpr();rvClamp();rvDirty();await T.wait(80);T.ok('the art is larger than the stage: a map',!RVE.map.hidden,[RW.z,RVE.main.width,RVE.main.height]);T.key('0');await T.wait(60);T.ok('no map when it fits',RVE.map.hidden);
 /* screen pixels are exact */
 T.key('Home');await T.wait(60);const[ox,oy]=org(0),q=T.px(ox+10*RW.z,oy+30*RW.z);T.ok('exact colours at whole zoom',q[0]===200&&q[1]===60&&q[2]===60&&q[3]===255,q);
 T.key('Escape');T.ok('Esc closes',RVE.rv.hidden&&!MORE.quiet);T.ok('focus goes back to the card',document.activeElement&&document.activeElement.classList.contains('rvopen'));
 /* keys on a card */
 document.activeElement.blur();const k=[...document.querySelectorAll('#alist .card')].find(e=>e._a.name==='wave');k.scrollIntoView();await T.until(()=>k._pl&&k._pl.live);k.querySelector('.ctl button').focus();const h0=pst(k._pl.id).held;T.key('ArrowRight');T.ok('arrow steps the focused card',pst(k._pl.id).held===true);T.key('1');T.ok('number sets its speed',pst(k._pl.id).sp===.25);
"""

GROUPS["feedback"] = r"""
 await T.open('wave');await T.until(()=>RW.info);/* its answer draws the notes side once more: a new box, with the focus and the text of the old one */RW.play=false;rvRange(9,12);T.ok('the form names the range',/Frames 10.13/.test(T.text('.rvpane .where')),T.text('.rvpane .where'));
 {const lab=()=>RVE.pane.querySelector('.where').textContent,t0=RVE.pane.querySelector('textarea'),d0=RW.draft,r0=[RW.in,RW.out];rvRange(null);RW.play=true;rvHead();rvDirty();t0.focus();const f0=RW.f;T.ok('clicking the note box alone keeps it playing',await T.until(()=>RW.f!==f0)&&RW.play);
  t0.value='x';t0.dispatchEvent(new Event('input',{bubbles:true}));const f=RW.f;await T.wait(400);T.ok('typing a note holds the frame',!RW.play&&RW.f===f,[RW.play,RW.f,f]);T.ok('the note names the frame shown',new RegExp('^Frame '+(f+1)+'\\b').test(lab()),[lab(),f]);T.ok('and typing goes on in the same box',document.activeElement===t0&&t0.isConnected&&RW.draft==='x');rvRange(1,3);RW.play=true;t0.value='xy';t0.oninput();T.ok('with a range marked it holds too, and the note keeps the range',!RW.play&&/^Frames 2.4/.test(lab()),lab());r0[0]==null?rvRange(null):rvRange(...r0);RW.play=false;t0.value=d0;t0.oninput();t0.blur()}
 T.click('[data-why="too fast"]');T.ok('one-tap reason',RW.why.has('too fast'));const ta=RVE.pane.querySelector('textarea');ta.value='arm snaps';ta.oninput();
 T.key('x');T.ok('box tool',RW.tool==='box');RVE.main.setPointerCapture=()=>{};const[ox,oy]=org(0),r=RVE.main.getBoundingClientRect(),p=(x,y,t)=>RVE.main.dispatchEvent(new PointerEvent(t,{clientX:r.left+ox+(x+.5)*RW.z,clientY:r.top+oy+(y+.5)*RW.z,button:0,buttons:1,pointerId:1,bubbles:true}));
 p(5,10,'pointerdown');p(14,29,'pointermove');p(14,29,'pointerup');T.ok('box in art pixels',JSON.stringify(RW.box)==='[5,10,10,20]',RW.box);
 T.ok('draft kept',RVE.pane.querySelector('textarea').value==='arm snaps');T.btn('.rvpane','Save note').click();T.ok('saved',await T.until(()=>MORE.s.notes.length===1));const n=MORE.s.notes[0];
 T.ok('note content',n.a===9&&n.b===12&&n.reasons[0]==='too fast'&&n.text==='arm snaps'&&n.box[2]===10&&n.status==='open',n);
 T.ok('shown in the list',!!document.querySelector('.rvnote[data-n="n1"]'));
 let f=await T.file('.pixelhub/REVIEW.md');T.ok('REVIEW.md',/## wave \(output\/wave-rig\/\)/.test(f.text)&&/\*\*n1\*\* frames 10-13 \(0\.75-1\.08 s\), box x 5-14 y 10-29 \(art pixels\), seen in the current round .*: too fast; arm snaps/.test(f.text),f.text);
 rvRange(null);rvGo(2);T.btn('.rvpane','Save note').click();await T.wait(150);T.ok('an empty note is refused',MORE.s.notes.length===1);
 RVE.main.focus();T.key('a');await T.wait(200);T.ok('one press only asks',markOf(T.anim('wave'))==='');T.key('a');T.ok('approve',await T.until(()=>markOf(T.anim('wave'))==='approved'));T.key('a');await T.wait(100);T.key('a');T.ok('again takes it back',await T.until(()=>markOf(T.anim('wave'))===''));T.key('r');await T.wait(100);T.key('r');T.ok('reject',await T.until(()=>markOf(T.anim('wave'))==='rejected'));
 T.ok('REVIEW.md has the mark',/\*\*rejected\*\*/.test((await T.file('.pixelhub/REVIEW.md')).text));
 T.btn('.rvpane','Copy all').click();T.ok('copied for Claude',await T.until(async()=>(await T.calls()).some(c=>c[0]==='text'&&/n1.*frames 10-13/.test(c[1].replace(/\*/g,'')))));
 /* an answer of a session */
 await T.put('.pixelhub/answers.md','# answers\n- n1: fixed in prev3 - slower arm\nn99: done\n');T.ok('the page picks the answer up by itself',await T.until(()=>MORE.s.notes[0].answer,9000));T.ok('answer shown',/fixed.*in prev3 - slower arm/.test(T.text('.rvnote .ans')),T.text('.rvnote .ans'));
 /* the same note on another round */
 RW.ver='prev2';await rvLoad({keepTime:true});await T.wait(80);const m=rvNotes()[0];T.ok('the note is carried to another round at the same moment',!m.here&&m.f0===9&&m.f1===12,[m.f0,m.f1]);T.ok('and says so',/Written for the current round/.test(T.text('.rvnote')));
 T.btn('.rvnote','Close').click();T.ok('close a note',await T.until(()=>MORE.s.notes[0].status==='closed'));T.ok('gone from REVIEW.md',!/n1/.test((await T.file('.pixelhub/REVIEW.md')).text.split('## wave')[1]||''));
 T.key('Escape');const card=[...document.querySelectorAll('#alist .card')].find(e=>e._a.name==='wave');T.ok('mark on the card',/rejected/.test(card.querySelector('.mrow').textContent));
 let e='';try{await moreApi('note.add',{anim:'../x',a:0,b:0,ms0:0,ms1:0})}catch(x){e=x.message}T.ok('unknown animation refused',/unknown/.test(e));e='';try{await moreApi('note.add',{anim:akey(T.anim('wave')),a:-1,b:0,ms0:0,ms1:0})}catch(x){e=x.message}T.ok('bad numbers refused',/range/.test(e));
 T.ok('no header, no change',(await fetch('/api/more/mark',{method:'POST',body:'{}'})).status===403);
"""

GROUPS["judge"] = r"""
 await T.open('wave');RW.play=false;T.ok('compares with the last round by itself',await T.until(()=>RW.B&&RW.cmp==='prev2'));rvGo(7);await T.wait(60);
 T.key('b');await T.wait(60);T.ok('hold B shows the other round',RW.peek&&RW.label==='prev2');const[ox,oy]=org(0);let q=T.px(ox+31*RW.z+1,oy+3*RW.z+1);T.ok('its pixels, same place',q[0]===20&&q[2]===30&&q[3]===255,q);T.up('b');await T.wait(60);q=T.px(ox+31*RW.z+1,oy+3*RW.z+1);T.ok('letting go shows this one',!RW.peek&&q[3]===0,q);
 rvMode('diff');await T.until(()=>RW.diffs&&RW.diffs.length);await T.wait(80);T.ok('differences per frame',RW.diffs.length===24&&RW.diffs[7]===16&&RW.diffs.filter(x=>x).length===1,RW.diffs);T.ok('marked on the picture',/16 pixels differ/.test(RW.label),RW.label);
 rvGo(3);RW.tab='checks';rvPane();T.click([...RVE.pane.querySelectorAll('.rvrow')].find(b=>/frames differ/.test(b.textContent)));T.ok('jump to the largest change',RW.f===7);
 rvMode('side');await T.wait(80);T.ok('side by side',panes()===2&&/prev2 left/.test(RW.label));rvMode('slide');await T.wait(80);q=T.px(Math.round(RVE.main.width/2),20);T.ok('slider line',q[0]===75&&q[2]===255,q);rvMode('one');
 RW.cmp='prev';await rvOther();await T.wait(50);T.ok('another round to compare with',RW.B&&RW.B.m.where==='wave-rig/prev');
 /* views */
 rvGo(0);await T.wait(60);const o=org(0);q=T.px(o[0]+8*RW.z+1,o[1]+30*RW.z);T.key('m');await T.wait(60);const o2=org(0),q2=T.px(o2[0]+(40-8)*RW.z-2,o2[1]+30*RW.z);T.ok('mirror',q[0]===200&&q2[0]===200&&T.px(o2[0]+9*RW.z,o2[1]+30*RW.z)[3]===0,[q,q2]);T.key('m');
 T.key('s');await T.wait(60);q=T.px(o[0]+10*RW.z,o[1]+30*RW.z);const q3=T.px(o[0]+14*RW.z,o[1]+12*RW.z);T.ok('silhouette in one colour',q.join()===q3.join()&&q[3]===255,[q,q3]);T.key('s');
 T.key('k');await T.wait(60);rvGo(5);await T.wait(60);q=T.px(org(0)[0]+(8+5+12)*RW.z+1,org(0)[1]+30*RW.z);T.ok('onion skin of the next frame',q[3]>20&&q[3]<200&&q[2]>q[0],q);T.key('k');await T.wait(60);T.ok('onion off',T.px(org(0)[0]+(8+5+12)*RW.z+1,org(0)[1]+30*RW.z)[3]===0);
 T.key('g');const r=RVE.main.getBoundingClientRect();RVE.main.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+org(0)[0]+(15.5)*RW.z,clientY:r.top+org(0)[1]+30.5*RW.z,bubbles:true}));T.ok('inspector',/x 15 {1,2}y 30 {1,2}#C83C3C {1,2}colour 1/.test(RVE.hint.textContent),RVE.hint.textContent);T.key('g');
 T.key('f');await T.wait(60);T.ok('row of frames',!RVE.fs.hidden&&RVE.fsc.width>24*30);RVE.fsc.dispatchEvent(new MouseEvent('click',{clientX:RVE.fsc.getBoundingClientRect().left+(Math.floor(40/FSK())+4)*11+5,clientY:RVE.fsc.getBoundingClientRect().top+5,bubbles:true}));T.ok('a click jumps there',RW.f===11,RW.f);
 RW.bg='#4f8a3c';rvDirty();await T.wait(60);q=T.px(3,3);T.ok('background',q[0]===0x4f&&q[1]===0x8a,q);RW.bg='theme';
 RW.tab='cols';rvPane();T.ok('palette panel',await T.until(()=>/Base palette \(4\)/.test(RVE.pane.textContent)),RVE.pane.textContent.slice(0,200));T.click(RVE.pane.querySelectorAll('.rvpal button')[1]);await T.wait(60);q=T.px(org(0)[0]+(8+11+3)*RW.z,org(0)[1]+30*RW.z);T.ok('a colour is found on the figure',q[0]===255&&q[2]===255,q);RW.only=null;
 /* frames out */
 T.btn('.rvbot','Copy frame').click();T.ok('frame copied',await T.until(async()=>(await T.calls()).some(c=>c[0]==='files'&&c[1][0]==='wave-f12.png')));T.btn('.rvbot','Sheet').click();T.ok('contact sheet',await T.until(async()=>(await T.file('exports/wave-frames-1-24.png')).size>500));
 rvClose();
 /* what the hub measures */
 await T.open('bad');await RW.A.an;await T.wait(60);RW.tab='checks';rvPane();await T.until(()=>/Half-clear/.test(RVE.pane.textContent)&&/outside/.test(RVE.pane.textContent));const t=RVE.pane.textContent;
 T.ok('half-clear pixels found',/Half-clear pixels1 frames, first in frame 7/.test(t),t);T.ok('edge found',/touches the edge of the canvas1 frames, first in frame 6/.test(t),t);T.ok('extra colours found',/1 colours outside/.test(t),t);T.ok('not 12 fps',/25\.0 frames a second, not 12/.test(t),t);
 T.click([...RVE.pane.querySelectorAll('.rvrow')].find(b=>/Half-clear/.test(b.textContent)));T.ok('jump to the frame with the spot marked',RW.f===6&&RW.spot&&RW.spot.box);rvClose();
 await T.open('idle');await RW.A.an;await T.wait(60);RW.tab='checks';rvPane();T.ok('frames that stand still',/Frames 3.64 frames, 0\.33 s/.test(RVE.pane.textContent)||/Frames 3\u201366? ?4 frames/.test(RVE.pane.textContent)||RW.A.stat.holds.length===1&&RW.A.stat.holds[0].join()==='2,5',RW.A.stat.holds);T.ok('12 fps',/12 frames a second/.test(RVE.pane.textContent));T.ok('the loop',/loop step is like|Loops without/.test(RVE.pane.textContent));T.ok('movement per frame',RW.A.stat.move.length===12&&RW.A.stat.move[3]===0&&RW.A.stat.move[1]>0,RW.A.stat.move);
"""

GROUPS["lists"] = r"""
 setView('anims');await T.wait(500);const names=()=>[...document.querySelectorAll('#alist .card.anim')].map(c=>c._a.name).join(),card=n=>[...document.querySelectorAll('#alist .card')].find(c=>c._a.name===n);
 T.ok('newest first',names()==='wave,bad,idle',names());const f=document.querySelector('#v-anims .oafind');f.value='idl';f.dispatchEvent(new Event('input'));T.ok('search',await T.until(()=>names()==='idle')) ;f.value='zzz';f.dispatchEvent(new Event('input'));T.ok('nothing found is said',await T.until(()=>/Nothing here matches/.test(T.text('#alist'))));
 f.focus();f.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));T.ok('Esc clears',await T.until(()=>names()==='wave,bad,idle'));f.blur();T.key('/');T.ok('/ goes to the search box',document.activeElement===f);f.blur();
 const view=document.querySelector('#v-anims .vbtn');view.click();T.btn('#pickmenu','By name').click();T.ok('sort by name',await T.until(()=>names()==='bad,idle,wave'),names());view.click();T.btn('#pickmenu','Newest').click();await T.wait(600);
 const menu=async(n,t)=>{card(n).querySelector('.mrow .dots').click();T.btn('#pickmenu',t).click();await T.wait(150)};
 await menu('idle','Pin');T.ok('pinned first',await T.until(()=>names()==='idle,wave,bad'),names());T.ok('pin sign',card('idle').classList.contains('pinned'));await T.wait(500);await menu('bad','Put away');T.ok('put away',await T.until(()=>names()==='idle,wave'),names());
 await T.wait(500);view.click();T.btn('#pickmenu','Show put away').click();T.ok('shown again on demand',await T.until(()=>names()==='idle,wave,bad'),names());await T.wait(500);await menu('bad','Bring back');T.ok('brought back',await T.until(()=>!MORE.s.archive.length));
 T.ok('failed check on the card',/1 check failed/.test(card('bad').querySelector('.mrow').textContent),card('bad').querySelector('.mrow').textContent);T.ok('old render on the card',/old render/.test(card('wave').querySelector('.mrow').textContent),MORE.s.cards);
 await T.put('.pixelhub/builds/wave.json',JSON.stringify({state:'building',anim:'wave',since:'2026-12-22 10:00',text:'round 9'}));T.ok('a running build shows by itself',await T.until(()=>/building/.test(card('wave').querySelector('.mrow').textContent),9000));
 await T.put('output/bad-rig/checks.json',JSON.stringify({checks:[{name:'no gaps',ok:true}]}));T.ok('a new checks file shows by itself',await T.until(()=>/1 checks ok/.test(card('bad').querySelector('.mrow').textContent),9000),card('bad').querySelector('.mrow').textContent);
 await menu('wave','Copy the file');T.ok('file copied',await T.until(async()=>(await T.calls()).some(c=>c[0]==='files'&&c[1][0]==='wave.webp')));await menu('wave','Show in folder');T.ok('shown in the folder',await T.until(async()=>(await T.calls()).some(c=>c[0]==='run'&&/^explorer \/select,".*wave\.webp"$/.test(c[1]))));
 await menu('wave','Save a sprite');T.ok('sprite sheet',await T.until(async()=>(await T.file('exports/wave-sheet.png')).size>100));await menu('wave','Save before');T.ok('before and after',await T.until(async()=>(await T.file('exports/wave-before-after.webp')).size>100));
 await menu('wave','Save a copy');T.ok('share window',MODALS.length===1);T.btn('.oamodal','gif').click();T.btn('.oamodal .oabtns','Save').click();T.ok('says it is saved',await T.until(()=>!MODALS.length));
 T.key(' ',{shiftKey:true});await T.wait(50);T.ok('all paused',allHeld());T.key(' ',{shiftKey:true});await T.wait(50);T.ok('all playing',!allHeld());setCompact(true);await T.wait(500);T.ok('small cards',getComputedStyle(card('wave').querySelector('.tags')).display==='none');setCompact(false);await T.wait(500);
 const p=card('wave')._pl;setSpeed(p,.5);CHOICE.set(card('wave')._a.id,{ver:'prev'});keepCards();const o=JSON.parse(store.get('cards','{}'));T.ok('a card remembers',o['wave-rig/wave'].sp===.5&&o['wave-rig/wave'].c.ver==='prev',o);
"""

GROUPS["reqs"] = r"""
 const c=n=>document.querySelector(`.card.req[data-id="anim-wave:${n}"]`);await T.until(()=>c(2)&&c(2).querySelector('.xpics img'));
 T.ok('priority tag',/needed now/.test(c(2).querySelector('.tags').textContent));T.ok('what it unblocks',/needed for Wave round 8/.test(c(2).textContent));T.ok('try counter and reason',/try 3/.test(c(2).querySelector('.xrow').textContent)&&/hand too large/.test(c(2).textContent),c(2).querySelector('.xrow').textContent);
 T.ok('rejected pictures',c(2).querySelectorAll('.xpics .bad').length===2);c(2).querySelector('.xpics .bad').click();T.ok('rejected next to the wanted',document.querySelectorAll('.xbig figure').length===2);T.key('Escape');T.ok('closed',!MODALS.length);
 T.btn(c(2),'Copy retry').click();T.btn(c(2),'Copy chat').click();T.btn(c(2),'Open Gemini').click();await T.wait(200);const k=await T.calls();T.ok('retry message',k.some(x=>x[0]==='text'&&/^The hand was too large/.test(x[1])),k);T.ok('chat title',k.some(x=>x[1]==='Wave 2 - second arm (wave-arm-2.png)'),k);T.ok('Gemini opens',k.some(x=>x[0]==='open'&&x[1]==='https://gemini.google.com/app'),k);
 c(2).querySelectorAll('.thumb')[1].click();T.ok('one attachment',await T.until(async()=>(await T.calls()).some(x=>x[0]==='files'&&x[1].join()==='ref-b.png')));
 c(3).querySelector('.sent input').click();T.ok('sent is kept by the app',await T.until(()=>MORE.s.sent['anim-wave:3']));T.ok('not changed yet',!/changed since/.test(c(3).textContent));const f=await T.file('prompts/anim-wave.md');await T.put('prompts/anim-wave.md',f.text.replace('Draw a hand.','Draw a small hand.'));T.ok('changed since you sent it',await T.until(()=>c(3)&&/changed since you sent it/.test(c(3).textContent),9000));T.ok('the tick stays',c(3).querySelector('.sent input').checked);
 nextReq();T.ok('next request: needed now first',await T.until(()=>c(2)&&c(2).classList.contains('here'),3000));T.ok('progress',/Wave: 1 of 3 drawings saved/.test(T.text('#rcmp')),T.text('#rcmp'));
 T.btn('#v-reqs .ctrls','History').click();T.ok('history',await T.until(()=>/1 old request/.test(T.text('.oamodal'))));const q=document.querySelector('.oamodal .oain');q.value='sleeves';q.dispatchEvent(new Event('input'));T.ok('history search',document.querySelectorAll('.oamodal details').length===1);T.key('Escape');
 const s=document.querySelector('#v-reqs .oafind');s.value='optional hand';s.dispatchEvent(new Event('input'));T.ok('search in requests',await T.until(()=>document.querySelectorAll('#rlist .card.req').length===1));setFind('');
 T.ok('the hub wrote nothing in prompts/',(await T.file('prompts')).list.join()==='anim-wave.md,done');
"""

GROUPS["overview"] = r"""
 T.ok('waiting count',+T.text('#oatodo .n')===2,T.text('#oatodo .n'));$('#oatodo').click();await T.wait(80);const t=()=>T.text('.oamodal');T.ok('failed check waits',/bad: 1 check failed/.test(t()),t());T.ok('drawings wait',/Wave: 2 drawings to ask for/.test(t())&&/1 needed now/.test(t()),t());
 T.btn('.oamodal .ovtabs','Activity').click();T.ok('activity',/Nothing happened yet/.test(t()),t());T.btn('.oamodal .ovtabs','The set').click();T.ok('the set',/3 animations/.test(t())&&/1 of 3 drawings saved/.test(t()),t());T.btn('.oamodal .ovtabs','Storage').click();T.ok('storage',await T.until(()=>/2 old rounds in output/.test(t())),t());
 T.btn('.oamodal','Waiting').click();[...document.querySelectorAll('.oamodal .ovrow')].find(b=>/check failed/.test(b.textContent)).click();T.ok('a row goes there',await T.until(()=>RW.on&&RW.a.name==='bad'&&RW.A));RW.tab='checks';rvHead();rvPane();await T.until(()=>/no gaps/.test(RVE.pane.textContent));T.click([...RVE.pane.querySelectorAll('.rvrow')].find(b=>/no gaps/.test(b.textContent)));T.ok('jump to the failed frame',RW.f===5&&RW.spot&&RW.spot.box.join()==='0,28,4,4',[RW.f,RW.spot]);
 T.key('Escape');await T.open('wave');RW.tab='round';rvHead();await T.until(()=>RW.info);rvPane();T.ok('what changed',/slower arm/.test(RVE.pane.textContent));T.ok('stale input',/ref-a\.png/.test(RVE.pane.textContent),RVE.pane.textContent.slice(0,300));T.click(T.btn(RVE.pane,'hand up'));T.ok('a beat jumps',RW.f===12,RW.f);
 T.btn(RVE.pane,'Reference').click();await T.until(()=>MODALS.length);T.click(document.querySelector('.oamodal .oalist .ovrow'));T.ok('reference beside it',await T.until(()=>document.querySelector('.rvref img')));T.btn(RVE.pane,'Hide it').click();T.ok('hidden again',!document.querySelector('.rvref'));T.key('Escape');
 /* a new render arrives */
 const w=await fetch('/test/render',{method:'POST',body:'{}'});T.ok('something new counts',await T.until(()=>/new render/.test(waiting().map(x=>x.t).join())&&MORE.arrived>=1,12000),waiting());$('#oatodo').click();await T.wait(60);T.btn('.oamodal .ovtabs','Activity').click();T.ok('activity says so',/idle: new render/.test(t()),t());T.key('Escape');
 reviewQueue();T.ok('queue opens',await T.until(()=>RW.on&&RW.A));const n0=RW.a.name;T.key('a');T.ok('the next one after a mark',await T.until(()=>RW.on&&RW.a.name!==n0&&RW.A));T.key('Escape');
 const r=await api('/api/more/final',{});T.ok('final set',r.names.length===1&&/^exports\/final-/.test(r.folder),r);
"""

GROUPS["stage"] = r"""
 setView('anims');await T.wait(400);T.key('k',{ctrlKey:true,shiftKey:true});T.ok('command list',MODALS.length===1);const q=document.querySelector('.oamodal .oain');q.value='idle';q.dispatchEvent(new Event('input'));T.ok('finds an animation',/^idle/.test(T.text('.oalist .ovrow')),T.text('.oalist'));q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));T.ok('Enter opens it',await T.until(()=>RW.on&&RW.a.name==='idle'));T.key('Escape');
 T.key('?');T.ok('shortcut list',/Approve, reject/.test(T.text('.oamodal')));T.key('Escape');T.key('w');T.ok('W: waiting',/Overview/.test(T.text('.oamodal')));T.key('Escape');
 const k=n=>akey(T.anim(n));await openStage([k('wave'),k('idle')]);T.ok('stage',!SE.root.hidden&&SG.M.length===2&&SG.z>=1&&Number.isInteger(SG.z));T.ok('both run',await T.until(()=>SG.fr&&SG.fr[0]>1&&SG.fr[1]>1,4000));T.key(' ');T.ok('pause',!SG.play);
 SG.t=0;stageDraw();const W=SE.cv.width,z=SG.z,X=Math.round((W-(80*z+8*z))/2),fl=SE.cv.height-Math.max(16,Math.round((SE.cv.height-60*z)/2)),px=(x,y)=>[...SE.cv.getContext('2d').getImageData(x,y,1,1).data];T.ok('feet on one line, exact colours',px(X+10*z,fl-5*z).join()==='200,60,60,255'&&px(X+48*z+10*z,fl-5*z).join()==='200,60,60,255',[px(X+10*z,fl-5*z)]);
 T.click('#stmode [data-m="chain"]');T.ok('joins are measured',SG.joins.length===2&&SG.joins.every(j=>j.n===96&&!j.jump),SG.joins);T.ok('and shown',/runs on, 96 px/.test(SE.list.textContent),SE.list.textContent);SG.t=SG.M[0].M.total-20;SG.play=true;SG.last=0;stageKick();T.ok('goes on to the next',await T.until(()=>SG.i===1,3000));
 await moreApi('chain.set',{name:'loop',items:SG.keys});T.ok('chain saved',MORE.s.chains[0].items.length===2);stageDo('rnd');T.ok('shuffle puts idle in between',SG.rnd&&SG.order.map(i=>SG.M[i].a.name).join()==='idle,wave',SG.order);await setScene('c:#4f8a3c');stageDraw();T.ok('flat background',px(2,2).join()==='79,138,60,255');const cl=await api('/api/more/clips',{});SG.scenes=cl.scenes;await setScene('p:meadow.png');stageDraw();T.ok('picture background',px(2,SE.cv.height-3).join()==='10,90,40,255',px(2,SE.cv.height-3));await setScene('c:theme');
 T.key('Escape');T.ok('closed',SE.root.hidden&&!MORE.quiet);const cm=n=>[...document.querySelectorAll('#alist .card')].find(c=>c._a.name===n).querySelector('.mrow .dots');cm('wave').click();T.btn('#pickmenu','Add to play').click();T.ok('picked',!pickBar.hidden&&/1 picked/.test(pickBar.textContent));T.btn(pickBar,'Clear').click();
 setView('set');await T.wait(500);const sw=document.querySelector('#xcard .gsw2');sw.click();T.ok('sound switch',XS.sound&&store.get('sound')==='1');sw.click();
 T.btn('#xcard2','Change').click();const ins=document.querySelectorAll('.oamodal .chrow input');ins[0].value='Rob';ins[1].value='idle*';T.btn('.oamodal .oabtns','Save').click();T.ok('a character without code',await T.until(()=>last.chars.includes('Rob')&&T.anim('idle').char==='Rob',8000),last.chars);
 T.btn('#xcard2','Look').click();T.ok('files of a backup',await T.until(()=>/tools\/build\.py/.test(T.text('.oamodal'))));T.click([...document.querySelectorAll('.oamodal .ovrow')].find(b=>/build\.py/.test(b.textContent)));T.ok('one file back, as a copy',await T.until(async()=>(await T.file('exports/restored/build.py')).text==="print('old')"));T.key('Escape');
"""

GROUPS["look"] = r"""
 /* times: kept as 24-hour text, shown as AM/PM, everywhere */
 for(const[a,b]of[['00:00','12:00 AM'],['00:05','12:05 AM'],['09:22','9:22 AM'],['11:59','11:59 AM'],['12:00','12:00 PM'],['13:07','1:07 PM'],['23:59','11:59 PM'],['2026-12-22 13:07','2026-12-22 1:07 PM'],['before the beta of 2026-12-22 00:00','before the beta of 2026-12-22 12:00 AM'],['no time','no time'],['',''],[null,'']])T.ok('time '+a,ampm(a)===b,ampm(a));
 {const now=new Date(),near=[0,1,2,3].map(m=>{const d=new Date(now-m*6e4);return`Updated ${d.getHours()%12||12}:${String(d.getMinutes()).padStart(2,'0')} ${d.getHours()<12?'AM':'PM'}`});T.ok('Updated is the clock of this PC',near.includes(T.text('#upd')),[T.text('#upd'),near[0]]);
  T.ok('what is stored keeps its form',/^\d\d:\d\d$/.test(last.time)&&/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(last.animations[0].date),[last.time,last.animations[0].date]);
  const bad=()=>{const out=[],w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode())if(!/SCRIPT|STYLE/.test(n.parentNode.nodeName)&&/(^|[^\d:.])\d\d?:[0-5]\d(?!\d| [AP]M)/.test(n.data))out.push(n.data.trim().slice(0,90));for(const e of document.querySelectorAll('[title]'))if(/(^|[ T])\d\d?:[0-5]\d(?!\d| [AP]M)/.test(e.title))out.push('title: '+e.title.slice(0,90));return out};
  const has=()=>(document.body.textContent.match(/\d:\d\d [AP]M/g)||[]).length,seen=(n,min)=>T.ok('AM/PM: '+n,!bad().length&&has()>=min,[has(),bad()]);
  seen('page',1);MORE.s.log=[{t:'2026-12-22 13:07',k:'render',text:'wave: new render'}];MORE.s.builds=[{anim:'wave',state:'building',text:'',since:'2026-12-22 13:07'}];
  $('#oatodo').click();await T.wait(80);const tab=x=>T.btn('.oamodal .ovtabs',x).click();seen('waiting',2);tab('Activity');seen('activity',2);tab('The set');seen('the set',2);tab('Storage');await T.wait(400);seen('storage',1);T.key('Escape');await T.wait(100);
  const v={id:'x',date:'2026-12-22 13:07',label:'before the beta of 2026-12-22 00:00',good:true,current:true,files:1};renderVers({...last,versions:[v,{...v,id:'y',current:false}]});renderBackups({...last,backups:{...(last.backups||{}),backups:[{name:'a.zip',at:'2026-12-22 13:07',size:5}]}});seen('versions and backups',4);render(last);
  await T.open('wave');for(const x of['checks','cols','notes'])try{RW.tab=x;rvHead();rvPane();T.ok('AM/PM: Review '+x,!bad().length,bad())}catch(e){T.ok('AM/PM: Review '+x,false,e.message)}
  document.querySelector('[data-rv="round"]').click();await T.wait(60);seen('list of rounds',2);T.key('Escape');T.key('Escape');await T.wait(60)}

 /* an old round whose file keeps one frame for equal neighbours, while its sheet counts them all */
 await T.open('wave');const ov=RW.a.versions[0];ov.lazy=true;ov.pdurs=[...Array(ov.frames+3)].map(()=>80);ov.punit=80;RVC.clear();RW.cmp=ov.key;RW.mode='side';rvOther();T.ok('an old round with merged frames opens',await T.until(()=>RW.B&&RW.B.m.id===ov.id,6000),T.text('.toasts'));
 const keep=ov.id;RW.B=null;ov.id='nothing';RVC.clear();RW.cmp=ov.key;RW.mode='slide';rvOther();T.ok('a round that cannot be opened ends the comparing',await T.until(()=>RW.mode==='one'&&RW.cmp==null&&!/Opening/.test(RW.label||''),6000),[RW.mode,RW.cmp,RW.label]);ov.id=keep;T.key('Escape');
 const tc=document.createElement('textarea');tc.placeholder='x';document.body.append(tc);T.ok('hints use the muted text colour',getComputedStyle(tc,'::placeholder').color===getComputedStyle(h('span',{class:'mute'})).color||getComputedStyle(tc,'::placeholder').color!=='rgb(117, 117, 117)',getComputedStyle(tc,'::placeholder').color);tc.remove();
 openStage([akey(T.anim('wave')),akey(T.anim('idle'))]);await T.until(()=>SG.M.length===2);SG.mode='mix';SG.play=false;SG.M=[...Array(9)].map((_,i)=>SG.M[i%2]);SE.st.style.width=SE.st.style.maxWidth='240px';SE.st.style.height=SE.st.style.maxHeight='420px';SG.auto=true;await T.wait(120);stageFit();stageDraw();
 {const b=stageRows(SG.z);T.ok('the Stage puts them in rows, none cut off',b.rows.length>1&&b.rows.flat().length===9&&b.w<=SE.cv.width&&b.h<=SE.cv.height,[b.rows.map(r=>r.length),b.w,b.h,SE.cv.width,SE.cv.height,SG.z]);SE.st.style.height=SE.st.style.maxHeight='70px';await T.wait(120);SG.auto=true;stageFit();stageDraw();T.ok('too tall: it starts at the top',SG.py===Math.ceil((stageRows(SG.z).h-SE.cv.height)/2)&&SG.py>0,[SG.py,SG.z,SE.cv.height]);SG.z=9;stageDraw();T.ok('larger than the Stage: it can be dragged',SE.st.style.cursor==='grab');SG.px=99999;stageDraw();T.ok('not dragged out of sight',SG.px===Math.max(0,Math.ceil((stageRows(9).w-SE.cv.width)/2)),SG.px)}
 SE.st.style.cssText='';stageClose();
 setView('anims');await T.wait(150);{const g=document.querySelector('.view.on .card.anim .stage'),b=g.querySelector('.mbox');const w=g.style.width;g.style.boxSizing='border-box';g.style.width=(b.offsetWidth+60)+'px';fitCards();T.ok('room enough: the full padding',g.className==='stage',g.className);g.style.width=(b.offsetWidth+22)+'px';fitCards();fitCards();T.ok('no scrollbar for a few pixels',g.classList.contains('snug')&&!g.classList.contains('pan')&&g.scrollWidth<=g.clientWidth,[g.scrollWidth,g.clientWidth,b.offsetWidth,g.className]);g.style.width=(b.offsetWidth+60)+'px';fitCards();T.ok('the padding comes back',g.className==='stage',g.className);g.style.width=(b.offsetWidth+6)+'px';fitCards();T.ok('it scrolls when it is really wider',!g.classList.contains('snug')&&g.classList.contains('pan'),g.className);g.style.width=w;fitCards()}

 await T.open('wave');RW.draft='half a thought';RW.why.add('gap');RW.box=[1,2,3,4];rvClose();await T.open('idle');T.ok('no draft on another animation',!RW.draft);await T.open('wave');T.ok('a half-typed note is kept',RW.draft==='half a thought'&&RW.why.has('gap')&&RW.box.join()==='1,2,3,4');RW.draft='';RW.why.clear();RW.box=null;T.key('Escape');
 CHOICE.set(T.anim('wave').id,{ver:'prev'});jumpNote({anim:akey(T.anim('wave')),ms0:MORE.s?500:0});T.ok('a note opens the current round at its frame',await T.until(()=>RW.on&&RW.A&&!RW.ver&&RW.f===frameAt(RW.A,501),3000),[RW.ver,RW.f]);T.key('Escape');CHOICE.delete(T.anim('wave').id);
 RW.queue=null;rvOpen(T.anim('idle'),{queue:[akey(T.anim('idle')),'gone/gone',akey(T.anim('bad'))]});await T.until(()=>RW.A);rvStep(1);T.ok('the queue skips one that is gone',RW.on&&RW.a.name==='bad');T.key('Escape');
 const rows=s=>{const y=[...document.querySelector(s).children].map(e=>e.getBoundingClientRect()).filter(r=>r.width).map(r=>Math.round((r.top+r.bottom)/2));return y.filter((v,i)=>!y.slice(0,i).some(w=>Math.abs(w-v)<9)).length},line=s=>getComputedStyle(document.querySelector(s)).outlineStyle;
 setView('anims');await T.wait(400);const c=document.querySelector('#v-anims .ctrls.stay').getBoundingClientRect(),t=[...document.querySelectorAll('#v-anims .titlerow>*')].map(e=>e.getBoundingClientRect()).filter(r=>r.width);T.ok('controls beside the title, never on it',t.every(r=>r.right<=c.left+1||r.top>=c.bottom||r.bottom<=c.top),[c.left,t.map(r=>r.right)]);
 await T.open('wave');T.ok('no outline on the canvas',line('#rv canvas.main')==='none');T.ok('bottom bar on one line',innerWidth<1490||rows('.rvbot .ctl')===1,[innerWidth,rows('.rvbot .ctl')]);const z=Math.min(RVE.main.width/RW.A.w,RVE.main.height/RW.A.h);T.ok('the first fit fits',RW.z===Math.floor(z),[RW.z,z]);
 const g=[...document.querySelectorAll('.rvgo .mbtn')].map(b=>Math.round(b.getBoundingClientRect().top));T.ok('approve, reject and next together',new Set(g).size===1,g);RVE.rv.style.right='500px';await T.wait(150);T.ok('zoom number follows the window',RVE.q('.zr').textContent.startsWith(String(+(RW.z/dpr()).toFixed(2))),[RW.z,RVE.q('.zr').textContent]);RVE.rv.style.right='';T.key('Escape');
 overview('set');await T.wait(80);T.ok('no outline in a window',line('.oambody')==='none');T.key('Escape');await openStage(defaultSet());T.ok('no outline on the stage',line('#st .rvstage')==='none');stageClose();
 const w=()=>document.querySelector('#alist .stage').getBoundingClientRect().height,a=w();setCompact(true);await T.wait(600);T.ok('small cards are smaller',w()<a*.75,[a,w()]);setCompact(false);T.ok('sizes in GB',kb(3*1073741824)==='3.0 GB');
"""


GROUPS["always"] = r"""
 const b=document.querySelector('#oarv'),names=()=>[...document.querySelectorAll('#alist .card')].map(e=>e._a.name),ready=n=>T.until(()=>RW.on&&RW.a.name===n&&(RW.A||RW.msg));localStorage.removeItem('pah-rvlast');
 T.ok('Review stands in the tabs',b&&b.closest('#tabs')&&b.offsetWidth>30&&b.textContent==='Review');setView('anims');await T.wait(300);
 T.ok('every card has it',document.querySelectorAll('#alist .rvopen').length===names().length&&names().length===5,names());
 b.focus();b.click();T.ok('first time: the first of the list',await ready(names()[0]),RW.a&&RW.a.name);T.ok('just looking',!RW.queue);T.ok('its place in the list',T.text('#rv .qn')===`1 of ${names().length}`,T.text('#rv .qn'));
 const order=names(),seen=[RW.a.name];for(let i=1;i<order.length;i++){T.key(i%2?']':'PageDown');await T.until(()=>RW.a.name!==seen[seen.length-1]);seen.push(RW.a.name)}T.ok('next follows the menus',seen.join()===order.join(),[seen,order]);
 T.key(']');T.ok('and starts over',RW.a.name===order[0]);T.key('[');T.ok('back at the end',RW.a.name===order[order.length-1]);T.key('PageUp');T.ok('Page Up goes back',RW.a.name===order[order.length-2]);T.click('[data-rv="next"]');T.ok('the button too',RW.a.name===order[order.length-1]);
 document.dispatchEvent(new KeyboardEvent('keydown',{key:']',repeat:true,bubbles:true}));T.ok('a held key does not race',RW.a.name===order[order.length-1]);
 await T.open('idle');T.key(' ');const f=RW.f;T.key('ArrowRight');T.ok('frame stepping as before',RW.a.name==='idle'&&RW.f===(f+1)%12);T.key('Escape');T.ok('closed at once',RVE.rv.hidden);T.ok('focus where it came from',document.activeElement===b);
 b.click();T.ok('again: the last one looked at',await ready('idle'));T.key('Escape');setView('tests');await T.wait(100);T.key('5',{altKey:true});T.ok('Alt+5',await ready('idle'));T.key('Escape');T.ok('back where it was',document.querySelector('.view.on').id==='v-tests');
 T.key('5',{altKey:true});await ready('idle');T.key('1',{altKey:true});T.ok('Alt+1 leaves it',!RW.on);
 setChar('Second one');await T.wait(500);b.click();T.ok('another character: its first one',await ready('walk'),RW.a.name);T.ok('counts only this character',/^1 of 2$/.test(T.text('#rv .qn')),T.text('#rv .qn'));T.key('Escape');setChar('');await T.wait(500);
 const card=[...document.querySelectorAll('#alist .card')].find(e=>e._a.name==='run');card.querySelector('.rvopen').focus();card.querySelector('.rvopen').click();await ready('run');T.key('Escape');T.ok('from a card: back to the card',document.activeElement===card.querySelector('.rvopen'));
 T.key('k',{ctrlKey:true,shiftKey:true});const q=document.querySelector('.oamodal .oain');q.value='run';q.dispatchEvent(new Event('input'));T.ok('the command list has every one',/^run/.test(T.text('.oalist .ovrow')),T.text('.oalist'));T.key('Escape');
 /* a mark never by accident */
 await T.open('wave');T.key('a');await T.wait(250);T.ok('A once does nothing',!markOf(T.anim('wave'))&&/Press A again/.test(T.text('.toasts,#toasts')||document.body.textContent));T.key('r');await T.wait(250);T.ok('nor another key after it',!markOf(T.anim('wave')));T.key(']');await T.wait(100);T.key('r');await T.wait(250);T.ok('nor on another animation',!markOf(RW.a)&&!markOf(T.anim('wave')));
 await T.open('wave');T.click('[data-rv="yes"]');T.ok('the button is one click',await T.until(()=>markOf(T.anim('wave'))==='approved'));await T.wait(200);T.ok('and stays on it',RW.a.name==='wave'&&!RW.queue);{const y=document.querySelector('[data-rv="yes"]');y.focus();document.querySelector('.rvtabs button,#rvtabs button').dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));T.ok('after a mouse click the keys belong to the picture',document.activeElement===RVE.main)}T.key('Escape');
 for(const a of MORE.all)if(!markOf(a))await moreApi('mark',{anim:akey(a),v:a.v,mark:'approved'});await T.until(()=>!queueOf().length);b.click();T.ok('opens with nothing left to judge',await ready('wave'));T.ok('no judge button then',document.querySelector('[data-rv="judge"]').hidden);T.key('Escape');
"""

GROUPS["pick"] = r"""
 setView('anims');await T.wait(300);const names=()=>[...document.querySelectorAll('#alist .card')].map(e=>e._a.name),rows=()=>[...document.querySelectorAll('#rvplist .ovrow')],rn=()=>PK.hits.filter(x=>!x.a.none).map(x=>x.a.name),inp=(v)=>{PK.q.value=v;PK.q.dispatchEvent(new Event('input'))},menu=t=>T.click([...document.querySelectorAll('#pickmenu button,#charmenu button')].find(b=>b.textContent.trim().startsWith(t)));
 await moreApi('mark',{anim:akey(T.anim('wave')),v:T.anim('wave').v,mark:'approved'});await moreApi('mark',{anim:akey(T.anim('run')),v:T.anim('run').v,mark:'rejected'});await T.until(()=>markOf(T.anim('run')));
 await T.open('wave');const nb=document.querySelector('#rv .rvname');T.ok('the name is a button',nb.textContent==='wave');nb.click();T.ok('the list opens',!!PK&&document.activeElement===PK.q&&nb.getAttribute('aria-expanded')==='true');
 T.ok('same animations, same order as the cards',rn().join()===names().join(),[rn(),names()]);const row=n=>rows().find(r=>r.textContent.startsWith(n));
 T.ok('approved is said',/approved/.test(row('wave').textContent)&&/3 rounds/.test(row('wave').textContent)&&/open now/.test(row('wave').textContent),row('wave').textContent);T.ok('rejected is said',/rejected/.test(row('run').textContent)&&/1 round\b/.test(row('run').textContent),row('run').textContent);T.ok('a running build is said',/building/.test(row('idle').textContent)&&/build failed/.test(row('bad').textContent));
 T.ok('times in AM/PM',rows().filter(r=>/\d:\d\d [AP]M/.test(r.textContent)).length>=5);T.ok('what has no frames yet',/jump/.test(T.text('#rvplist'))&&/fall/.test(T.text('#rvplist'))&&/torn/.test(T.text('#rvplist')),T.text('#rvplist'));
 row('run').click();T.ok('a rejected one opens',await T.until(()=>RW.a.name==='run'&&RW.A));T.ok('list closed, name shown',!PK&&nb.textContent==='run'&&document.activeElement===RVE.main);
 T.key('/');T.ok('/ opens it',!!PK);inp('wal');T.ok('search',rn().join()==='walk',rn());PK.q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));T.ok('Enter takes the first',await T.until(()=>RW.a.name==='walk'&&RW.A));T.ok('the menus keep their own search',!XS.q&&names().length===5,[XS.q,names()]);
 T.key('f',{ctrlKey:true});T.ok('Ctrl+F too',!!PK);const c0=PK.cur;T.key('ArrowDown');T.ok('arrows move in the list',PK.cur===(c0+1)%PK.hits.length&&RW.a.name==='walk');T.key(' ');T.key('a');await T.wait(60);T.ok('typing judges nothing',!markOf(T.anim('walk')));inp('zzz');T.ok('nothing found, in words',/No animation here matches/.test(T.text('#rvplist')));T.key('Escape');T.ok('Esc empties the search first',!!PK&&!PK.q.value);T.key('Escape');T.ok('then closes the list',!PK&&RW.on);
 /* tests */
 T.key('/');T.btn('#rvpick .seg2','Testing').click();T.ok('tests with their folders',PK.hits.length===3&&[...document.querySelectorAll('#rvplist .sect')].map(e=>e.textContent).join()==='output/lab-hands/,output/lab-hair/',T.text('#rvplist'));const tn=rn();rows()[0].click();T.ok('a test opens',await T.until(()=>RW.a.test&&RW.A));T.key(']');T.ok('next stays with the tests',RW.a.test&&RW.a.name===tn[1]);T.key('/');T.ok('the list opens on Testing',PK.kind==='tests');T.key('Escape');
 /* the character: one choice for both places */
 await T.open('wave');const cbt=document.querySelector('#rv .charbtn');T.ok('character button',!cbt.hidden&&/All animations/.test(cbt.textContent));cbt.click();T.ok('the same menu',document.querySelectorAll('#charmenu button').length===3);menu('Second one');T.ok('goes to that character',await T.until(()=>RW.a.name==='walk'&&RW.A),RW.a.name);T.ok('the menus follow',names().join()==='walk,run'&&T.text('#charlab')==='Second one'&&store.get('char')==='Second one',names());T.ok('button says it',/Second one/.test(cbt.textContent)&&document.activeElement===cbt);
 T.key(']');T.key(']');T.ok('next stays with the character',RW.a.name==='walk');nb.click();T.ok('so does the list',rn().join()==='walk,run',rn());cbt.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));cbt.click();T.ok('one menu at a time',!PK&&!!document.querySelector('#charmenu'));menu('All animations');await T.wait(60);T.ok('all animations: stays on this one',RW.a.name==='walk'&&names().length===5);cbt.click();T.key('Escape');T.ok('Esc closes only the menu',!document.querySelector('#charmenu')&&RW.on);
 /* order and put away: shared too */
 nb.click();const vb=document.querySelector('#rvpick .vbtn');vb.click();menu('By name');T.ok('order by name',!!PK&&rn().join()===[...rn()].sort().join()&&rn().join()===names().join(),[rn(),names()]);T.ok('one saved choice',store.get('sort')==='name');await moreApi('archive',{anim:akey(T.anim('bad')),on:true}).catch(async()=>{MORE.s.archive.push(akey(T.anim('bad')));render(last)});await T.until(()=>!rn().includes('bad'));T.ok('put away: not in the list',!rn().includes('bad')&&!names().includes('bad'));vb.click();menu('Show put away');T.ok('shown again, and said',await T.until(()=>rn().includes('bad'))&&/put away/.test(rows().find(r=>r.textContent.startsWith('bad')).textContent));document.querySelector('.rvstage').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));T.ok('a click beside it closes it',!PK);T.key('Escape');
"""

GROUPS["run"] = r"""
 setView('anims');await T.wait(300);const jb=()=>document.querySelector('[data-rv="judge"]'),qn=()=>T.text('#rv .qn'),mk=n=>markOf(T.anim(n)),at=(n)=>T.until(()=>RW.on&&RW.a.name===n&&RW.A),calm=()=>T.wait(450),names=()=>[...document.querySelectorAll('#alist .card')].map(e=>e._a.name);
 await T.open('idle');T.ok('says how many are left',jb().textContent==='Judge 5'&&!jb().hidden,jb().textContent);const q=queueOf().map(k=>MORE.all.find(a=>akey(a)===k).name);T.ok('the order of the menus, no tests',q.join()===names().join(),[q,names()]);
 jb().click();T.ok('starts with the one shown',RW.queue&&RW.a.name==='idle'&&/5 left to judge/.test(qn())&&jb().textContent==='Stop judging',qn());const o=RW.queue.map(k=>k.split('/').pop());
 T.key(']');await T.until(()=>RW.a.name!=='idle'&&RW.A);const n1=RW.a.name;T.ok('Next passes it over, judges nothing',!mk('idle')&&/5 left/.test(qn()),qn());T.key('[');T.ok('back to it',await at('idle'));T.ok('still five',/5 left/.test(qn()));
 T.key('a');T.ok('while judging one press is enough',await T.until(()=>mk('idle')==='approved'));T.ok('and goes on',await at(n1),RW.a.name);T.ok('four left',/4 left/.test(qn()),qn());T.key('a');T.key('a');await T.wait(150);T.ok('a double press does not judge the next',!mk(n1));await calm();
 T.click('[data-rv="no"]');T.ok('the button judges too',await T.until(()=>mk(n1)==='rejected'));await T.until(()=>RW.a.name!==n1&&RW.A);await calm();T.ok('three left',/3 left/.test(qn()),qn());
 /* an old round, the list and the character in the middle of a run */
 await T.until(()=>MORE.s);{const w=RW.queue.find(k=>/wave$/.test(k));if(w){MORE.choose(T.anim('wave'));await at('wave');T.ok('picking one that is left keeps the run',!!RW.queue&&/3 left/.test(qn()));RW.ver='prev2';await rvLoad({keepTime:true});await T.wait(100);T.key('r');await T.wait(300);T.ok('a mark on an old round stays here',RW.a.name==='wave'&&/3 left/.test(qn())&&!mk('wave'),[RW.a.name,qn(),mk('wave')])}}
 /* what is judged goes away while a note is typed; a new render comes between two presses */
 {if(!RW.queue)reviewQueue();const n=RW.a.name,keep=last,K=akey(RW.a),nq=RW.queue.length;await T.until(()=>RW.A);RW.ver='';RW.tab='notes';rvHead();rvPane();RVE.pane.querySelector('textarea').focus();const cut=b=>{last={...keep,broken:b,animations:keep.animations.filter(a=>a.name!==n)};render(last)};
  cut([]);await T.wait(60);T.ok('gone in a run: no jump to another one',!!RW.queue&&RW.a.none==='gone'&&RW.a.name===n,[RW.a.name,RW.a.none]);T.key('a');cut([K]);await T.wait(60);T.ok('there but torn: not called gone',/cannot be read/.test(T.text('.rvmsg')),T.text('.rvmsg'));
  last=keep;render(keep);await T.until(()=>RW.a.name===n&&RW.A);T.ok('back: the run goes on',!!RW.queue&&RW.queue.length===nq,[RW.queue,nq]);await calm();T.key('a');await T.wait(200);T.ok('and one press does not judge it',!mk(n)&&RW.a.name===n);T.key('Escape');await T.open('bad');const was=mk('bad');T.key('r');RW.a={...RW.a,v:'older'};RW.A.m={...RW.A.m,v:'older'};rvStore();await T.until(()=>RW.A.m.v===RW.a.v);await calm();T.key('r');await T.wait(250);T.ok('a new render needs its own two presses',mk('bad')===was,[was,mk('bad')]);await T.open('idle');if(queueOf().length)jb().click()}
 setChar('Second one');await T.until(()=>/walk|run/.test(RW.a.name)&&RW.A);const left2=queueOf().length;T.ok('another character: only its own',!!RW.queue&&RW.queue.length===left2&&left2>0&&left2<=2&&RW.queue.every(k=>/^second/.test(k)),RW.queue);
 for(let i=0;i<3&&RW.queue;i++){await calm();const n=RW.a.name;T.key('a');await T.until(()=>!RW.queue||RW.a.name!==n&&RW.A)}T.ok('done: stays open, just looking',RW.on&&!RW.queue&&/All judged/.test(document.body.textContent)&&jb().hidden);
 setChar('');await T.wait(100);T.ok('the others are still left',!jb().hidden&&/Judge \d/.test(jb().textContent),jb().textContent);T.key('Escape');
 /* from a menu it closes at the end, as before */
 reviewQueue();await T.until(()=>RW.on&&RW.A);const n0=RW.queue.length;for(let i=0;i<n0;i++){if(i===n0-1){T.key(']');await T.wait(60);T.ok('the last one cannot be passed over',RW.on&&RW.queue.length===1&&/last one left/.test(document.body.textContent))}await calm();const n=RW.a.name;T.key('a');await T.until(()=>!RW.on||RW.a.name!==n&&RW.A)}T.ok('all judged: back to the cards',!RW.on);reviewQueue();await T.wait(60);T.ok('nothing left, in words',!RW.on&&/Nothing to judge/.test(document.body.textContent));
 await calm();await T.open('wave');T.key('a');T.key('a');await T.until(()=>!mk('wave'));jb().click();T.ok('one can be judged again',!!RW.queue&&/1 left/.test(qn()),[qn(),mk('wave'),queueOf(),RW.queue]);jb().click();T.ok('Stop judging: stays here',!RW.queue&&RW.on&&/ of /.test(qn()),qn());T.key('Escape');
"""

GROUPS["kinds"] = r"""
 const msg=()=>T.text('#rv .rvmsg'),pane=()=>RVE.pane.textContent,tab=async t=>{T.click(`.rvtabs [data-tab="${t}"], #rv [data-tab="${t}"]`);await T.wait(60)},bot=()=>document.querySelector('.rvbot').inert;
 const f=document.createElement('iframe');let d;f.style.cssText='position:fixed;left:0;top:0;height:560px;visibility:hidden';f.src=location.href;document.body.append(f);await T.until(()=>{d=f.contentDocument;return d&&d.querySelector('#oatodo')&&d.querySelector('#na')&&d.querySelector('#na').textContent&&/Updated/.test(d.querySelector('#upd').textContent)});
 for(const w of [820,880,961,1000,1001,1100,1201,1240,1261,1440]){f.style.width=w+'px';await T.wait(150);
  const es=[...d.querySelectorAll('.top .brand,.top #proj,#tabs button,.tright>*')].map(e=>{let r=e.getBoundingClientRect();const v=e.closest('#tabs');if(v){const b=v.getBoundingClientRect(),left=Math.max(r.left,b.left),right=Math.min(r.right,b.right);r={left,right,width:Math.max(0,right-left)}}return{e,r}}).filter(x=>x.r.width),bad=[];for(let i=0;i<es.length;i++){if(es[i].r.right>w)bad.push([es[i].e.id,'out']);for(let j=i+1;j<es.length;j++){const o=Math.min(es[i].r.right,es[j].r.right)-Math.max(es[i].r.left,es[j].r.left);if(o>.5)bad.push([es[i].e.id||es[i].e.textContent,es[j].e.id||es[j].e.textContent,Math.round(o)])}}const p=d.querySelector('#proj');
  T.ok(`the top bar fits at ${w}`,!bad.length&&p.scrollWidth<=p.clientWidth+1,[bad,'name',p.clientWidth,p.scrollWidth,'left',Math.round(d.querySelector('.tleft').getBoundingClientRect().width),'tabs',Math.round(d.querySelector('#tabs').getBoundingClientRect().width),'right',es.filter(x=>x.e.closest('.tright')).map(x=>Math.round(x.r.width))])}f.remove();
 await T.open('run');await T.until(()=>RW.info);await tab('round');T.ok('one round, in words',/first round/.test(pane()),pane());T.ok('no phases, in words',/marked no phases/.test(pane()));{const seen=[...document.querySelectorAll('#rv [hidden]')].filter(e=>e.offsetWidth).map(e=>e.className||e.id);T.ok('nothing to compare with',document.querySelector('[data-rv="cmp"]').hidden&&document.querySelector('#rvmode').hidden);T.ok('what is hidden does not show',!seen.length,seen)}await tab('checks');T.ok('no checks of the build, in words',/no checks of its own/.test(pane()),pane());await tab('notes');T.ok('no notes: the form is there',!!RVE.pane.querySelector('textarea'));
 await T.open('idle');T.ok('a running build is named at the top',/building/.test(T.text('#rv .rvst')));await tab('round');T.ok('and in Round',/new round is being built/.test(pane())&&/frame 3 of 12/.test(pane())&&/[AP]M/.test(pane()),pane());
 await T.open('bad');T.ok('a failed build too',/build failed/.test(T.text('#rv .rvst')));T.ok('with why',/last build failed/.test(pane())&&/the arm is missing/.test(pane()),pane());await T.open('wave');T.ok('no tag without a build',document.querySelector('#rv .rvst').hidden);
 await T.open('run',{part:'Cape'}).catch(()=>{});RW.part='Cape';rvLoad({});T.ok('a part that is only a video',await T.until(()=>RW.msg)&&/This part has no/.test(msg())&&!document.querySelector('[data-rv="part"]').hidden,msg());RW.part='';rvLoad({});await T.until(()=>RW.A);
 const C=T.anim('walk'),cl=C.links,cv=C.video;C.links=[{name:'walk.mp4',id:'x'}];C.video={mp4:T.anim('run').parts[0].video.mp4,webm:null};rvOpen(C);T.ok('only a video: opens and says so',await T.until(()=>RW.msg)&&RW.on&&/Only a video/.test(msg())&&!!document.querySelector('.rvmsg video'),msg());T.ok('the player is off',bot());T.key('ArrowRight');T.key(' ');T.key('b');T.key('x');T.key('+');T.key('f');T.key('Enter');T.ok('keys do no harm',RW.on&&/Only a video/.test(msg()));for(const t of['checks','cols','round','notes'])await tab(t);T.ok('every tab in words',/no frames/.test(pane()),pane());T.click('[data-rv="yes"]');T.ok('it can be judged',await T.until(()=>markOf(T.anim('walk'))==='approved'));T.ok('still there after it',/Only a video/.test(msg()),msg());C.links=cl;C.video=cv;
 T.key(']');T.ok('and left again',await T.until(()=>RW.a.name!=='walk'&&RW.A)&&!RW.msg&&!bot()&&document.querySelector('.rvmsg').hidden);
 const pick=async n=>{T.key('/');T.click(PK.hits.find(x=>x.a.name===n||(x.a.name||'').endsWith('/'+n)).el);await T.until(()=>RW.msg);return msg()};
 let m=await pick('jump');T.ok('being built, nothing finished',/jump is being built/.test(m)&&/frame 1 of 20/.test(m),m);T.ok('it cannot be judged',document.querySelector('[data-rv="yes"]').disabled);T.key('a');T.key('a');T.key('n');T.key('Home');T.ok('keys do no harm there',RW.on&&!!RW.msg);m=await pick('fall');T.ok('failed, nothing finished',/build of fall failed/.test(m)&&/no drawing/.test(m),m);m=await pick('torn');T.ok('a torn file',/cannot be read/.test(m),m);
 T.key('[');T.ok('from there on to a real one',await T.until(()=>!RW.a.none&&(RW.A||RW.msg)));
 /* the build that is watched gets done; a file that goes away and comes back; frames that do not open */
 await pick('jump');RW.a.name='idle';render(last);T.ok('opens by itself when it is there',await T.until(()=>!RW.a.none&&RW.a.name==='idle'&&RW.A));
 await T.open('wave');const all=MORE.all,keep=last;render({...last,animations:last.animations.filter(a=>a.name!=='wave')});T.ok('gone from output: says so, stays open',await T.until(()=>/wave is gone/.test(msg()))&&RW.on,msg());render(keep);T.ok('back when it is back',await T.until(()=>RW.a.name==='wave'&&RW.A&&!RW.msg));
 await T.open('run');const id=RW.a.id;RVC.clear();RW.a.id='nothing';rvLoad({});T.ok('frames that do not open: says so, stays open',await T.until(()=>/could not be opened/.test(msg()))&&RW.on,msg());RW.a.id=id;rvLoad({});T.ok('and opens again',await T.until(()=>RW.A&&!RW.msg));T.key('Escape');T.ok('Back always works',!RW.on);
"""

GROUPS["empty"] = r"""
 T.ok('no animations here',!MORE.all.length);T.click('#oarv');await T.wait(100);T.ok('Review opens all the same',RW.on&&!RVE.rv.hidden&&/No finished animation yet/.test(T.text('.rvmsg')),T.text('.rvmsg'));T.ok('nothing to press by mistake',document.querySelector('[data-rv="yes"]').disabled&&document.querySelector('[data-rv="next"]').disabled&&document.querySelector('[data-rv="judge"]').hidden);
 for(const k of[' ','a','a','r','ArrowRight',']','[','b','x','+','Enter','n'])T.key(k);T.ok('no key breaks it',RW.on);T.key('/');T.ok('the list says it too',!!PK&&/No finished animation yet/.test(T.text('#rvplist')),T.text('#rvplist'));T.btn('#rvpick .seg2','Testing').click();T.ok('tests too',/No tests/.test(T.text('#rvplist')));T.key('Escape');for(const t of['checks','cols','round','notes']){const e=document.querySelector(`#rv [data-tab="${t}"]`);if(e)e.click()}
 T.key('Escape');T.ok('Back',!RW.on);reviewQueue();T.ok('nothing to judge',!RW.on);
"""

GROUPS["dropping"] = r"""
 if(!MORE.s.check){T.ok('no check in this folder: no dropping',true)}else{
 const c=n=>document.querySelector(`.card.req[data-id="anim-wave:${n}"]`);setView('reqs');await T.until(()=>c(2)&&c(2).querySelector('.xpics'));
 const pic=(name,w,hh,col)=>new Promise(r=>{const k=document.createElement('canvas');k.width=w;k.height=hh;const g=k.getContext('2d');g.fillStyle='#00ff00';g.fillRect(0,0,w,hh);g.fillStyle=col;g.fillRect(10,10,20,30);k.toBlob(b=>r(new File([b],name,{type:'image/png'})),'image/png')});
 const go=(el,type,files)=>{const d=new DataTransfer();files.forEach(f=>d.items.add(f));const e=new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:d});el.dispatchEvent(e);return e};
 const a=await pic('Gemini_1.png',60,80,'#804020'),wide=await pic('Gemini_2.png',90,60,'#804020');
 T.ok('a card takes a drag',go(c(3),'dragover',[a]).defaultPrevented&&c(3).classList.contains('xdrop'));T.ok('beside a card: caught, nothing opens',go(document.body,'drop',[a]).defaultPrevented&&!MODALS.length&&!document.querySelector('.xdrop'));
 go(c(3),'drop',[wide]);const m=()=>document.querySelector('.oamodal');T.ok('asks which is which',m()&&m().querySelector('select').value==='wave-hand.png');T.btn(m(),'Check and file').click();
 T.ok('a wrong shape: the reason, and nothing saved',await T.until(()=>/Not saved: the picture is 90 x 60/.test(m().textContent),25000)&&!(await T.file('source/rejected')).list.includes('wave-hand.png'),m().textContent);T.btn(m(),'Send it back').click();T.ok('sent back when asked',await T.until(()=>/Sent back, kept in/.test(m().textContent)));T.ok('it is in rejected',await T.until(async()=>(await T.file('source/rejected')).list.includes('wave-hand.png')));T.key('Escape');
 T.ok('the card says why',await T.until(()=>/wave-hand\.png was sent back: the picture is 90 x 60/.test(c(3).textContent)),c(3).textContent.slice(0,400));
 const n0=waiting().length;go(c(3),'drop',[a]);T.btn(m(),'Check and file').click();T.ok('a good one is filed',await T.until(()=>/Filed in source/.test(m().textContent)),m().textContent);T.key('Escape');
 T.ok('the card is done',await T.until(()=>{const r=allReqs().find(r=>r.id==='anim-wave:3');return counts(r).all&&!todoReqs().includes(r)}),allReqs().find(r=>r.id==='anim-wave:3').results);T.ok('in source',(await T.file('source')).list.includes('wave-hand.png'));
 go(c(2),'drop',[a,wide]);const s=m().querySelectorAll('select');T.ok('one name, two pictures: the second is left out',s[0].value==='wave-arm-2.png'&&s[1].value==='');s[1].value='wave-arm-2.png';s[1].onchange();T.ok('two for one name is stopped',T.btn(m(),'Check and file').disabled);T.key('Escape');
 go(c(2),'drop',[...Array(5)].map((_,i)=>new File([a],'Gemini_Generated_Image_'+'abcdefghij'.repeat(8)+i+'.png',{type:'image/png'})));{const x=m().querySelector('.xdrows');T.ok('a long file name does not widen the window',x.scrollWidth<=x.clientWidth,[x.scrollWidth,x.clientWidth])}T.key('Escape');
 go(c(2),'drop',[new File(['x'],'a.txt',{type:'text/plain'})]);T.ok('no pictures: a message',!MODALS.length);
 T.ok('nothing written in prompts/',(await T.file('prompts')).list.join()==='anim-wave.md,done');}
"""


def drops(make_project, check):
    """Drawings dropped on a request: what is filed, what is sent back, what can never be written."""
    import base64
    import io
    import json
    import shutil
    import tempfile
    from pathlib import Path
    from PIL import Image
    import pixelhub as hub
    import pixelextra as px
    r = {}
    if not Path(check).is_file():
        return {"no tools/checkcut.py beside this folder: nothing to test": True}

    def ok(n, c, x=None):
        r[n] = True if c else f"FAILED: {x}"
    tmp = Path(tempfile.mkdtemp(prefix="arthub-more-"))
    try:
        root = tmp / "p"
        root.mkdir()
        make_project(root)
        src = root / "source"

        def data(size=(60, 80), col=(120, 60, 30), box=(10, 10, 30, 40), kind="PNG", bg=(0, 255, 0)):
            im, b = Image.new("RGB", size, bg), io.BytesIO()
            im.paste(col, box)
            im.save(b, kind)
            return b.getvalue()

        def do(name, raw, rid="anim-wave:2", **k):
            return px.pm.handle("drop", {"id": rid, "name": name, "data": base64.b64encode(raw).decode(), **k}, root, hub)

        def chip(name):
            return next(x["state"] for g in hub.scan(root, [])["groups"] for q in g["requests"] for x in q["results"] if x["name"] == name)
        md = root / "prompts" / "anim-wave.md"
        md.write_text(md.read_text(encoding="utf-8").replace("Draw the other arm.", "Draw the other arm on flat green."), encoding="utf-8")
        hub.STATE["files"] = {}
        s = hub.scan(root, [])
        ok("the page knows that drawings can be checked", s["more"]["check"] is True)
        before = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}
        good = data()
        st, j = do("wave-arm-2.png", good)
        ok("a good one is filed as it came", st == 200 and j["filed"] and (src / "wave-arm-2.png").read_bytes() == good and chip("wave-arm-2.png") == "saved", (st, j.get("bad"), j.get("error")))
        was = {p for p in root.rglob("*")}
        st, j = do("wave-arm-2.png", good)
        ok("a failed one is not saved before the owner decides", j.get("held") and not j["filed"] and {p for p in root.rglob("*")} == was)
        st, j = do("wave-arm-2.png", good, reject=True)
        ok("the same drawing again is sent back", st == 200 and not j["filed"] and "same picture" in j["bad"][0], j.get("bad"))
        ok("the older rejected one is kept", len([p for p in (src / "rejected").iterdir() if p.name.startswith("wave-arm-2-2")]) == 1, [p.name for p in (src / "rejected").iterdir()])
        ok("a newer rejection shows on the card", chip("wave-arm-2.png") == "rejected")
        st, j = do("wave-arm-2.png", data(box=(12, 20, 40, 60), kind="WEBP"))
        ok("a new one replaces it, as PNG", j.get("filed") and Image.open(src / "wave-arm-2.png").format == "PNG" and chip("wave-arm-2.png") == "saved", j)
        ok("the old one is kept in replaced/", [p.read_bytes() for p in (src / "replaced").iterdir()] == [good])
        for what, raw, word in (("no green", data(bg=(255, 255, 255)), "no green"), ("only green", data(box=(0, 0, 0, 0)), "nothing but green"), ("a wrong shape", data(size=(80, 60)), "80 x 60"),
                                ("a copy of an attachment", (src / "ref-a.png").read_bytes(), "ref-a.png")):
            st, j = do("wave-arm-2.png", raw)
            ok(what + " is not filed", st == 200 and not j["filed"] and any(word in x for x in j["bad"]), j.get("bad"))
        st, j = do("wave-arm-2.png", data(size=(80, 60)), force=True)
        ok("the owner can file it anyway", j["filed"] and j["bad"] and Image.open(src / "wave-arm-2.png").size == (80, 60))
        text = (root / ".pixelhub" / "REVIEW.md").read_text(encoding="utf-8")
        ok("a build session reads about it", "`wave-arm-2.png` (anim-wave 2): filed in source/, although the check said no" in text, text[-500:])
        holes = im = data(box=(10, 10, 50, 60))
        with Image.open(io.BytesIO(im)) as q:
            q = q.copy()
            q.paste((60, 160, 60), (16, 16, 36, 36))
            b = io.BytesIO()
            q.save(b, "PNG")
            holes = b.getvalue()
        st, j = do("wave-arm-2.png", holes)
        ok("green in the tee is a note, not a fault", j["filed"] is True and "sheer tee" in " ".join(j["note"]), j.get("bad"))
        md.write_text(md.read_text(encoding="utf-8").replace("**Priority:** needed now", "**Status:** open"), encoding="utf-8")
        hub.scan(root, [])
        for n, (name, raw, rid) in {"another name": ("../x.png", good, "anim-wave:2"), "a name of another card": ("wave-hand.png", good, "anim-wave:2"), "an unknown card": ("wave-arm-2.png", good, "x:1"),
                                    "no picture": ("wave-arm-2.png", b"MZ not a picture", "anim-wave:2"), "a gif": ("wave-arm-2.png", data(kind="GIF"), "anim-wave:2")}.items():
            st, j = do(name, raw, rid)
            ok(n + " is refused", st == 400 and j["error"], (st, j))
        new = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()} - before
        ok("written only in source/ and .pixelhub/", all(x.startswith(("source/wave-arm-2.png", "source/rejected/wave-arm-2", "source/replaced/wave-arm-2", ".pixelhub/")) or "__pycache__" in x for x in new), sorted(new))
        (root / "tools" / "checkcut.py").unlink()
        st, j = do("wave-arm-2.png", good)
        ok("without the check nothing is filed", st == 400 and "checkcut" in j["error"] and hub.scan(root, [])["more"]["check"] is False, (st, j))
        ok("no half files left", not list(src.glob(".*")))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return r


def server(make_project):
    """The server side alone: what goes into files, exact pixels, bad input, a damaged store."""
    import json
    import os
    import shutil
    import sys
    import tempfile
    from pathlib import Path
    import numpy as np
    from PIL import Image, ImageSequence
    import pixelextra as px
    import pixelhub as hub
    import pixelmore as pm
    r, tmp = {}, Path(tempfile.mkdtemp(prefix="arthub-more-"))
    ok = lambda n, c, x="": r.__setitem__(n, True if c else f"FAILED: {x}"[:600])
    try:
        root = tmp / "project"
        root.mkdir()
        make_project(root)
        s = hub.scan(root, [])
        A = {a["name"]: a for a in s["animations"]}
        do = lambda p, **b: pm.handle(p, b, root, hub)
        src = [np.asarray(f) for f, _ in px.frames(root / "output/wave-rig/wave.webp")]
        ms = [t for _, t in px.frames(root / "output/wave-rig/wave.webp")]
        for kind in ("webp", "gif"):
            st, j = do("share", id=A["wave"]["id"], zoom=3, kind=kind)
            fr = px.frames(root / "exports" / j.get("file", "")) if st == 200 else []
            same = len(fr) == len(src) and all((np.asarray(f)[::3, ::3] * (np.asarray(f)[::3, ::3, 3:] > 0) == s_ * (s_[..., 3:] > 0)).all() and f.width == 120 for (f, _), s_ in zip(fr, src))
            ok(f"{kind} copy: exact pixels and times", st == 200 and same and [t for _, t in fr] == ms, (st, j, len(fr), len(src)))
        st, j = do("share", id=A["bad"]["id"], zoom=1, kind="gif")
        ok("a gif with half-clear pixels is refused", st == 400 and "half-clear" in j["error"], j)
        st, j = do("share", id=A["wave"]["id"], zoom=1.5, kind="webp")
        ok("whole zooms only", True if st == 400 else Image.open(root / "exports" / j["file"]).width == 40, j)
        before = sorted(p.name for p in (root / "exports").iterdir())
        do("share", id=A["wave"]["id"], zoom=3, kind="gif")
        ok("nothing is written over", len(list((root / "exports").iterdir())) == len(before) + 1)
        st, j = do("sheet", id=A["wave"]["id"])
        im = np.asarray(Image.open(root / "exports" / j["file"]).convert("RGBA"))
        ok("sprite sheet: every frame in its place", im.shape[:2] == (180, 320) and all((im[i // 8 * 60:i // 8 * 60 + 60, i % 8 * 40:i % 8 * 40 + 40] == f).all() for i, f in enumerate(src)), im.shape)
        ok("sheet has its times", json.loads((root / "exports" / j["file"]).with_suffix(".json").read_text())["duration_ms"] == ms)
        st, j = do("clip", id=A["wave"]["id"], old=A["wave"]["versions"][0]["id"], zoom=1)
        fr = px.frames(root / "exports" / j["file"])
        ok("before and after: this round is on the right", fr[0][0].width == 88 and (np.asarray(fr[5][0])[:, 48:] == src[5]).all() and sum(t for _, t in fr) == sum(ms), [f[0].size for f in fr[:1]])
        ok("reasons out of file names", [px._why(a, b) for a, b in (("wave-arm-4-p54-sleeve-shifted-left", "wave-arm-4"), ("x-20261221-211008", "x"), ("x-alt", "x"), ("x", "x"))] == ["sleeve shifted left", "", "", ""])
        for p, b in (("copy-file", {"id": "../../x"}), ("share", {}), ("backup-get", {"zip": "day1.zip", "name": "nope"}), ("backup-get", {"zip": "../x.zip", "name": "a"}), ("chain.set", {"name": "", "items": []}), ("flag", {"kind": "notes", "anim": "x"}),
                     ("note.add", {"anim": "wave-rig/wave", "a": True, "b": 0, "ms0": 0, "ms1": 0}), ("chars", {"list": "x"}), ("copy-text", {})):
            st, j = do(p, **b)
            ok(f"refused: {p} {b}", st == 400, (st, j))
        ok("unknown request", do("nothing")[0] == 404 and pm.handle("mark", [], root, hub)[0] == 400)
        do("note.add", anim="wave-rig/wave", a=1, b=2, ms0=80, ms1=250, text="x")
        (root / ".pixelhub/feedback.json").write_text("{broken", encoding="utf-8")
        d = pm.load(root)
        ok("a damaged store: the copy from before the last change is used, the file kept aside", d["next"] >= 2 and "damaged" in d["log"][-1]["text"] and pm.load(root)["next"] == d["next"] and any(p.name.startswith("feedback.broken-") for p in (root / ".pixelhub").iterdir()))
        do("note.add", anim="wave-rig/wave", a=1, b=2, ms0=80, ms1=250, text="keep me")
        do("mark", anim="bad-rig/bad", mark="rejected", v=A["bad"]["v"])
        (root / ".pixelhub/feedback.json").write_text("", encoding="utf-8")
        d = pm.load(root)
        ok("notes survive a damaged file", [n["text"] for n in d["notes"]] == ["keep me"], d["notes"])
        nid = d["notes"][0]["id"]
        (root / ".pixelhub/answers.md").write_text(f"{nid}: fixed in prev9\nn77: fixed\n", encoding="utf-8")
        hub.scan(root, [])
        ok("REVIEW.md takes up an answer by itself", "prev9" in (root / ".pixelhub/REVIEW.md").read_text(encoding="utf-8"))
        for f in ("feedback.json", "feedback.bak.json"):
            (root / ".pixelhub" / f).write_text("{", encoding="utf-8")
        ok("an old answer never fits a new note", pm.load(root)["next"] == 78, pm.load(root)["next"])
        big = root / "output/big-rig"
        big.mkdir()
        seq = [f for f, _ in px.frames(root / "output/wave-rig/wave.webp")]
        for n, k in (("big_1x.webp", 1), ("big.webp", 4)):
            z = [px._zoom(f, k) for f in seq]
            z[0].save(big / n, save_all=True, append_images=z[1:], duration=ms, loop=0, lossless=True, exact=True)
        (big / "big_sheet.json").write_text(json.dumps({"frame_w": 40, "frame_h": 60, "frames": len(seq), "columns": 8, "duration_ms": ms}))
        a = next(x for x in hub.scan(root, [])["animations"] if x["name"] == "big")
        four = next(l["id"] for l in a["links"] if l["name"] == "big.webp")
        for i in (a["id"], four):
            st, j = do("share", id=i, zoom=2, kind="webp")
            ok(f"a file saved at 4x is shared at the zoom asked ({'card' if i == a['id'] else 'link'})", st == 200 and a["w"] == 40 and Image.open(root / "exports" / j["file"]).size == (80, 120), (st, j, a["w"]))
        st, j = do("sheet", id=four)
        info = json.loads((root / "exports" / j["file"]).with_suffix(".json").read_text())
        ok("and its sprite sheet is native size", (info["frame_w"], info["frame_h"]) == (40, 60), info)
        do("mark", anim="big-rig/big", mark="approved", v=a["v"])
        with open(big / "big_1x.webp", "ab") as f:
            f.write(b"\0")
        st, j = do("final")
        ok("a render that changed since it was approved is not in the final set", st == 400 and "newer render" in j["error"], (st, j))
        real = __import__("builtins").__import__
        import builtins
        def no(name, *x, **k):
            if name == "pixelreview":
                raise ImportError(name)
            return real(name, *x, **k)
        try:
            builtins.__import__ = no
            html = hub.page()
        finally:
            builtins.__import__ = real
        ok("without the Review file the page runs as before", "const MORE=null;" in html and "MORE.list=" not in html)
        from easelwin.window import App
        place = lambda d: (px.pm._write(root / ".pixelhub/window.json", json.dumps(d)), App(root / ".pixelhub", lambda t: None).place())[1]
        got = place({"x": 60, "y": 40, "width": 1200, "height": 800, "maximized": True})
        ok("the window place of 1.2.4 and before is read", got == {"rect": (60, 40, 1260, 840), "max": True}, got)
        got = place({"rect": [60, 40, 1260, 840], "max": False})
        ok("window place read", got == {"rect": (60, 40, 1260, 840), "max": False}, got)
        ok("a place off every screen is dropped", place({"rect": [90000, 40, 91200, 840], "max": False}) is None and place({"x": 90000, "y": 40, "width": 1200, "height": 800}) is None)
        touched = [str(p.relative_to(root)) for d_ in ("prompts", "source", "output", "docs", "layers") for p in (root / d_).rglob("*") if p.is_file() and "big-rig" not in p.parts and p.stat().st_ctime > (root / ".pixelhub/REVIEW.md").stat().st_ctime]
        ok("nothing written outside .pixelhub and exports", not touched, touched)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return r
