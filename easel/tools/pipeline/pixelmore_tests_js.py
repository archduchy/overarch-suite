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
 T.key('Escape');const card=[...document.querySelectorAll('#alist .card')].find(e=>e._a.name==='wave');T.ok('mark on the card',/Rejected/.test(card.querySelector('.mrow').textContent));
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
 T.btn('.rvbot','Copy frame').click();T.ok('frame copied',await T.until(async()=>(await T.calls()).some(c=>c[0]==='files'&&c[1][0]==='wave-f12.png')));T.btn('.rvbot','All frames as one picture').click();T.ok('contact sheet',await T.until(async()=>(await T.file('exports/wave-frames-1-24.png')).size>500));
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
 await T.put('output/bad-rig/checks.json',JSON.stringify({checks:[{name:'no gaps',ok:true}]}));T.ok('a new checks file shows by itself',await T.until(()=>/Checks fine/.test(card('bad').querySelector('.mrow').textContent),9000),card('bad').querySelector('.mrow').textContent);
 await menu('wave','Copy the file');T.ok('file copied',await T.until(async()=>(await T.calls()).some(c=>c[0]==='files'&&c[1][0]==='wave.webp')));await menu('wave','Show in folder');T.ok('shown in the folder',await T.until(async()=>(await T.calls()).some(c=>c[0]==='run'&&/^explorer \/select,".*wave\.webp"$/.test(c[1]))));
 await menu('wave','Export a sprite');T.ok('sprite sheet',await T.until(async()=>(await T.file('exports/wave-sheet.png')).size>100));await menu('wave','Export before');T.ok('before and after',await T.until(async()=>(await T.file('exports/wave-before-after.webp')).size>100));
 await menu('wave','Export a copy');T.ok('share window',MODALS.length===1);T.btn('.oamodal','gif').click();T.btn('.oamodal .oabtns','Export').click();T.ok('says it is saved',await T.until(()=>!MODALS.length));
 T.key(' ',{shiftKey:true});await T.wait(50);T.ok('all paused',allHeld());T.key(' ',{shiftKey:true});await T.wait(50);T.ok('all playing',!allHeld());setCompact(true);await T.wait(500);T.ok('small cards',getComputedStyle(card('wave').querySelector('.tags')).display==='none');setCompact(false);await T.wait(500);
 const p=card('wave')._pl;setSpeed(p,.5);CHOICE.set(card('wave')._a.id,{ver:'prev'});keepCards();const o=JSON.parse(store.get('cards','{}'));T.ok('a card remembers',o['wave-rig/wave'].sp===.5&&o['wave-rig/wave'].c.ver==='prev',o);
"""

GROUPS["reqs"] = r"""
 const c=n=>document.querySelector(`.card.req[data-id="anim-wave:${n}"]`);setView('reqs');await T.until(()=>c(2)&&c(2).querySelector('.xpics img'));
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

GROUPS["points"] = r"""
 const $=s=>document.querySelector(s),$$=(s,d)=>[...(d||document).querySelectorAll(s)],card=n=>$$('#alist .card.anim').find(e=>e._a.name===n),up=()=>$('#toasts'),none=()=>{for(const t of[...up().children])t.remove()},its=()=>$$('#pickmenu button').map(b=>b.firstElementChild.textContent),pick=t=>$$('#pickmenu button').find(b=>b.firstElementChild.textContent===t).click(),gone=()=>T.until(()=>!$('#pickmenu'),2000),
  rc=e=>{const r=e.getBoundingClientRect();e.dispatchEvent(new PointerEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+30,clientY:r.top+30}))},mk=n=>markOf(T.anim(n)),box=e=>e.getBoundingClientRect(),over=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>.5&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>.5;
 T.ok('the first start shows the animations',view==='anims'&&$('#v-anims').classList.contains('on'),view);await T.until(()=>card('wave')&&card('wave').querySelector('.mrow .tag'));
 /* messages */
 none();toast('One',['x'],'ok');const one=up().firstElementChild;await T.wait(2200);toast('One',['x'],'ok');T.ok('the same message again: still one',up().children.length===1&&up().firstElementChild===one);await T.wait(1900);T.ok('and it stays longer for it',one.isConnected);toast('Two','','ok');toast('One',['x'],'ok');T.ok('after another one it comes again',up().children.length===3);none();
 {let n=0;toast('Saved','here','ok',{label:'Show in folder',go:()=>n++});const b=up().querySelector('button');T.ok('a message with a button',b.textContent==='Show in folder'&&box(b).height>=26);b.click();T.ok('it works once and the message goes',n===1&&await T.until(()=>!up().children.length,2000))}
 /* what is still to be judged */
 T.ok('three cards say Not judged',$$('#alist .tag.warn').filter(e=>e.textContent==='Not judged').length===3);const jb=$('#oajudge');T.ok('the blue button counts them',!jb.hidden&&jb.textContent==='Judge 3',jb.textContent);{const w=waiting()[0];T.ok('first in the waiting list',w.t==='3 animations to judge'&&w.d==='warn'&&w.btn==='Judge',w)}
 $('#oatodo').click();await T.wait(80);{const r=$('.oamodal .ovrow');T.ok('with a blue button on its row',r.querySelector('.mbtn.on').textContent==='Judge');r.click()}T.ok('it starts judging',await T.until(()=>RW.on&&RW.queue&&RW.queue.length===3&&RW.A));T.key('Escape');await T.until(()=>!RW.on);
 $('#v-anims .vbtn').click();T.ok('View no longer hides it',!its().some(x=>/Judge/.test(x))&&its().includes('Play together'),its());T.key('Escape');await gone();
 await moreApi('mark',{anim:akey(T.anim('idle')),v:T.anim('idle').v,mark:'approved'});T.ok('a mark takes the place of it',await T.until(()=>card('idle').querySelector('.tag.ok')&&card('idle').querySelector('.tag.ok').textContent==='Approved'&&!card('idle').querySelector('.tag.warn'))&&jb.textContent==='Judge 2',card('idle').querySelector('.mrow').textContent);
 /* a red question stands on Cancel */
 {const q=confirm_('Really?',{ok:'Delete',danger:true});await T.wait(60);T.ok('a red question: the focus is on Cancel',document.activeElement.textContent==='Cancel',document.activeElement.outerHTML);T.key('Escape');T.ok('Escape says no',await q===false);const p=confirm_('Go?',{ok:'Go'});await T.wait(60);T.ok('another question: on its own button',document.activeElement.textContent==='Go',document.activeElement.outerHTML);T.key('Escape');await p}
 /* one list in both menus */
 card('wave').querySelector('.mrow .dots').click();const dots=its().join();T.key('Escape');await gone();rc(card('wave'));T.ok('dots and right click: the same list',its().join()===dots&&/^Open in Review,Approve,Reject,Note here,Edit a copy,/.test(dots),[dots,its()]);
 {const line=()=>$$('#pickmenu button').find(b=>b.firstElementChild.textContent==='Edit a copy'),why=/^Draw copies the pixels from a sheet, or from a GIF in real size\. This one has neither$/,l=line();T.ok('only a WebP: Edit a copy is off and says why',l.disabled&&why.test(l.title),[l.disabled,l.title]);T.key('Escape');await gone();
  const a=T.anim('wave'),was=a.draws;a.draws=true;try{rc(card('wave'));T.ok('with a sheet it is on',!line().disabled&&!line().title,[line().disabled,line().title]);T.key('Escape');await gone()}finally{a.draws=was}}
 {const a=T.anim('wave'),o=a.versions.find(v=>v.key==='prev2')||a.versions[0],seen=[],f=window.fetch;CHOICE.set(a.id,{ver:o.key});window.fetch=(u,x)=>{if(/more\/(sheet|share)/.test(u))seen.push(JSON.parse(x.body).id);return f(u,x)};try{rc(card('wave'));pick('Export a sprite sheet');await T.until(()=>seen.length===1);rc(card('wave'));pick('Export a copy to share\u2026');await T.until(()=>MODALS.length);T.ok('its size is named',/^\d+ . \d+ pixels/.test(T.text('.oamodal .mute')),T.text('.oamodal'));T.btn('.oamodal .oabtns','Export').click();await T.until(()=>seen.length===2);T.ok('both save the round the card shows',seen.every(i=>i===o.id),[seen,o.id])}finally{window.fetch=f;CHOICE.delete(a.id)}await T.until(()=>!MODALS.length)}
 T.ok('Exported has Show in folder',await T.until(()=>$$('#toasts .toast').some(t=>/^Exported/.test(t.textContent)&&t.querySelector('button').textContent==='Show in folder')),up().textContent);$$('#toasts button').find(b=>b.textContent==='Show in folder').click();T.ok('which opens the folder',await T.until(async()=>(await T.calls()).some(c=>c[0]==='run'&&/exports/.test(c[1]))));none();
 /* a click on the picture */
 {const m=card('wave').querySelector('.mbox');T.ok('the picture says what a click does',m.title==='Open in Review');m.click();T.ok('a click on the picture opens Review',await T.until(()=>RW.on&&RW.a.name==='wave'&&RW.A));const b=$('[data-rv="draw"]');T.ok('and so is the button in Review',b.disabled&&/This one has neither$/.test(b.title),[b.disabled,b.title]);RW.a.draws=true;rvHead();T.ok('which is on with a sheet',!b.disabled&&/^Edit a copy in Draw/.test(b.title),b.title);RW.a.draws=false;rvHead()}
 /* a verdict takes the note along */
 RW.play=false;RW.draft='The arm is late';rvPane();none();await T.wait(420);await rvMark('rejected');T.ok('the note is saved with the verdict',MORE.s.notes.some(n=>n.text==='The arm is late')&&mk('wave')==='rejected'&&RW.draft==='',[MORE.s.notes,mk('wave')]);T.ok('one message for both',up().children.length===1&&/^wave: note saved, rejected/.test(up().textContent)&&/Ctrl\+Z takes back the verdict only/.test(up().textContent),up().textContent);
 T.key('z',{ctrlKey:true});T.ok('Ctrl+Z: the verdict goes, the note stays',await T.until(()=>mk('wave')==='')&&MORE.s.notes.some(n=>n.text==='The arm is late'));
 {const f=window.fetch;window.fetch=(u,x)=>/note\.add|feedback/.test(u+(x&&x.body||''))&&/late again/.test(x&&x.body||'')?Promise.resolve(new Response('{"error":"no"}',{status:500})):f(u,x);RW.draft='late again';try{await T.wait(420);await rvMark('rejected')}finally{window.fetch=f}T.ok('a note that cannot be saved: no verdict, and the text stays',mk('wave')===''&&RW.draft==='late again',[mk('wave'),RW.draft]);RW.draft='';rvPane()}
 {const f=window.fetch,of=t=>MORE.s.notes.filter(n=>n.text===t).length;window.fetch=async(u,x)=>{if(/note\.add/.test(u))await T.wait(400);return f(u,x)};try{RW.draft='slow one';await T.wait(420);const s=rvSave();await rvMark('rejected');await s;T.ok('Save note and at once a verdict: one note',of('slow one')===1&&mk('wave')==='rejected'&&RW.draft==='',[of('slow one'),mk('wave'),RW.draft]);
  RW.draft='slow two';const t=rvSave();rvOpen(T.anim('idle'));RW.draft='typed here';await t;T.ok('stepped on while a note is saved: the text there stays, and the note is no draft any more',of('slow two')===1&&RW.a.name==='idle'&&RW.draft==='typed here'&&!DRAFTS.size,[of('slow two'),RW.a.name,RW.draft,DRAFTS.size])}finally{window.fetch=f}
  RW.draft='';rvOpen(T.anim('wave'));await T.until(()=>RW.A);RW.play=false;await T.wait(420);await rvMark('rejected');T.ok('and wave has no verdict again',mk('wave')==='',mk('wave'))}
 /* the graph has a name, and the sheet says what it is */
 T.ok('the bars have a name',T.text('.rvwhat')==='How much moves in each frame'&&box($('.rvwhat')).height>8,T.text('.rvwhat'));{const b=RW.beats,t=RVE.tl,x=t.getContext('2d'),low=async on=>{RW.beats=on;rvDirty();await T.wait(150);const c=x.getImageData(0,0,t.width,t.height).data,p=document.createElement('i');p.style.color='var(--tagline)';document.body.append(p);const[r,g,a]=getComputedStyle(p).color.match(/\d+/g).map(Number);p.remove();let m=-1;for(let i=0;i<c.length;i+=4)if(c[i]===r&&c[i+1]===g&&c[i+2]===a&&c[i+3]===255)m=Math.max(m,Math.floor(i/4/t.width));return m/dpr()},u=await low([]),v=await low([{name:'hand up',ms:200}]);T.ok('the bars leave room for the names of beats',u>30&&u<=36&&v>20&&v<=28&&box($('.rvwhat')).height>8,[u,v]);RW.beats=b;rvDirty()}T.ok('All frames as one picture',!!T.btn('.rvbot','All frames as one picture'));T.ok('no speeds here: no Speed button',!box($('[data-rv="spd"]')).width,$('[data-rv="spd"]').outerHTML);
 {const a=RW.a,k=a.variants;a.variants=[{...a.versions[0],suffix:'slow',fps:6}];try{rvHead();$('[data-rv="spd"]').click();await T.wait(60);T.ok('speeds stand in their own menu',its().length===2&&its()[1]==='slow \u00b7 6 fps',its());pick('slow \u00b7 6 fps');T.ok('and are no round',await T.until(()=>RW.ver==='s:slow')&&$('[data-rv="round"] .v').textContent==='Current'&&$('[data-rv="spd"] .v').textContent==='slow',[RW.ver,T.text('[data-rv="round"]'),T.text('[data-rv="spd"]')]);await T.until(()=>!$('#pickmenu'));$('[data-rv="round"]').click();await T.wait(60);T.ok('Round lists rounds only',!its().includes('slow'),its());T.key('Escape');await gone();RW.ver='';await rvLoad({keepTime:true})}finally{a.variants=k;rvHead()}}
 T.key('Escape');await T.until(()=>!RW.on);
 /* chosen cards */
 card('wave').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}));card('bad').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}));await T.until(()=>CHO.size===2);for(const n of['--mt','--mr'])document.documentElement.style.setProperty(n,'0px');   /* left from Review */
 {const b=$$('button').find(x=>x.textContent==='One after another'&&box(x).width);T.ok('chosen cards can be played',!!b);b.click();T.ok('one after another',await T.until(()=>SG.on&&SG.mode==='chain'&&SG.M.length===2),[SG.on,SG.mode,SG.M.length])}
 await moreApi('chain.set',{name:'zz',items:SG.keys});{const go=()=>{stageDo('chains',SE.root.querySelector('button'));pick('Forget zz')};go();await T.until(()=>MODALS.length);await T.wait(60);T.ok('a chain is not forgotten without asking',document.activeElement.textContent==='Cancel'&&MORE.s.chains.length===1);document.activeElement.click();await T.wait(200);T.ok('Cancel keeps it',MORE.s.chains.length===1&&!MODALS.length);go();await T.until(()=>MODALS.length);T.btn('.oamodal','Forget').click();T.ok('Forget forgets it',await T.until(()=>!MORE.s.chains.length))}
 none();await T.wait(500);toast('Over the stage','','ok');await T.wait(50);{const t=box(up().firstElementChild),s=box(SE.st);T.ok('messages stand in the stage',t.left>=s.left&&t.right<=s.right&&t.top>=s.top&&t.bottom<=s.bottom,[t,s])}none();T.key('Escape');await T.until(()=>!SG.on);choNone();
 /* the order in use is the one named */
 $('#v-anims .vbtn').click();pick('By name');T.ok('the order is named',await T.until(()=>/by name/.test(T.text('#v-anims .titlerow'))),T.text('#v-anims .titlerow'));await gone();$('#v-anims .vbtn').click();pick('Newest first');await gone();
 /* requests */
 setView('reqs');await T.until(()=>$('.card.req .xrow .sent'));T.ok('the last step is named',$$('.todrop').every(e=>e.hidden===!MORE.s.check)&&$$('.todrop').length===2);{const r=$('.card.req[data-id="anim-wave:2"]'),g=T.btn(r,'Open Gemini'),s=r.querySelector('.sent');T.ok('Sent to Gemini stands beside Open Gemini',g.nextElementSibling===s&&$$('.sent',r).length===1);const i=s.querySelector('input');i.focus();i.click();await T.until(()=>MORE.s.sent['anim-wave:2']);await T.wait(200);T.ok('the tick keeps the focus and stays one',$$('.sent',r).length===1&&r.querySelector('.sent input').checked&&document.activeElement===r.querySelector('.sent input'),document.activeElement.outerHTML.slice(0,120))}
 T.key(',',{ctrlKey:true});T.ok('Ctrl+comma: Settings',await T.until(()=>view==='set'));T.ok('Older versions',$$('#v-set h3').some(e=>e.textContent==='Older versions')&&!/Version history/.test($('#v-set').textContent));
 {const s=last.animations;last.animations=[];renderAnims(last);const e=$('#alist .empty');T.ok('nothing there yet, in plain words',/Claude has finished one/.test(e.textContent)&&!/output\/|pixelcheck/.test(e.textContent)&&!!e.querySelector('button'),e.textContent);last.animations=s;renderAnims(last)}setView('anims');await T.wait(500);
 T.ok('no folder in the small print',!/output\//.test(card('wave').querySelector('.szl').textContent)&&/output\/wave-rig/.test(card('wave').querySelector('.szl').title),card('wave').querySelector('.szl').title);
 /* what is new is told when the editor is closed */
 {const m=DR.main,tell=()=>[...up().children].filter(e=>/New or changed/.test(e.textContent)).length,more=async n=>{none();await T.put('output/idle-rig/checks.json',JSON.stringify({checks:[{name:'x'+n,ok:true}]}));last.animations.find(a=>a.name==='idle').sig='old'+n;await refresh(false,true)};
  const auto=SET.auto,note=SET.note;SET.auto=false;SET.note=true;try{DR.main={on:true};await more(1);T.ok('with the editor open nothing is laid over it',!tell()&&!/^old/.test(T.anim('idle').sig),[up().textContent,T.anim('idle').sig]);
   {const f=window.fetch;window.fetch=(u,x)=>/api\/scan/.test(u)?Promise.resolve(new Response('{"error":"no"}',{status:500})):f(u,x);try{await refresh(false)}finally{window.fetch=f}T.ok('what fails is said there too',/Refresh failed/.test(up().textContent),up().textContent)}
   DR.main=m;await more(2);T.ok('with the editor closed it is told',tell()===1,up().textContent)}finally{DR.main=m;SET.auto=auto;SET.note=note;none()}}
 /* sizes and contrast: a wide and the smallest window, dark and light */
 const num=s=>s.match(/[\d.]+/g).map(Number),lum=c=>c.slice(0,3).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0),con=(a,b)=>{const x=lum(a),y=lum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
 const f=document.createElement('iframe');f.style.cssText='position:fixed;left:0;top:0;visibility:hidden';
 for(const[w,hh]of[[1400,860],[1000,620],[800,500]]){f.style.width=w+'px';f.style.height=hh+'px';f.src=location.href;if(!f.isConnected)document.body.append(f);else await new Promise(r=>{f.onload=r});let d,W;await T.until(()=>{d=f.contentDocument;W=f.contentWindow;return d&&d.querySelector('#alist .card.anim .mrow .tag.warn')&&/Updated/.test(d.querySelector('#upd').textContent)},15000);W.setView('anims');await T.wait(500);const at=`at ${w}x${hh}: `;
  {const c=d.querySelector('#v-anims .ctrls.stay'),b=$$('button,input',c).filter(e=>box(e).width),t=$$('h1,.cmp',d.querySelector('#v-anims .titlerow')).filter(e=>box(e).width),hit=t.filter(x=>b.some(y=>{const r=d.createRange();r.selectNodeContents(x);return[...r.getClientRects()].some(q=>over(q,box(y)))}));T.ok(at+'the title is clear of the buttons',!hit.length,[hit.map(e=>e.textContent),b.map(e=>[e.textContent||e.id,box(e).left|0,box(e).top|0])]);{const r=d.querySelector('#v-anims .titlerow'),end=box(r).right-parseFloat(W.getComputedStyle(r).paddingRight),l=Math.min(...b.map(e=>box(e).left));const k=r.querySelector('h1'),g=d.createRange();g.selectNodeContents(k);const q=box(g);T.ok(at+'the room for the title ends before the buttons',end<=l,[end,l]);T.ok(at+'and is wide enough for it',q.right<=end+.5&&k.getClientRects().length===1&&q.height<50,[q.right,end,q.height])}T.ok(at+'the buttons stand in one line inside',b.every(e=>box(e).right<=w&&Math.abs(box(e).top+box(e).height/2-box(b[0]).top-box(b[0]).height/2)<3),b.map(e=>[e.textContent||e.id,box(e).top|0,box(e).right|0]))}
  {const t=d.querySelector('#tabs'),r=d.querySelector('#oarv');if(w<=900)for(const s of['#charbtn','#charsep'])d.querySelector(s).hidden=false;   /* as with two characters */
   await T.wait(50);T.ok(at+'every tab is whole',t.scrollWidth<=t.clientWidth+1&&box(r).right<=box(t).right+.5,[t.scrollWidth,t.clientWidth,box(r).right,box(t).right])}
  {const c=d.querySelector('#alist .card.anim');T.ok(at+'cards stay inside',d.documentElement.scrollWidth<=w&&$$('.mrow>*',c).every(e=>box(e).right<=box(c).right+.5))}
  for(const light of[false,true]){d.documentElement.classList.toggle('light',light);await T.wait(350);for(const s of['#alist .tag.warn','#oajudge']){const c=W.getComputedStyle(d.querySelector(s));T.ok(at+(light?'light ':'dark ')+s+' can be read',con(num(c.color),num(c.backgroundColor))>=4.5,[c.color,c.backgroundColor])}}d.documentElement.classList.remove('light');
  W.rvOpen(d.querySelector('#alist .card.anim')._a);await T.until(()=>d.querySelector('#rv')&&box(d.querySelector('#rvtl')).width);await T.wait(900);W.toast('A message that is long enough to fill a whole line of the box it stands in',['And a second line under it.'],'ok',{label:'Show in folder',go(){}});await T.wait(700);
  {const rv=d.querySelector('#rv'),s=box(d.querySelector('#rv .rvstage')),t=box(d.querySelector('#toasts').lastElementChild),b=$$('button,textarea',rv).filter(e=>box(e).width&&!e.closest('.rvstage')&&over(box(e),t));T.ok(at+'a message in Review lies on the picture only',t.left>=s.left-.5&&t.right<=s.right+.5&&t.top>=s.top&&!b.length,[t,s,b.map(e=>e.textContent)]);T.ok(at+'Review fits',rv.scrollHeight<=rv.clientHeight+1&&rv.scrollWidth<=rv.clientWidth+1&&box(d.querySelector('.rvbot')).bottom<=hh+.5,[rv.scrollHeight,rv.clientHeight,box(d.querySelector('.rvbot')).bottom]);
   const q=$$('.rvbot button,.rvbot canvas,.rvwhat',rv).filter(e=>box(e).width),x=[];for(let i=0;i<q.length;i++){if(box(q[i]).right>w+.5)x.push([q[i].textContent,'out']);for(let j=i+1;j<q.length;j++)if(!q[i].contains(q[j])&&over(box(q[i]),box(q[j])))x.push([q[i].textContent||q[i].id,q[j].textContent||q[j].id])}T.ok(at+'nothing in the lower bar overlaps',!x.length,x);{const a=box(d.querySelector('.rvstage')),b=box(d.querySelector('.rvwhat')),c=box(d.querySelector('#rvtl'));T.ok(at+'the line over the bars takes nothing from the picture',b.height>10&&b.top>=a.bottom&&b.bottom<=c.top&&Math.abs(c.bottom-a.bottom-68)<1,[a.bottom,b.top,b.bottom,c.top,c.bottom])}}}
 /* what the look at the pages found: nothing is pushed to a second line, and the chosen cards' bar hides what is under it */
 for(const[w,hh]of[[1280,860],[1024,700],[820,600]]){f.style.width=w+'px';f.style.height=hh+'px';f.src=location.href;await new Promise(r=>{f.onload=r});let d,W;await T.until(()=>{d=f.contentDocument;W=f.contentWindow;return d&&d.querySelector('#alist .card.anim .mrow .tag.warn')&&/Updated/.test(d.querySelector('#upd').textContent)},15000);const at=`at ${w}x${hh}: `,one=e=>{const r=d.createRange();r.selectNodeContents(e);return new Set([...r.getClientRects()].filter(q=>q.width).map(q=>Math.round(q.top))).size<2},mid=e=>box(e).top+box(e).height/2;
  W.setView('tests');await T.wait(500);W.setView('anims');await T.wait(500);d.querySelector('#acmp').textContent='Second one \u00b7 128 finished \u00b7 newest first';d.querySelector('#upd').textContent='Updated 12:58 PM';await T.wait(50);
  for(const judge of[true,false]){d.querySelector('#oajudge').hidden=!judge;await T.wait(120);const r=d.querySelector('#v-anims .titlerow'),c=d.querySelector('#v-anims .ctrls.stay'),s=[...r.children].filter(e=>box(e).width&&!e.matches('.oa-ghost')),x=s.map(e=>[e.textContent||e.id,Math.round(box(e).left),Math.round(box(e).right),Math.round(mid(e))]),g=judge?'':' without Judge';
   T.ok(at+'the title row is one line'+g,s.length>=2&&s.every(e=>one(e)&&Math.abs(mid(e)-mid(s[0]))<6)&&box(r).height<50,[box(r).height,x,Math.round(box(c).left)]);
   T.ok(at+'it ends right before the buttons'+g,(k=>k>=4&&k<=24)(box(c).left-(box(r).right-parseFloat(W.getComputedStyle(r).paddingRight))),[box(c).left,box(r).right,W.getComputedStyle(r).paddingRight])}
  W.rvOpen(d.querySelector('#alist .card.anim')._a);await T.until(()=>d.querySelector('#rv')&&box(d.querySelector('#rvtl')).width);await T.wait(700);
  {const k=[...d.querySelectorAll('.rvbot .ctl>*')].filter(e=>box(e).width&&!e.matches('.sepr')),y=k.map(e=>Math.round(mid(e))),rows=y.filter((v,i)=>!y.slice(0,i).some(u=>Math.abs(u-v)<9)).length,b=d.querySelector('[data-rv="sheet"]');T.ok(at+'the lower bar of Review is two rows at most',rows<=2,[rows,k.map((e,i)=>[e.textContent,y[i]])]);T.ok(at+'its last button reads '+(w<900?'All frames':'All frames as one picture'),b.innerText.trim()===(w<900?'All frames':'All frames as one picture')&&/^All frames as one picture/.test(b.title)&&box(b).height<30,[b.innerText,b.title,box(b).height]);
   const a=d.querySelector('.rvpane textarea'),n=box(d.querySelector('.rvpane'));a.value=a.placeholder;T.ok(at+'the hint of the note box is whole',a.scrollHeight<=a.clientHeight&&box(a).bottom<=n.bottom+.5&&box(a).top>=n.top-.5,[a.scrollHeight,a.clientHeight,box(a).bottom,n.bottom]);a.value=''}
  W.rvClose();await T.until(()=>!box(d.querySelector('#rv')).width);
  for(const e of[...d.querySelectorAll('#alist .card.anim')].filter(e=>e._a.v).slice(0,2))e.dispatchEvent(new W.MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));await T.wait(100);const bar=d.querySelector('#chobar');T.ok(at+'the bar of chosen cards is one line inside the window',/^2 chosen/.test(bar.textContent)&&[...bar.children].every(e=>one(e)&&Math.abs(mid(e)-mid(bar))<3)&&box(bar).left>=0&&box(bar).right<=w,[...bar.children].map(e=>[e.textContent,Math.round(box(e).left),Math.round(box(e).height)]));
  for(const light of[false,true]){d.documentElement.classList.toggle('light',light);await T.wait(350);const c=num(W.getComputedStyle(bar).backgroundColor);T.ok(at+(light?'light':'dark')+': nothing shows through it',c.length===3||c[3]===1,c)}}
 f.remove();
"""

GROUPS["overview"] = r"""
 T.ok('waiting count',+T.text('#oatodo .n')===3,T.text('#oatodo .n'));$('#oatodo').click();await T.wait(80);const t=()=>T.text('.oamodal');T.ok('failed check waits',/bad: 1 check failed/.test(t()),t());T.ok('drawings wait',/Wave: 2 drawings to ask for/.test(t())&&/1 needed now/.test(t()),t());
 T.btn('.oamodal .ovtabs','Activity').click();T.ok('activity',/Nothing happened yet/.test(t()),t());T.btn('.oamodal .ovtabs','The set').click();T.ok('the set',/3 animations/.test(t())&&/1 of 3 drawings saved/.test(t()),t());T.btn('.oamodal .ovtabs','Storage').click();T.ok('storage',await T.until(()=>/2 old rounds in output/.test(t())),t());
 T.btn('.oamodal','Needs you').click();[...document.querySelectorAll('.oamodal .ovrow')].find(b=>/check failed/.test(b.textContent)).click();T.ok('a row goes there',await T.until(()=>RW.on&&RW.a.name==='bad'&&RW.A));RW.tab='checks';rvHead();rvPane();await T.until(()=>/no gaps/.test(RVE.pane.textContent));T.click([...RVE.pane.querySelectorAll('.rvrow')].find(b=>/no gaps/.test(b.textContent)));T.ok('jump to the failed frame',RW.f===5&&RW.spot&&RW.spot.box.join()==='0,28,4,4',[RW.f,RW.spot]);
 T.key('Escape');await T.open('wave');RW.tab='round';rvHead();await T.until(()=>RW.info);rvPane();T.ok('what changed',/slower arm/.test(RVE.pane.textContent));T.ok('stale input',/ref-a\.png/.test(RVE.pane.textContent),RVE.pane.textContent.slice(0,300));T.click(T.btn(RVE.pane,'hand up'));T.ok('a beat jumps',RW.f===12,RW.f);
 T.btn(RVE.pane,'Reference').click();await T.until(()=>MODALS.length);T.click(document.querySelector('.oamodal .oalist .ovrow'));T.ok('reference beside it',await T.until(()=>document.querySelector('.rvref img')));T.btn(RVE.pane,'Hide it').click();T.ok('hidden again',!document.querySelector('.rvref'));T.key('Escape');
 /* a new render arrives */
 const w=await fetch('/test/render',{method:'POST',body:'{}'});T.ok('something new counts',await T.until(()=>waiting().some(x=>x.btn==='Judge'&&x.d==='hot'&&x.s.startsWith('1 new \u00b7 idle'))&&MORE.arrived>=1,12000),waiting());$('#oatodo').click();await T.wait(60);T.btn('.oamodal .ovtabs','Activity').click();T.ok('activity says so',/idle: new render/.test(t()),t());T.key('Escape');
 reviewQueue();T.ok('queue opens',await T.until(()=>RW.on&&RW.A));const n0=RW.a.name;T.key('a');T.ok('the next one after a mark',await T.until(()=>RW.on&&RW.a.name!==n0&&RW.A));T.key('Escape');
 const r=await api('/api/more/final',{});T.ok('final set',r.names.length===1&&/^exports\/final-/.test(r.folder),r);
"""

GROUPS["stage"] = r"""
 setView('anims');await T.wait(400);T.key('k',{ctrlKey:true,shiftKey:true});T.ok('command list',MODALS.length===1);const q=document.querySelector('.oamodal .oain');q.value='idle';q.dispatchEvent(new Event('input'));T.ok('finds an animation',/^idle/.test(T.text('.oalist .ovrow')),T.text('.oalist'));q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));T.ok('Enter opens it',await T.until(()=>RW.on&&RW.a.name==='idle'));T.key('Escape');
 T.key('?');T.ok('shortcut list',/Approve, reject/.test(T.text('.oamodal')));T.key('Escape');T.key('w');T.ok('W: waiting',/^Needs you/.test(T.text('.oamodal')));T.key('Escape');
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
 await T.open('run');RW.part='Cape';rvLoad({});T.ok('a part that is only a video',await T.until(()=>RW.msg)&&/This part has no/.test(msg())&&!document.querySelector('[data-rv="part"]').hidden,msg());RW.part='';rvLoad({});await T.until(()=>RW.A);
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
 if(!MORE.s.check){T.ok('the made-up project has the drawing check (tools/checkcut.py)',false)}else{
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


GROUPS["keys"] = r"""
 const up=()=>document.querySelector('#toasts').textContent,anim=n=>T.anim(n),mk=n=>markOf(anim(n)),store=async()=>{const d=JSON.parse((await T.file('.pixelhub/feedback.json')).text);return JSON.stringify([d.marks,d.notes,d.seen,d.log])};
 /* Ctrl+Z */
 setView('anims');await T.wait(500);T.key('z',{ctrlKey:true});T.ok('nothing to take back: it says so',await T.until(()=>/Nothing to take back/.test(up())),up());
 await T.open('wave');await T.until(()=>RW.info&&!isNew(RW.a));RW.play=false;await T.wait(150);const v=RW.a.v;
 for(const[a,b,t]of[[3,3,'first'],[9,12,'second'],[6,6,'third']])await moreApi('note.add',{anim:akey(RW.a),v,date:RW.a.date,a,b,ms0:Math.round(RW.A.at[a]),ms1:Math.round(RW.A.at[b+1]),text:t});
 RVE.main.focus();const s0=await store();T.key('a');await T.wait(80);T.key('a');T.ok('a mark',await T.until(()=>mk('wave')==='approved'));T.key('z',{ctrlKey:true,repeat:true});await T.wait(150);T.ok('a held key does nothing',mk('wave')==='approved');T.key('z',{ctrlKey:true});T.ok('Ctrl+Z takes the mark back',await T.until(()=>mk('wave')===''));T.ok('the file is as before',await store()===s0,[await store(),s0]);T.ok('it says what',/Taken back/.test(up())&&/wave: no mark again, not approved/.test(up()),up());
 T.key('r');await T.wait(80);T.key('r');await T.until(()=>mk('wave')==='rejected');const s1=await store();await T.wait(420);T.key('a');await T.wait(80);T.key('a');await T.until(()=>mk('wave')==='approved');T.key('z',{ctrlKey:true});T.ok('the mark from before is back',await T.until(()=>mk('wave')==='rejected')&&await store()===s1);
 T.btn('.rvnote[data-n="n2"]','Close').click();T.ok('a note closed',await T.until(()=>MORE.s.notes[1].status==='closed'));T.key('z',{ctrlKey:true});T.ok('and open again',await T.until(()=>MORE.s.notes[1].status==='open')&&await store()===s1,[await store(),s1]);
 T.btn('.rvnote[data-n="n2"]','Delete').click();T.ok('the question says that it can come back',/Ctrl\+Z brings it back/.test(T.text('.oamodal')),T.text('.oamodal'));T.key('z',{ctrlKey:true});await T.wait(150);T.ok('not under an open dialog',mk('wave')==='rejected');T.btn('.oamodal','Delete').click();T.ok('a note deleted',await T.until(()=>MORE.s.notes.length===2));await T.wait(50);RVE.main.focus();T.key('z',{ctrlKey:true});T.ok('the same note, in its place',await T.until(()=>MORE.s.notes.length===3)&&MORE.s.notes[1].text==='second'&&await store()===s1,[await store(),s1]);
 const ta=RVE.pane.querySelector('textarea');ta.focus();T.key('z',{ctrlKey:true});await T.wait(200);T.ok('not while typing',mk('wave')==='rejected'&&document.activeElement===ta);ta.blur();
 T.btn('.rvnote[data-n="n1"]','Close').click();await T.until(()=>MORE.s.notes[0].status==='closed');await T.put('.pixelhub/answers.md','n1: question - which arm?\n');const s2=await store();RVE.main.focus();T.key('z',{ctrlKey:true});T.ok('answered by a session since: it says so and changes nothing',await T.until(()=>/n1 was changed since/.test(up()))&&await store()===s2,up());await T.put('.pixelhub/answers.md','');await moreApi('note.set',{id:'n1',status:'open'});
 /* Up and Down */
 await T.until(()=>MORE.s.notes[0].status==='open');rvRange(null);rvGo(0);const L=[...RVE.pane.querySelectorAll('.rvnote')].map(e=>e.dataset.n);RW.play=true;T.key('ArrowDown');T.ok('Down: the first note of the list, on its frame, standing still',L[0]==='n3'&&RW.f===6&&!RW.play&&T.text('.rvnote.at .go').startsWith('n3'),[L,RW.f]);
 T.key('ArrowDown');T.ok('the next one',RW.f===9&&RW.note==='n2');T.key('ArrowDown',{repeat:true});T.ok('a held key counts once',RW.note==='n2');T.key('ArrowDown');T.key('ArrowDown');T.ok('it stops at the last one',RW.note==='n1'&&RW.f===3);T.key('ArrowUp');T.ok('Up goes back',RW.note==='n2'&&RW.f===9);
 RW.tab='checks';rvHead();rvPane();T.key('ArrowUp');T.ok('only when the notes are open',RW.note==='n2'&&RW.f===9);RW.tab='notes';rvHead();rvPane();const t2=RVE.pane.querySelector('textarea');t2.focus();T.key('ArrowUp');T.key('d');T.key(',');T.ok('not while typing',RW.note==='n2'&&RW.f===9&&RW.dir==='fwd');t2.blur();
 /* , and . */
 rvGo(5);T.key('.');T.key('.',{repeat:true});T.ok('full stop: a frame on, also held',RW.f===7,RW.f);T.key(',');T.key(',',{repeat:true});T.key(',');T.ok('comma: a frame back',RW.f===4,RW.f);T.key('ArrowRight');T.ok('the arrows as before',RW.f===5);
 /* D */
 const pass=(f,n)=>{RW.turn=1;const o=[f];for(let i=0;i<n;i++){f=rvNext(f).f;o.push(f)}return o.join(' ')};rvRange(2,5);
 T.ok('forwards, in the range that loops',pass(2,5)==='2 3 4 5 2 3',pass(2,5));T.key('d');T.ok('D: backwards',RW.dir==='rev'&&pass(5,5)==='5 4 3 2 5 4'&&/backwards/.test(RVE.q('[data-rv="dir"]').title),pass(5,5));T.key('d',{repeat:true});T.ok('held: once',RW.dir==='rev');T.key('d');T.ok('D: there and back, no frame twice',RW.dir==='both'&&pass(2,8)==='2 3 4 5 4 3 2 3 4',pass(2,8));
 RW.turn=1;{const seen=[];RW.sp=2;rvGo(2);RW.turn=1;RW.play=true;rvDirty();const e=performance.now()+2500;while(performance.now()<e&&seen.length<9){if(seen[seen.length-1]!==RW.f)seen.push(RW.f);await T.wait(4)}T.ok('played: it turns and stays in the range',seen.every(f=>f>=2&&f<=5)&&seen.some((f,i)=>i&&f<seen[i-1])&&seen.every((f,i)=>!i||Math.abs(f-seen[i-1])<=2),seen)}
 T.key('p');T.ok('once, there and back: ends where it began',await T.until(()=>!RW.play,6000)&&RW.f===2,[RW.play,RW.f]);RW.once=false;T.key('d');T.ok('D: forwards again',RW.dir==='fwd');T.key('d');T.key('p');T.ok('once, backwards',RW.f===5&&await T.until(()=>!RW.play,6000)&&RW.f===2,RW.f);T.key(' ');T.ok('Space starts it again from the end',RW.play&&RW.f===5,RW.f);RW.once=false;RW.dir='fwd';RW.sp=1;rvRange(null);rvHead();
 /* Ctrl+C */
 const pics=async()=>(await T.calls()).filter(c=>c[0]==='picture'),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));rvGo(8);T.key('c',{ctrlKey:true});T.ok('Ctrl+C: a picture',await T.until(async()=>(await pics()).length===1));
 {const[,w,hh,b]=(await pics())[0],p=bytes(b),q=art(RW.A,8,0).getContext('2d').getImageData(0,0,40,60).data;T.ok('the frame you see, every pixel, clear background',w===40&&hh===60&&p.length===q.length&&p.every((x,i)=>x===q[i])&&p[3]===0,[w,hh])}
 RW.fitted=false;RW.z=3;T.key('C',{ctrlKey:true,shiftKey:true});T.ok('with Shift as large as shown',await T.until(async()=>(await pics()).length===2));{const[,w,hh,b]=(await pics())[1],p=bytes(b),q=art(RW.A,8,0).getContext('2d').getImageData(0,0,40,60).data;let bad=0;for(let y=0;y<180;y++)for(let x=0;x<120;x++)for(let c=0;c<4;c++)if(p[(y*120+x)*4+c]!==q[((y/3|0)*40+(x/3|0))*4+c])bad++;T.ok('sharp edges, every pixel 3 by 3',w===120&&hh===180&&!bad,[w,hh,bad])}
 T.key('c',{ctrlKey:true,repeat:true});await T.wait(150);T.ok('held: once',(await pics()).length===2);{const e=RVE.pane.querySelector('.rvnote .go');e.style.userSelect='text';getSelection().selectAllChildren(e);const ev=new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true,cancelable:true});const was=String(getSelection());RVE.main.dispatchEvent(ev);await T.wait(150);T.ok('selected text wins',!!was&&!ev.defaultPrevented&&(await pics()).length===2,[was,ev.defaultPrevented,(await pics()).length]);getSelection().removeAllRanges()}
 const cm=RW.mode;T.key('c');T.ok('C alone still compares',RW.mode!==cm);RW.mode='one';
 /* on a card, and the lists of keys */
 T.key('Escape');const card=[...document.querySelectorAll('#alist .card')].find(e=>e._a.name==='wave');card.querySelector('.rvopen').focus();await T.until(()=>card._pl&&card._pl.live);{const p=card._pl;T.key('.');const a=p.fr;T.key('.');const b=p.fr;T.key(',');T.ok('comma and full stop on a card',b===(a+1)%24&&p.fr===a,[a,b,p.fr])}
 T.key('z',{ctrlKey:true});T.ok('Ctrl+Z on the cards too',await T.until(()=>MORE.s.notes[0].status==='closed'||/Taken back.*n1/.test(up())),up());
 T.key('?');const h_=T.text('.oakeys');T.ok('in the list of keys',['Ctrl+Z','Ctrl+V','Ctrl+C','Ctrl+Shift+C','Shift+F10','comma, full stop','there and back','Note before and after'].every(x=>h_.includes(x)),h_);T.key('Escape');
"""

GROUPS["menus"] = r"""
 const rc=(e,x,y)=>{const r=e.getBoundingClientRect(),ev=new PointerEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:x==null?r.left+30:x,clientY:y==null?r.top+30:y});e.dispatchEvent(ev);return ev},m=()=>document.querySelector('#pickmenu'),its=()=>[...m().querySelectorAll('button')].map(b=>b.firstElementChild.textContent),pick=t=>[...m().querySelectorAll('button')].find(b=>b.firstElementChild.textContent===t).click(),card=n=>[...document.querySelectorAll('#alist .card')].find(e=>e._a.name===n),mk=n=>markOf(T.anim(n)),gone=()=>T.until(()=>!m(),2000);
 setView('anims');await T.wait(500);const w=()=>card('wave'),ev=rc(w());T.ok('a right click on a card: all that can be done with it',ev.defaultPrevented&&its().join()==='Open in Review,Approve,Reject,Note here,Edit a copy,Export a copy to share\u2026,Export a sprite sheet,Export before / after (prev2),Copy the file,Show in folder,Pin to the top,Add to play together,Put away',m()&&its());
 {const a=w().getBoundingClientRect(),b=m().getBoundingClientRect();T.ok('at the pointer',Math.abs(b.left-(a.left+30))<=2&&Math.abs(b.top-(a.top+30))<=8,[b.left,a.left+30,b.top,a.top+30])}
 T.ok('the first entry has the focus',document.activeElement===m().querySelector('button'));T.key('ArrowDown');T.ok('arrows',document.activeElement.textContent.startsWith('Approve'));T.key('Escape');T.ok('Escape closes',await gone());
 rc(w(),innerWidth-3,innerHeight-3);{const b=m().getBoundingClientRect();T.ok('inside the window at its edge',b.right<=innerWidth-4&&b.bottom<=innerHeight-4&&b.left>=4&&b.top>=4,[b.right,b.bottom,innerWidth,innerHeight])}rc(card('idle'));T.ok('another right click: one menu, for that card',document.querySelectorAll('#pickmenu').length===1);pick('Approve');T.ok('marked from the menu',await T.until(()=>mk('idle')==='approved')&&mk('wave')==='');rc(card('idle'));T.ok('it shows the mark',its()[1]==='Approved: take back'&&m().querySelectorAll('button')[1].classList.contains('on'),its());pick('Approved: take back');T.ok('and takes it back',await T.until(()=>mk('idle')===''));
 document.activeElement.blur();{const r=w().getBoundingClientRect();w().dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+20,clientY:r.top+20}));document.querySelector('#tabs').dispatchEvent(new PointerEvent('contextmenu',{bubbles:true,cancelable:true,button:-1,clientX:1,clientY:1}));T.ok('Shift+F10 with nothing in focus: the card under the pointer',!!m()&&its()[0]==='Open in Review');T.key('Escape');await gone()}
 rc(w());pick('Copy the file');T.ok('copy the file',await T.until(async()=>(await T.calls()).some(c=>c[0]==='files'&&c[1][0]==='wave.webp')));rc(w());pick('Show in folder');T.ok('show in folder',await T.until(async()=>(await T.calls()).some(c=>c[0]==='run'&&/select,.*wave\.webp/.test(c[1]))));
 const old=T.anim('wave').versions[0];CHOICE.set(T.anim('wave').id,{ver:old.key});rc(w());pick('Reject');T.ok('the round the card shows is the one that is marked',await T.until(()=>(marksOf(T.anim('wave'))[old.v]||{}).mark==='rejected')&&mk('wave')==='',marksOf(T.anim('wave')));CHOICE.delete(T.anim('wave').id);await moreApi('undo',{});
 const p=w()._pl;await T.until(()=>p.live);hold(p,true);draw(p,4);rc(w());pick('Note here');T.ok('a note on the frame the card stood on',await T.until(()=>RW.on&&RW.A)&&await T.until(()=>document.activeElement.tagName==='TEXTAREA')&&RW.f===4&&!RW.play,[RW.f,document.activeElement.tagName]);document.activeElement.blur();
 rvFit();const e2=rc(RVE.main);T.ok('on the picture in Review',e2.defaultPrevented&&/^Note here,Copy this frame,Copy it \d+× as large,Approve,Reject,Edit a copy,Copy the file,Show in folder$/.test(its().join()),its());pick('Copy this frame');T.ok('copies the frame',await T.until(async()=>(await T.calls()).some(c=>c[0]==='picture'&&c[1]===40)));
 T.ok('the picture has the focus again',document.activeElement===RVE.main||document.activeElement===document.body,document.activeElement.outerHTML.slice(0,100));rc(RVE.main);const f=RW.f;T.key('.');T.ok('keys do not reach the picture under the menu',RW.f===f&&!!m());T.key('Escape');await gone();T.ok('Escape closes only the menu',RW.on);
 document.activeElement.blur();document.querySelector('#tabs').dispatchEvent(new PointerEvent('contextmenu',{bubbles:true,cancelable:true,button:-1}));T.ok('Shift+F10 with nothing in focus: the menu of the picture',!!m()&&its()[0]==='Note here');T.key('Escape');await gone();T.ok('a right click beside the picture still opens nothing',!rc(document.querySelector('#tabs')).defaultPrevented&&!m());
 rc(RVE.main);pick('Reject');T.ok('marked in Review',await T.until(()=>mk('wave')==='rejected'));const ta=RVE.pane.querySelector('textarea');T.ok('a text field keeps its own menu',!rc(ta).defaultPrevented&&!m());T.key('Escape');T.key('Escape');await T.until(()=>!RW.on);
 modal('x',{title:'x'});rc(w());T.ok('nothing under a dialog',!m());T.key('Escape');await T.wait(50);T.ok('beside a card: nothing',!rc(document.querySelector('#tabs')).defaultPrevented&&!m());
 /* text: only in the app's window, here with a stand-in for it */
 {const said=[],was_=window.pywebview,f=document.querySelector('.oafind'),rows=()=>[...m().querySelectorAll('button')].map(b=>(b.disabled?'-':'')+b.firstElementChild.textContent).join();window.pywebview={api:{win_edit:async k=>{said.push([k,document.activeElement===f,f.selectionStart,f.selectionEnd])}}};
 try{f.value='wave';f.focus();f.setSelectionRange(1,3);T.ok('in a text field: the menu for text',rc(f).defaultPrevented&&!!m()&&rows()==='Cut,Copy,Paste,Select all',m()&&rows());pick('Copy');await gone();T.ok('copy: the field has the focus and the marked part again',JSON.stringify(said)==='[["copy",true,1,3]]',said);
  f.setSelectionRange(4,4);rc(f);T.ok('nothing marked: Cut and Copy are off, the first that works has the focus',rows()==='-Cut,-Copy,Paste,Select all'&&document.activeElement.textContent.startsWith('Paste'),rows());document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));T.ok('the arrows leave out what is off',document.activeElement.textContent.startsWith('Select all'));document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await gone();T.ok('Escape: back in the field, nothing done',document.activeElement===f&&said.length===1);
  f.value='';rc(f);T.ok('empty: only Paste',rows()==='-Cut,-Copy,Paste,-Select all',rows());T.key('Escape');await gone();f.blur();
  rc(w());T.ok('a card keeps its own menu, one only',document.querySelectorAll('#pickmenu').length===1&&its()[0]==='Open in Review');T.key('Escape');await gone();
  {const p=h('textarea',{});modal(h('div',{},p),{title:'x',quick:true});p.value='abc';rc(p);T.ok('in a dialog too',!!m()&&rows()==='-Cut,-Copy,Paste,Select all');T.key('Escape');await gone();T.ok('Escape closes the menu, not the dialog',MODALS.length===1);T.key('Escape');await T.wait(50)}
  {const p=document.querySelector('.view.on h1');getSelection().selectAllChildren(p);const r=getSelection().getRangeAt(0).getClientRects()[0];rc(p,r.left+3,r.top+3);T.ok('on marked text: Copy only',!!m()&&rows()==='Copy');pick('Copy');await gone();T.ok('it is still marked for it',said.length===2&&String(getSelection())===p.textContent,said);T.ok('beside the marked text: nothing',!rc(p,r.left+3,r.bottom+40).defaultPrevented&&!m());getSelection().removeAllRanges()}
 }finally{if(was_)window.pywebview=was_;else delete window.pywebview}}
"""

GROUPS["pasting"] = r"""
 if(!MORE.s.check){T.ok('the made-up project has the drawing check (tools/checkcut.py)',false)}else{const up=()=>document.querySelector('#toasts').textContent,m=()=>document.querySelector('.oamodal'),c=n=>document.querySelector(`.card.req[data-id="anim-wave:${n}"]`),list=async d=>(await T.file(d)).list;
 const pic=(name,col)=>new Promise(r=>{const k=document.createElement('canvas');k.width=60;k.height=80;const g=k.getContext('2d');g.fillStyle='#00ff00';g.fillRect(0,0,60,80);g.fillStyle=col;g.fillRect(10,10,20,30);k.toBlob(b=>r(new File([b],name,{type:'image/png'})),'image/png')});
 const paste=(files,el)=>{const d=new DataTransfer();files.forEach(f=>d.items.add(f));const e=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d});(el||document.activeElement||document.body).dispatchEvent(e);return e};
 const shot=await pic('image.png','#804020'),file=await pic('wave-arm-2.png','#205080');setView('reqs');await T.until(()=>c(2)&&c(2).querySelector('.xpics'));document.querySelector('#rfilter [data-f="all"]').click();await T.wait(500);document.activeElement.blur();
 T.ok('no card under the pointer: it says so and nothing opens',paste([shot]).defaultPrevented&&!m()&&/No request card under the pointer/.test(up()),up());
 const b=n=>c(n).querySelector('button');b(3).focus();T.ok('text on the clipboard is left alone',!paste([]).defaultPrevented&&!m());paste([shot,file]);T.ok('several pictures: it says so and nothing opens',!m()&&/2 pictures were copied/.test(up()),up());paste([new File(['x'],'a.txt',{type:'text/plain'})]);T.ok('no picture: it says so',!m()&&/Only PNG, WebP and JPG/.test(up()));
 paste([shot]);T.ok('onto the card with the focus, as a dropped one',m()&&m().querySelector('select').value==='wave-hand.png'&&/Third|Optional hand/.test(m().textContent),m()&&m().textContent);T.ok('before it is filed it says: pasted, not exact',/Pasted, not exact/.test(m().textContent));paste([file]);T.ok('nothing under the open window',document.querySelectorAll('.oamodal').length===1);
 T.ok('nothing is saved before the owner says so',!(await list('source')).includes('wave-hand.png'));T.btn(m(),'Check and file').click();T.ok('filed',await T.until(()=>/Filed in source/.test(m().textContent)),m().textContent);T.key('Escape');T.ok('the card says it too',await T.until(()=>/pasted, not exact/.test(c(3).textContent)),c(3).textContent.slice(0,300));T.ok('and the sessions read it',/wave-hand\.png.*PASTED, NOT EXACT/.test((await T.file('.pixelhub/REVIEW.md')).text));
 T.key('z',{ctrlKey:true});T.ok('Ctrl+Z takes it back, nothing is lost',await T.until(async()=>!(await list('source')).includes('wave-hand.png'))&&(await list('source/replaced')).some(x=>x.startsWith('wave-hand-'))&&await T.until(()=>!/pasted, not exact/.test(c(3).textContent)),c(3).textContent.slice(0,300));T.ok('gone from what the sessions read',!/wave-hand/.test((await T.file('.pixelhub/REVIEW.md')).text));
 b(2).focus();paste([file]);T.ok('a copied file is that file: no mark',m()&&m().querySelector('select').value==='wave-arm-2.png'&&!/not exact/.test(m().textContent));T.btn(m(),'Check and file').click();await T.until(()=>/Filed in source/.test(m().textContent));T.key('Escape');await T.until(()=>counts(allReqs().find(r=>r.id==='anim-wave:2')).all);T.ok('and none on the card',!/not exact/.test(c(2)?c(2).textContent:''));
 {const x=allReqs().find(r=>r.id==='anim-wave:2'),i=xreq(x).saved[0],bm=async s=>{const im=await createImageBitmap(s),k=new OffscreenCanvas(im.width,im.height),g=k.getContext('2d');g.drawImage(im,0,0);return[im.width,im.height,...g.getImageData(0,0,im.width,im.height).data]},p=await bm(await(await fetch(`/f/${i.id}?v=${i.v}`)).blob()),q=await bm(file);T.ok('the filed one is the copied file, pixel by pixel',p.length===q.length&&p.every((v,k)=>v===q[k]),[p.length,q.length])}
 }
"""


GROUPS["measuring"] = r"""
 await T.open('wave');await T.until(()=>RW.info&&RW.A);RW.play=false;RVE.main.setPointerCapture=()=>{};RW.fitted=false;RW.z=6;rvDirty();await T.wait(120);const R=RVE.main.getBoundingClientRect(),d=RVE.main.width/R.width;
 const at=(x,y,t,o)=>RVE.main.dispatchEvent(new PointerEvent(t,Object.assign({clientX:R.left+(org(0)[0]+(x+.5)*RW.z)/d,clientY:R.top+(org(0)[1]+(y+.5)*RW.z)/d,button:0,buttons:t==='pointerup'?0:1,pointerId:1,bubbles:true,cancelable:true},o||{}))),px=(x,y,t,o)=>RVE.main.dispatchEvent(new PointerEvent(t,Object.assign({clientX:R.left+x,clientY:R.top+y,button:0,buttons:t==='pointerup'?0:1,pointerId:1,bubbles:true,cancelable:true},o||{})));
 /* Shift+drag measures */
 const c0=[RW.cx,RW.cy];at(5,10,'pointerdown',{shiftKey:true});at(9,8,'pointermove',{shiftKey:true});at(14,29,'pointermove',{shiftKey:true});await T.wait(120);T.ok('Shift and drag: wide, high, long, in art pixels',/10 wide, 20 high, 22\.4 long/.test(RVE.hint.textContent),RVE.hint.textContent);T.ok('the picture does not move',RW.cx===c0[0]&&RW.cy===c0[1]);at(14,29,'pointerup',{shiftKey:true});await T.wait(80);T.ok('it stays after letting go',/22\.4 long/.test(RVE.hint.textContent));
 T.key('m');await T.wait(80);at(5,10,'pointerdown',{shiftKey:true});at(7,10,'pointermove',{shiftKey:true});at(7,10,'pointerup',{shiftKey:true});await T.wait(80);T.ok('mirrored: the same size',/3 wide, 1 high/.test(RVE.hint.textContent),RVE.hint.textContent);T.key('m');
 T.key('Escape');await T.wait(80);T.ok('Escape takes only the measure away',RW.on&&!RW.ruler&&!/wide/.test(RVE.hint.textContent));RW.z=60;rvDirty();await T.wait(100);const c1=RW.cx;at(18,30,'pointerdown');at(20,30,'pointermove');at(20,30,'pointerup');T.ok('a plain drag still pans',RW.cx!==c1&&!RW.ruler,[RW.cx,c1]);RW.z=6;RW.cx=c0[0];RW.cy=c0[1];rvDirty();await T.wait(100);
 T.key('x');at(5,10,'pointerdown',{shiftKey:true});at(14,29,'pointermove',{shiftKey:true});at(14,29,'pointerup',{shiftKey:true});T.ok('X still draws the box',!!RW.box&&!RW.ruler,RW.box);RW.box=null;RW.tool='';rvHead();document.activeElement.blur();RVE.main.focus();
 /* lines that stay */
 const L=()=>rvLines();T.ok('no line at first',L().length===0);px(3,R.height/2,'pointerdown');at(12,20,'pointermove');at(12,20,'pointerup');T.ok('pulled out of the left edge',L().length===1&&L()[0][0]==='v',L());const x0=rvLineAt(L()[0],0);T.ok('it lies on an edge between two pixels',(x0-org(0)[0])%RW.z===0,x0);T.ok('and the picture did not move',RW.cx===c0[0]);
 px(R.width/2,3,'pointerdown');at(20,55,'pointermove');at(20,55,'pointerup');T.ok('and out of the top edge',L().length===2&&L()[1][0]==='h',L());const s=JSON.stringify(L());rvGo(9);await T.wait(80);T.ok('the same in every frame',JSON.stringify(L())===s);{const y=rvLineAt(L()[1],0),p=RVE.main.getContext('2d').getImageData(4,Math.round(y),1,1).data;T.ok('it is drawn over the whole width',p[0]===0x19&&p[1]===0xc3&&p[2]===0xd6,[...p])}
 T.ok('kept for the view only',JSON.parse(store.get('rvlines','{}'))[akey(RW.a)].length===2&&!/rvlines/.test((await T.file('.pixelhub/feedback.json')).text));
 const mv=L()[0][1];{const x=(rvLineAt(L()[0],0))/d;px(x,R.height/2,'pointerdown');px(x+4*RW.z/d,R.height/2,'pointermove');px(x+4*RW.z/d,R.height/2,'pointerup')}T.ok('taken hold of and moved',L().length===2&&L().find(l=>l[0]==='v')[1]===mv+4,[mv,L()]);
 T.key('Escape');await T.until(()=>!RW.on);await T.open('idle');await T.until(()=>RW.A);T.ok('another animation has its own',L().length===0,L());T.key('Escape');await T.until(()=>!RW.on);await T.open('wave');await T.until(()=>RW.A);T.ok('back again: they are there',L().length===2);RW.fitted=false;RW.z=6;RW.play=false;RW.cx=c0[0];RW.cy=c0[1];rvDirty();await T.wait(100);
 {const y=rvLineAt(L().find(l=>l[0]==='h'),0)/d;RVE.main.dispatchEvent(new MouseEvent('dblclick',{clientX:R.left+R.width/3,clientY:R.top+y,bubbles:true}))}T.ok('a double click takes it away',L().length===1&&L()[0][0]==='v',L());{const x=rvLineAt(L()[0],0)/d;px(x,R.height/2,'pointerdown');px(2,R.height/2,'pointermove');px(2,R.height/2,'pointerup')}T.ok('and so does dragging it back to the edge',L().length===0,L());
 LN[akey(RW.a)]='broken';T.ok('a broken value is no line',L().length===0);delete LN[akey(RW.a)];T.key('?');T.ok('in the list of keys',/Measure in art pixels/.test(T.text('.oakeys'))&&/A line that stays/.test(T.text('.oakeys')));T.key('Escape');
"""

GROUPS["choosing"] = r"""
 const cards=()=>choCards(),nm=e=>e._a.name,click=(e,o)=>{const t=e.querySelector('h3')||e;for(const k of['pointerdown','mousedown','pointerup','mouseup','click'])t.dispatchEvent(new (k.startsWith('p')?PointerEvent:MouseEvent)(k,Object.assign({bubbles:true,cancelable:true,button:0},o||{})))},bar=()=>document.querySelector('#chobar'),on=()=>cards().filter(e=>e.classList.contains('chosen')).map(nm),mk=n=>markOf(T.anim(n));
 const store_=async()=>{const x=JSON.parse((await T.file('.pixelhub/feedback.json')).text||'{}');return JSON.stringify([x.marks||{},x.log||[]])};setView('anims');await T.wait(500);await T.until(()=>cards().length>1);const all=cards().map(nm),n=Math.min(3,all.length);T.ok('nothing is chosen at first',!on().length&&(!bar()||bar().hidden));
 click(cards()[0],{ctrlKey:true});T.ok('Ctrl and click chooses one, Review stays closed',on().join()===all[0]&&!RW.on&&!bar().hidden&&/^1 chosen/.test(bar().textContent),[on(),bar().textContent]);click(cards()[n-1],{shiftKey:true});T.ok('Shift and click: up to there',on().join()===all.slice(0,n).join(),on());click(cards()[1],{ctrlKey:true});T.ok('Ctrl and click again: out',!on().includes(all[1])&&on().length===n-1,on());click(cards()[1],{ctrlKey:true});
 T.key('Escape');T.ok('Escape: none',!on().length&&bar().hidden);click(cards()[n-1],{ctrlKey:true});click(cards()[0],{shiftKey:true});T.ok('a range upwards',on().length===n,on());
 await moreApi('mark',{anim:akey(T.anim(all[0])),v:T.anim(all[0]).v,mark:'rejected'});await T.until(()=>mk(all[0])==='rejected');T.ok('still chosen after the list was drawn again',on().length===n,on());const s0=await store_();
 T.btn('#chobar','Approve').click();T.ok('one mark for all',await T.until(()=>all.slice(0,n).every(x=>mk(x)==='approved')),all.map(mk));T.ok('and none is chosen any more',await T.until(()=>!on().length&&bar().hidden));T.key('z',{ctrlKey:true});T.ok('Ctrl+Z: all of them in one step',await T.until(()=>mk(all[0])==='rejected'&&all.slice(1,n).every(x=>!mk(x))),all.map(mk));T.ok('the file is as before',await store_()===s0,[await store_(),s0]);
 click(cards()[0],{ctrlKey:true});click(cards()[1],{ctrlKey:true});{const c=cards()[1],r=c.getBoundingClientRect();c.dispatchEvent(new PointerEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+20,clientY:r.top+20}));const m=document.querySelector('#pickmenu'),t=m?[...m.querySelectorAll('button')].map(b=>b.firstElementChild.textContent).join():'';T.ok('the menu speaks of all of them',t==='Approve 2,Reject 2,Take 2 marks back,Choose none',t);[...m.querySelectorAll('button')].find(b=>/Choose none/.test(b.textContent)).click();T.ok('none from the menu',!on().length)}
 click(cards()[0],{ctrlKey:true});setView('reqs');await T.wait(400);setView('anims');await T.wait(400);T.ok('another page: none is chosen',!on().length&&bar().hidden);let e='';try{await moreApi('marks',{items:[{anim:akey(T.anim(all[1])),v:T.anim(all[1]).v},{anim:'gone',v:'1'}],mark:'approved'})}catch(x){e=String(x.message||x)}T.ok('one that is gone: none of them is marked',!!e&&await store_()===s0,[e,await store_(),s0]);
"""


def undoing(make_project, check):
    """Taking back, on the server: the store as before, twenty steps, all or nothing, pictures; and the copied picture's pixels."""
    import base64
    import io
    import json
    import shutil
    import tempfile
    from pathlib import Path
    from PIL import Image
    from PIL.BmpImagePlugin import DibImageFile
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
        store = lambda: json.loads((root / ".pixelhub/feedback.json").read_text(encoding="utf-8"))
        mark = lambda n, m, v=None: do("mark", anim=pm.akey(A[n]), v=v or A[n]["v"], mark=m)
        ok("nothing yet", do("undo")[1].get("none") is True)
        a0 = store()
        mark("wave", "approved")
        st, j = do("undo")
        ok("a mark and back: the store as before, also what was seen and the log", st == 200 and store() == a0 and j["undone"] == "wave: no mark again, not approved", (j.get("undone"), store(), a0))
        for i in range(25):
            mark("wave", ("approved", "rejected")[i % 2])
        n = 0
        while not do("undo")[1].get("none"):
            n += 1
        ok("the last twenty steps, not more", n == 20 and store()["marks"]["wave-rig/wave"][A["wave"]["v"]]["mark"] == "approved", (n, store()["marks"]))
        mark("idle", "approved")
        d = pm.load(root)
        d["marks"]["idle-rig/idle"][A["idle"]["v"]] = {"mark": "rejected", "t": "2026-01-01 10:00"}
        pm.save(root, d)
        was = store()
        st, j = do("undo")
        ok("changed meanwhile: it says so, and nothing is changed", st == 400 and "changed since" in j["error"] and store() == was, j)
        ok("and that step does not block the ones before", do("undo")[1].get("none") is True)
        do("note.add", anim="wave-rig/wave", a=1, b=2, ms0=80, ms1=250, text="one")
        do("note.add", anim="wave-rig/wave", a=3, b=3, ms0=240, ms1=330, text="two")
        ok("a new note is not a step", do("undo")[1].get("none") is True)
        was = store()
        do("note.del", id="n1")
        do("note.set", id="n2", status="closed")
        do("undo")
        st, j = do("undo")
        ok("a deleted note is back in its place with its number", store() == was and "n1" in j["undone"], (j.get("undone"), store()["notes"]))
        do("note.del", id="n1")
        do("note.add", anim="wave-rig/wave", a=5, b=5, ms0=400, ms1=500, text="three")
        do("undo")
        ok("also when another was written since", [x["id"] for x in store()["notes"]] == ["n1", "n2", "n3"])
        # a copied frame: the export's own pixels, in both formats
        got = []
        hub.copy_picture = lambda im: got.append(im)
        src = px.frames(root / "output/bad-rig/bad.webp")
        for f, k in ((6, 1), (6, 5), (0, 2)):
            st, j = do("copy-frame", id=A["bad"]["id"], v=A["bad"]["links"][0]["v"], f=f, zoom=k)
            im = src[f][0]
            big = Image.new("RGBA", (im.width * k, im.height * k))
            big.putdata([im.getpixel((x // k, y // k)) for y in range(big.height) for x in range(big.width)])
            png, dib = hub.picture_formats(got[-1]) if st == 200 else (b"", b"")
            same = st == 200 and Image.open(io.BytesIO(png)).convert("RGBA").tobytes() == big.tobytes() == got[-1].tobytes()
            ok(f"frame {f + 1} at {k}: every pixel, also half-clear and clear ones", same, (st, j))
            q = DibImageFile(io.BytesIO(dib)) if dib else None
            ok(f"frame {f + 1} at {k}: the older format too", q and q.size == big.size and q.convert("RGBA").tobytes() == big.tobytes() and dib[:4] == (124).to_bytes(4, "little") and len(dib) == 124 + big.width * big.height * 4, q and (q.mode, q.size))
        ok("the test picture has half-clear pixels", src[6][0].getpixel((20, 30))[3] == 120)
        for what, b in {"an old render": {"v": "1-1"}, "a frame too far": {"f": 10}, "no whole zoom": {"zoom": 0}, "a huge zoom": {"zoom": 10 ** 6}}.items():
            st, j = do("copy-frame", **{"id": A["bad"]["id"], "v": A["bad"]["links"][0]["v"], "f": 1, "zoom": 1, **b})
            ok(what + " is refused", st == 400 and len(got) == 3, (st, j))
        # pictures
        srcdir = root / "source"
        files = lambda: {p.relative_to(root).as_posix(): p.read_bytes() for p in srcdir.rglob("*") if p.is_file()}

        def data(col):
            im, b = Image.new("RGB", (60, 80), (0, 255, 0)), io.BytesIO()
            im.paste(col, (10, 10, 30, 40))
            im.save(b, "PNG")
            return b.getvalue()
        put = lambda col, **k: do("drop", id="anim-wave:2", name="wave-arm-2.png", data=base64.b64encode(data(col)).decode(), **k)
        f0, d0 = files(), store()
        put((120, 60, 30), pasted=True)
        ok("noted as pasted", store()["drops"][-1].get("pasted") is True and "PASTED, NOT EXACT" in (root / ".pixelhub/REVIEW.md").read_text(encoding="utf-8"))
        f1, d1 = files(), store()
        put((30, 60, 120))
        ok("a copied file is not", "pasted" not in store()["drops"][-1])
        st, j = do("undo")
        ok("a picture that replaced another: the other is back", st == 200 and files()["source/wave-arm-2.png"] == data((120, 60, 30)) and store()["drops"] == d1["drops"], (j, sorted(files())))
        ok("and the one taken back is kept", data((30, 60, 120)) in [v for k, v in files().items() if k.startswith("source/replaced/")])
        do("undo")
        f = files()
        ok("the first one too: source/ as before", {k: v for k, v in f.items() if "/replaced/" not in k} == f0 and store()["drops"] == d0["drops"] and len([k for k in f if "/replaced/" in k]) == 2, sorted(f))
        put((120, 60, 30))
        (srcdir / "wave-arm-2.png").write_bytes(data((1, 2, 3)))
        f2 = files()
        st, j = do("undo")
        ok("a picture changed by a session since stays", st == 400 and "changed since" in j["error"] and files() == f2, j)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return r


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
        except ImportError as e:
            html = repr(e)
        finally:
            builtins.__import__ = real
        ok("without the Review file there is an error, not a page without Review", html == "ImportError('pixelreview')", html[:80])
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
