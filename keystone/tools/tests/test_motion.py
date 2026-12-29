"The app's motion system (page/95-motion.js + .css):"
import json
import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

KIT = Path(__file__).resolve().parents[1] / "novelkit"
JS = KIT / "page" / "95-motion.js"
CSS = KIT / "page" / "95-motion.css"

# fake elements and animations: an element's "effects" are the animations currently applied to it
HARNESS = r"""
globalThis.window={};
%s
const C=window.__oaMotionCore;
let now=0;const timers=[];
const env=over=>Object.assign({hidden:()=>false,settings:()=>({}),reducedSys:()=>false,
 setTimeout:(f,t)=>{const h={f,at:now+t,on:true};timers.push(h);return h},clearTimeout:h=>{if(h)h.on=false}},over||{});
const tick=ms=>{now+=ms;for(const h of timers.slice())if(h.on&&h.at<=now){h.on=false;h.f()}};
function el(){const e={effects:new Set(),log:[],removed:false,remove(){this.removed=true},
 animate(fr,o){const a={fr,o,state:"running",onfinish:null,oncancel:null,
  cancel(){if(this.state!=="running")return;this.state="cancelled";e.effects.delete(this);if(this.oncancel)this.oncancel()},
  finish(){if(this.state!=="running")return;this.state="finished";e.effects.delete(this);if(this.onfinish)this.onfinish()}};
  e.effects.add(a);e.log.push(a);return a}};return e}
const out={};
%s
console.log(JSON.stringify(out));
"""


def run(body: str) -> dict:
    src = JS.read_text(encoding="utf-8")
    r = subprocess.run(["node", "-"], input=HARNESS % (src, body), capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        raise AssertionError(r.stderr)
    return json.loads(r.stdout.strip().splitlines()[-1])


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class MotionCore(unittest.TestCase):
    def test_module_parses(self):
        subprocess.run(["node", "--check", str(JS)], check=True, capture_output=True)

    def test_full_motion_never_holds_an_end_state(self):
        o = run("""const M=C.makeCore(env()),e=el();
          const a=M.run("v",e,[{opacity:0,translate:"12px 0"},{opacity:1,translate:"0 0"}],{duration:300,delay:300});
          const b=M.run("v",e,[{opacity:0},{opacity:1}],{duration:200});
          out.fills=[a.o.fill,b.o.fill];out.capped=a.o.duration+a.o.delay;out.running=M.running("v");
          tick(1000);out.after=M.running("v");out.effects=e.effects.size;out.forced=M.stats.forced;out.mode=M.mode();""")
        # never "forwards": a stopped animation shows the real state. Always "backwards", also with no delay: a run
        # whose frame is drawn a hair before its start time (after a stall) must show its first frame, not the rest state
        self.assertEqual(o["fills"], ["backwards", "backwards"])
        self.assertLessEqual(o["capped"], 480)
        self.assertEqual(o["running"], 2)
        self.assertEqual((o["after"], o["effects"]), (0, 0))  # the watchdog finished both
        self.assertEqual(o["forced"], 2)
        self.assertEqual(o["mode"], "full")

    def test_only_motion_properties_are_ever_animated(self):
        """Sizes, positions, filters, shadows, colours and backgrounds are never animated; the outline is a clip-path."""
        o = run("""const M=C.makeCore(env()),e=el(),ends=[];
          for(const p of ["height","left","top","filter","boxShadow","backgroundColor","color","background","backgroundPosition"])
           out[p]=M.run("v",e,[{[p]:"1px"},{[p]:"2px"}],{onEnd:h=>ends.push(h)});
          out.ok=!!M.run("v",e,[{transform:"none",translate:"1px 0",scale:"1",rotate:"0deg",opacity:1,clipPath:"inset(0px round 4px)",width:"4px",transformOrigin:"0 0"},{offset:1,easing:"linear"}]);
          out.n=e.log.length;out.refused=M.stats.refused;out.ends=ends.length;out.allowed=C.ALLOWED.sort();""")
        self.assertTrue(o["ok"])
        self.assertEqual(o["n"], 1)  # only the allowed one reached element.animate
        self.assertEqual(o["refused"], 9)
        self.assertEqual(o["ends"], 9)  # a refused run still calls onEnd, so closing elements are never stuck
        self.assertEqual(o["allowed"], sorted(["transform", "translate", "scale", "rotate", "opacity", "clipPath", "width", "transformOrigin", "offset", "easing", "composite",
                                             "--oa-pin"]))  # --oa-pin draws nothing: it keeps a body and its rim shell on the main thread together

    def test_reduced_motion_is_a_short_fade_or_nothing(self):
        for over in ("{reducedSys:()=>true}", "{settings:()=>({reduce_motion:true})}", "{settings:()=>({motion:'reduced'})}"):
            o = run(f"""const M=C.makeCore(env({over})),e=el();let end=null;
              const a=M.run("v",e,[{{opacity:0,translate:"0 8px"}},{{opacity:1,offset:.4}},{{opacity:1,translate:"0 0"}}],{{duration:300,delay:90}});
              out.frames=a.fr;out.dur=a.o.duration;out.delay=a.o.delay;out.mode=M.mode();out.ease=a.o.easing;
              out.moveOnly=M.run("v",e,[{{translate:"40px 0"}},{{translate:"0 0"}}],{{duration:300}});
              out.exit=M.run("x",e,[{{opacity:1}},{{opacity:0}}],{{exit:true,onEnd:h=>end=h}});out.end=end;
              out.still=M.run("x",e,[{{opacity:0}},{{opacity:1}}],{{still:true}});""")
            self.assertEqual(o["mode"], "reduced", over)
            self.assertEqual(o["frames"], [{"opacity": 0}, {"opacity": 1, "offset": 0.4}, {"opacity": 1}])
            self.assertLessEqual(o["dur"], 120)
            self.assertEqual((o["delay"], o["ease"]), (0, "ease"))
            self.assertIsNone(o["moveOnly"])
            self.assertIsNone(o["exit"])
            self.assertEqual(o["end"], "skipped")  # the caller hides the closing element at once
            self.assertIsNone(o["still"])

    def test_off_when_hidden_or_switched_off(self):
        for over in ("{hidden:()=>true}", "{settings:()=>({motion:'off'})}"):
            o = run(f"""const M=C.makeCore(env({over})),e=el();out.a=M.run("v",e,[{{opacity:0}},{{opacity:1}}]);out.n=e.log.length;out.mode=M.mode();""")
            self.assertIsNone(o["a"])
            self.assertEqual((o["n"], o["mode"]), (0, "off"))

    def test_one_curve_and_durations(self):
        # twelfth pass: the unused spring curve is gone; the one curve is EASE, passed to the core as env.ease
        o = run("""const s=C.EASE;
          const M=C.makeCore(env({ease:s})),e=el();const a=M.run("v",e,[{opacity:0},{opacity:1}]);out.used=a.o.easing===s;out.dur=a.o.duration;
          out.long=M.run("v",e,[{opacity:0},{opacity:1}],{duration:5000}).o.duration;out.def=C.DEF;out.spring=typeof C.spring""")
        self.assertEqual(o["spring"], "undefined")
        self.assertTrue(o["used"])
        self.assertTrue(240 <= o["dur"] <= 400)
        self.assertEqual(o["long"], 480)
        self.assertTrue(280 <= o["def"]["slow"] <= 400 and o["def"]["cap"] == 480)

    def test_new_action_interrupts_cleanly(self):
        o = run("""const M=C.makeCore(env()),els=[el(),el(),el()],ends=[];
          for(const e of els)M.run("view",e,[{translate:"30px 0"},{translate:"0 0"}],{onEnd:h=>ends.push(h)});
          M.run("dd",els[0],[{opacity:0},{opacity:1}]);
          out.cancelled=M.cancel("view");out.view=M.running("view");out.dd=M.running("dd");
          out.left=els.map(e=>[...e.effects].filter(a=>a.state==="running").length);out.ends=ends;
          tick(2000);out.forced=M.stats.forced;""")
        self.assertEqual(o["cancelled"], 3)
        self.assertEqual(o["view"], 0)
        self.assertEqual(o["dd"], 1)  # other channels keep going
        self.assertEqual(o["left"], [1, 0, 0])
        self.assertEqual(o["ends"], ["cancelled"] * 3)
        self.assertEqual(o["forced"], 1)  # only the dd one was still running

    def test_thirty_fast_switches_leave_nothing_behind(self):
        o = run("""const M=C.makeCore(env()),all=[],hosts=[];
          for(let i=0;i<30;i++){M.cancel("view");M.dropGhosts("pop");
           const h=el();hosts.push(h);const g=M.addGhost("pop",h,220);
           M.run("pop-exit",el(),[{opacity:1},{opacity:0}],{duration:220,exit:true,onEnd:()=>M.dropGhost(g)});
           for(let k=0;k<16;k++){const e=el();all.push(e);M.run("view",e,[{translate:"40px 0"},{translate:"0 0"}],{duration:360})}
           tick(16)}
          out.duringGhosts=M.ghostCount("pop");out.duringRunning=M.running("view");out.oldHostsRemoved=hosts.slice(0,-1).every(h=>h.removed);
          tick(1000);out.ghosts=M.ghostCount();out.running=M.running();out.stuck=all.filter(e=>e.effects.size).length;out.lastHost=hosts[29].removed;""")
        self.assertEqual(o["duringGhosts"], 1)
        self.assertLessEqual(o["duringRunning"], 16)  # rule C: never more than 16 moving pieces
        self.assertTrue(o["oldHostsRemoved"])
        self.assertEqual((o["ghosts"], o["running"], o["stuck"]), (0, 0, 0))
        self.assertTrue(o["lastHost"])

    def test_finish_all_settles_everything(self):
        o = run("""const M=C.makeCore(env()),e=el(),h=el();M.addGhost("dd",h,100);
          M.run("a",e,[{opacity:0},{opacity:1}],{delay:50});M.run("b",e,[{opacity:0},{opacity:1}]);
          out.n=M.finishAll();out.effects=e.effects.size;out.ghost=h.removed;out.running=M.running();""")
        self.assertEqual(o, {"n": 2, "effects": 0, "ghost": True, "running": 0})

    def test_direction(self):
        o = run("""const ord=["Today","Overview","Graph","Characters","Settings"];
          out.d=[C.direction("Overview","Characters",ord),C.direction("Settings","Today",ord),C.direction("X","Today",ord),C.direction("Graph","Graph",ord)];""")
        self.assertEqual(o["d"], [1, -1, 0, 0])

    def test_pairing_keys_first_then_order_then_nearest(self):
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});
          const olds=[{key:"a",r:r(0,0,100,50)},{key:null,r:r(0,60,100,50)},{key:"c",r:r(0,120,100,50)}];
          out.keyed=C.pair(olds,[{key:"c",r:r(0,0,100,50)},{key:"x",r:r(0,60,100,50)},{key:"a",r:r(0,120,100,50)}]);
          out.more=C.pair(olds.slice(0,1),[{key:null,r:r(0,0,100,50)},{key:null,r:r(0,700,100,50)}]);
          out.none=C.pair([],[{key:"a",r:r(0,0,1,1)}]);
          out.near=C.pair([{key:null,r:r(0,0,10,10)},{key:"z",r:r(900,500,10,10)}],[{key:"z",r:r(0,0,9,9)},{key:null,r:r(0,0,9,9)},{key:null,r:r(880,520,9,9)}]);""")
        self.assertEqual(o["keyed"], [2, 1, 0])  # same piece keeps its key; the unkeyed one takes the free old piece
        self.assertEqual(o["more"], [0, 0])  # more new pieces than old: the extra one comes out of the nearest old piece
        self.assertEqual(o["none"], [-1])  # nothing to come from: the pieces open out of flat bars
        self.assertEqual(o["near"], [1, 0, 1])

    def test_paths_never_cross(self):
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});
          // in the given order the top old box would go to the bottom new one and the bottom one to the top: an X
          out.p=C.pair([{key:null,r:r(0,0,200,100)},{key:null,r:r(0,400,200,100)}],[{key:null,r:r(600,400,200,100)},{key:null,r:r(600,0,200,100)}]);
          out.q=C.pair([{key:null,r:r(0,0,200,100)},{key:null,r:r(600,0,200,100)}],[{key:null,r:r(0,200,200,100)},{key:null,r:r(600,200,200,100)}]);
          let bad=0;for(let k=0;k<300;k++){let s=k*7919+1;const rnd=()=>{s=(s*16807)%2147483647;return s/2147483647};
           const mk=()=>({key:null,r:r(rnd()*1000,rnd()*800,40+rnd()*300,30+rnd()*200)});const n=2+Math.floor(rnd()*7);
           const olds=Array.from({length:n},mk),news=Array.from({length:n},mk),pr=C.pair(olds,news);
           const c=q=>[q.left+q.width/2,q.top+Math.min(q.height,400)/2],seg=i=>[...c(olds[pr[i]].r),...c(news[i].r)];
           const o=(a,b,cc)=>Math.sign((b[0]-a[0])*(cc[1]-a[1])-(b[1]-a[1])*(cc[0]-a[0]));
           for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const p=seg(i),q=seg(j),P0=[p[0],p[1]],P1=[p[2],p[3]],Q0=[q[0],q[1]],Q1=[q[2],q[3]];
            if(o(P0,P1,Q0)*o(P0,P1,Q1)<0&&o(Q0,Q1,P0)*o(Q0,Q1,P1)<0)bad++}}out.bad=bad;""")
        self.assertEqual(o["p"], [1, 0])  # swapped: each box comes from the old box at its own height
        self.assertEqual(o["q"], [0, 1])  # no crossing: reading order kept
        self.assertEqual(o["bad"], 0)  # 300 random screens: no two paths cross

    def test_dialog_and_reader_backdrop_eases_in_and_panel_is_solid(self):
        js = JS.read_text(encoding="utf-8")
        i = js.index("function openPop("); body = js[i:js.index("function closePop(", i)]
        # twelfth pass (review finding 6): the dim runs on the panel's clock (T.warp), not 280 ms against its 440 ms
        self.assertIn('veil("modal",el,T.warp,true)', body)  # the dim and blur start with the dialog
        self.assertIn('clipRun("modal",p,s,{grow:true,duration:T.warp})', body)
        self.assertNotIn('M.run("modal",el,[{opacity:0}', body)  # the dialog's layer is never faded (panel solid)
        self.assertIn('veil("reader",RD,T.warp,true)', js)
        k = js.index("function clipRun("); cr = js[k:js.index("\n", js.index("if(o.grow)", k))]
        self.assertNotIn("opacity:0", cr.split("else")[0])  # an opening panel is solid from its first frame
        self.assertIn(".oa-veiled", CSS.read_text(encoding="utf-8"))

    def test_plan_picks_the_motion_by_what_happened(self):
        """1 same thing new place: slide when it is a short way (reshape if its size changed), else a morph where it
        lands; 2 different thing: morph (a flat bar when the two boxes are nearly the same), out of the old shape pulled
        next to the new box; 3 nothing replaces it (or its trip was cut): squeeze in place; 4 unchanged: still."""
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});
          const olds=[{key:"a",r:r(0,0,400,100)},{key:"b",r:r(0,120,400,100)},{key:"c",r:r(0,240,400,100)},{key:null,r:r(500,0,300,40)},{key:"z",r:r(0,600,400,80)}];
          const news=[{key:"a",r:r(0,0,400,100)},{key:"b",r:r(0,300,400,100)},{key:"c",r:r(0,240,400,300)},{key:"q",r:r(505,4,300,40)},{key:"w",r:r(500,100,300,400)}];
          const P=C.plan(olds,news);out.kinds=P.acts.map(a=>a.kind);out.from=P.acts.map(a=>a.from||null);out.sq=P.squeeze;
          out.far=P.acts.map(a=>!!a.far);out.via=P.acts.map(a=>!!a.via);
          out.short=C.plan([{key:"b",r:r(0,120,400,100)}],[{key:"b",r:r(0,150,400,100)}]).acts[0];
          out.enter=C.plan([],[{key:"a",r:r(10,20,300,200)}]).acts;""")
        self.assertEqual(o["kinds"], ["still", "warp", "warp", "warp", "warp"])
        # b moved 180 px: no slide; it squeezes through a flat bar where it lands, out of a box 40 px above it
        self.assertEqual(o["from"][1], {"left": 0, "top": 260, "width": 400, "height": 100})
        self.assertEqual([o["far"][1], o["via"][1]], [True, True])
        self.assertEqual(o["short"], {"kind": "slide", "o": 0, "from": {"left": 0, "top": 120, "width": 400, "height": 100}})  # 30 px: slides
        self.assertEqual(o["from"][4], {"left": 450, "top": 460, "width": 400, "height": 80})  # a thin bar, centred on the tall card it opens into
        self.assertEqual(o["far"], [False, True, False, False, True])
        # the old spots of the cut trips squeeze away in place
        self.assertEqual(o["sq"], [{"o": 1, "to": 0, "side": "bottom"}, {"o": 4, "to": 2, "side": "bottom"}])
        self.assertEqual(o["enter"], [{"kind": "enter", "o": -1, "from": {"left": 10, "top": 20, "width": 300, "height": 10}}])
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});
          const P=C.plan([{key:"a",r:r(0,0,400,100)},{key:"x",r:r(0,500,400,100)},{key:"y",r:r(900,0,100,100)}],[{key:"a",r:r(0,0,400,300)}]);
          out.sq=P.squeeze;out.kinds=P.acts.map(a=>a.kind);out.same=P.acts[0].same;
          out.via=C.plan([{key:"p",r:r(0,0,400,100)}],[{key:"q",r:r(4,2,400,104)}]).acts[0].via;""")
        self.assertEqual(o["kinds"], ["warp"])
        self.assertTrue(o["same"])  # the same thing resized
        self.assertTrue(o["via"])  # a different thing of about the same size squeezes through a flat bar
        self.assertEqual(o["sq"], [{"o": 1, "to": 0, "side": "bottom"}, {"o": 2, "to": 0, "side": "right"}])  # gives way, away from the new piece

    def test_nothing_travels_far(self):
        'Details left out.'
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});const T=C.TRAVEL;let bad=[],cut=0,slides=0,far=0;
          for(let k=0;k<300;k++){let s=k*48271+3;const rnd=()=>{s=(s*16807)%2147483647;return s/2147483647};
           const mk=(i,p)=>({key:rnd()<.5?p+i:"k"+i,r:r(rnd()*1200,rnd()*900,30+rnd()*400,20+rnd()*300)});const n=1+Math.floor(rnd()*8),m=1+Math.floor(rnd()*8);
           const olds=Array.from({length:n},(_,i)=>mk(i,"o")),news=Array.from({length:m},(_,i)=>{if(i<n&&rnd()<.35){const o=olds[i].r;return{key:olds[i].key,r:r(o.left+(rnd()-.5)*70,o.top+(rnd()-.5)*70,o.width,o.height)}}return mk(i,"n")}),P=C.plan(olds,news);
           P.acts.forEach((a,i)=>{const q=news[i].r,f=a.from;if(!f)return;
            if(a.kind==="slide"){slides++;if(Math.hypot(f.left-q.left,f.top-q.top)>T+1e-6)bad.push(["slide",k,i])}
            const ok=(fl,fw,ql,qw)=>fw>=qw+2*T-1e-6?Math.abs(fl+fw/2-ql-qw/2)<.01:fl>=ql-T-.01&&fl+fw<=ql+qw+T+.01;
            if(!ok(f.left,f.width,q.left,q.width)||!ok(f.top,f.height,q.top,q.height))bad.push(["far",k,i,f,q]);
            if(a.far){far++;const gone=P.squeeze.some(z=>z.o===a.o)||P.merge.some(z=>z.o===a.o);if(!gone&&!P.acts.some((b,j)=>j!==i&&b.o===a.o&&!b.far))bad.push(["kept",k,i]);else cut++}})}
          out.bad=bad.slice(0,3);out.cut=cut;out.slides=slides;out.far=far;out.T=T;
          out.pull=[C.pull(r(0,0,100,50),r(500,400,200,100)),C.pull(r(0,0,900,50),r(500,400,200,100)),C.pull(r(520,410,50,20),r(500,400,200,100))];""")
        self.assertEqual(o["T"], 40)
        self.assertEqual(o["bad"], [])
        self.assertGreater(o["far"], 50); self.assertGreater(o["slides"], 5)  # the random screens do cover both cases
        self.assertEqual(o["pull"][0], {"left": 460, "top": 360, "width": 100, "height": 50})  # next to the box, 40 px out
        self.assertEqual(o["pull"][1], {"left": 150, "top": 360, "width": 900, "height": 50})  # too wide: centred on it
        self.assertEqual(o["pull"][2], {"left": 520, "top": 410, "width": 50, "height": 20})  # already near: unchanged

    def test_ui_changes_in_place(self):
        """No screen-wide or staggered slide-ins, the title never slides, rows move at most TRAVEL px, panels open next
        to themselves, toasts open where they stand. Only the selection pills glide (pillFrames)."""
        js = JS.read_text(encoding="utf-8"); css = re.sub(r"/\*.*?\*/", "", CSS.read_text(encoding="utf-8"), flags=re.S)
        for gone in ("slideWhole", "titleSlide", "*48}px", "*40}px", "*36}px", "translate:\"0 18px\"", "translate:\"0px 24px\"", "shift)"):
            self.assertNotIn(gone, js)
        self.assertIn("function openWhole(", js); self.assertIn("function titleGo(", js)
        i = js.index("function titleGo("); body = js[i:js.index("\n}", i) if "\n}" in js[i:i + 3000] else i + 3000]
        # the title changes in place, shown through windows in its row; only the items after it glide (translate), never
        # the title itself, and no width or clip-path is animated (2026-12-19, "it feels a little bit choppy")
        self.assertIn("winRun(L,go", body); self.assertIn("winRun(L,gn", body)
        self.assertNotIn("M.run(\"chrome\",pt", body); self.assertNotIn("{width:", body); self.assertNotIn("clipPath", body)
        i = js.index("function rowFlip("); self.assertIn("TRAVEL/Math.hypot(dx,dy)", js[i:i + 600])
        i = js.index("function clipRun("); self.assertIn("F=pull(F,o.box||r,TRAVEL)", js[i:i + 900])
        toast = " ".join(re.findall(r"\.oatoast[^{]*\{([^}]*)\}", css))
        self.assertNotRegex(toast, r"translate|transform:\s*(?!none)")
        self.assertIn("@keyframes oa-toast-in", css)

    def test_inside_outline_never_leaves_the_box(self):
        'Details left out.'
        o = run("""let seed=11;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;let out1=0,n=0;
          for(let k=0;k<200;k++){const b={left:rnd()*500,top:rnd()*400,width:40+rnd()*500,height:30+rnd()*400};b.y0=0;b.full=b.height;
           const F={left:rnd()*900-100,top:rnd()*700-100,width:2+rnd()*300,height:2+rnd()*200};
           const f=C.warpClip(F,b,3,12,48,{inside:true,R:12,n:14});
           for(const k of f){const m=/inset\(([-\d.]+)px ([-\d.]+)px ([-\d.]+)px ([-\d.]+)px/.exec(k.clipPath);if(!m)continue;n++;
            out1=Math.max(out1,...m.slice(1).map(x=>Math.max(0,-parseFloat(x))))}}
          out.out=out1;out.n=n;""")
        self.assertGreater(o["n"], 1000)
        self.assertLessEqual(o["out"], 0.01)  # no negative inset: never outside the box

    def test_screen_change_stays_in_the_column(self):
        'Details left out.'
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});const col={left:200,right:1140};let bad=[],n=0,bars=0;
          for(let k=0;k<300;k++){let s=k*48271+5;const rnd=()=>{s=(s*16807)%2147483647;return s/2147483647};
           const box=()=>{const w=30+rnd()*(col.right-col.left-30);return r(col.left+rnd()*(col.right-col.left-w),rnd()*900,w,20+rnd()*300)};
           const nn=1+Math.floor(rnd()*8),m=1+Math.floor(rnd()*8),olds=Array.from({length:nn},(_,i)=>({key:"o"+i,r:box()}));
           const news=Array.from({length:m},(_,i)=>{if(i<nn&&rnd()<.4){const o=olds[i].r;return{key:olds[i].key,r:r(Math.max(col.left,Math.min(col.right-o.width,o.left+(rnd()-.5)*60)),o.top+(rnd()-.5)*60,o.width,o.height)}}return{key:"n"+i,r:box()}});
           const P=C.plan(olds,news,C.TRAVEL,col);
           P.acts.forEach((a,i)=>{const f=a.from,q=news[i].r;if(!f)return;n++;
            if(f.left<col.left-.01||f.left+f.width>col.right+.01)bad.push(["out",k,i,f]);
            if(a.kind==="slide"&&Math.hypot(f.left-q.left,f.top-q.top)>C.TRAVEL+.01)bad.push(["long slide",k,i]);
            if(a.via){bars++;const S=C.warpSamples(f,q,4,8,{via:true,n:14}),ul=Math.min(f.left,q.left),ur=Math.max(f.left+f.width,q.left+q.width),mw=Math.max(f.width,q.width);
             for(const x of S)if(x.left<ul-.01||x.left+x.width>ur+.01||x.width>mw+.01)bad.push(["bar",k,i,x])}})}
          out.bad=bad.slice(0,3);out.n=n;out.bars=bars;
          out.inCol=[C.inCol(r(100,5,300,40),col),C.inCol(r(0,5,1500,40),col),C.inCol(r(600,5,100,40),col)];
          const G=r(300,100,200,100),d=C.rideOf(r(260,130,200,100),G),g=C.rideOf(r(300,100,0,100),G);out.ride=[d.dx,d.dy];out.grow=[g.dx,g.dy];
          const a=C.sideMap([r(0,0,400,100),r(400,0,400,100),r(800,0,400,100)],[r(0,0,600,100),r(600,0,600,100)]),b=C.sideMap([r(0,0,600,100),r(600,0,600,100)],[r(0,0,400,100),r(400,0,400,100),r(800,0,400,100)]);
          out.three2two=[a.from.map(x=>[x.left,x.width]),a.free,a.splits];out.two2three=[b.from.map(x=>[x.left,x.width]),b.free,b.splits];
          out.beside=C.edgeLine(r(400,0,400,100),r(0,0,380,100),null);out.below=C.edgeLine(r(400,0,400,100),r(400,300,400,100),null);""")
        self.assertEqual(o["bad"], [])
        self.assertGreater(o["n"], 500); self.assertGreater(o["bars"], 5)
        self.assertEqual(o["inCol"][0], {"left": 200, "top": 5, "width": 300, "height": 40})  # pushed back in
        self.assertEqual(o["inCol"][1], {"left": 200, "top": 5, "width": 940, "height": 40})  # never wider than the column
        self.assertEqual(o["inCol"][2], {"left": 600, "top": 5, "width": 100, "height": 40})  # inside: unchanged
        self.assertEqual(o["ride"], [-32, 24])  # rides in both directions, capped at 40 px by distance
        self.assertEqual(o["grow"], [0, 0])  # a box growing out of its own edge line does not ride
        # three columns into two: the outer tiles widen, the middle one merges sideways; two into three: one splits
        self.assertEqual(o["three2two"], [[[0, 400], [800, 400]], [1], 0])
        self.assertEqual(o["two2three"][1:], [[], 1]); self.assertEqual(len(o["two2three"][0]), 3)
        self.assertEqual((o["beside"]["width"], o["beside"]["left"]), (0, 380))  # a neighbour beside: a line up and down
        self.assertEqual(o["below"]["height"], 0)  # a neighbour below: a line across

    def test_left_over_tile_closes_beside_its_new_tile(self):
        """2026-12-26, Characters > Readers at 1400 px: a tall old tile merging sideways into a flat new one closes inside
        the rows they share (its line hung half below the new tile's edge); a line that was inside already stays."""
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});
          out.tall=C.sideLine(r(1030,210,316,600),r(28,210,1318,198),1346);
          out.same=C.sideLine(r(400,0,400,100),r(0,0,380,100),380);
          out.apart=C.sideLine(r(400,0,400,100),r(0,300,380,100),380);
          let bad=0;for(let k=0;k<400;k++){const o=r(0,(k*37)%300,100,20+(k*53)%500),n=r(200,(k*71)%300,100,20+(k*29)%400),L=C.sideLine(o,n,200),
           a=Math.max(o.top,n.top),b=Math.min(o.top+o.height,n.top+n.height);if(L.top<o.top-.01||L.top+L.height>o.top+o.height+.02||b>a&&(L.top<a-.01||L.top+L.height>b+.02))bad++}out.bad=bad;""")
        self.assertEqual(o["tall"], {"left": 1346, "top": 210, "width": 0, "height": 198})
        self.assertEqual(o["same"], {"left": 380, "top": 17.5, "width": 0, "height": 65})  # BUD of its height, centred
        self.assertEqual(o["apart"], {"left": 380, "top": 17.5, "width": 0, "height": 65})  # no shared rows: its own middle
        self.assertEqual(o["bad"], 0)

    def test_rows_divide_and_merge_sideways(self):
        'Details left out.'
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});const U=r(100,0,900,80);
          const L=[r(100,0,300,80),r(400,0,300,80),r(700,0,300,80)],F=L.map(x=>C.fanR(x,U));
          out.F=F.map(x=>[+x.left.toFixed(2),+x.width.toFixed(2)]);out.ride=Math.max(...L.map((x,i)=>Math.max(Math.abs(F[i].left-x.left),Math.abs(F[i].left+F[i].width-x.left-x.width))));
          out.join=C.joinOf(F,1,U).inner;out.J=[C.JOIN,C.LEAVEJ,C.FAN,C.TRAVEL];
          out.side=[C.sideBy(L),C.sideBy([r(0,0,100,50),r(0,60,100,50)])];
          out.bud=C.edgeLine(r(400,0,400,100),r(0,0,380,100),null);""")
        F = o["F"]
        self.assertEqual(F[0][0], 100); self.assertAlmostEqual(F[-1][0] + F[-1][1], 1000)  # the row's outline stays
        for a, b in zip(F, F[1:]):
            self.assertAlmostEqual(a[0] + a[1], b[0])  # still joined edge to edge, in order
        self.assertGreater(F[0][1], 300); self.assertLess(F[1][1], 300)  # the seams start nearer the middle
        self.assertLessEqual(o["ride"], o["J"][2] + 1e-6); self.assertLess(o["J"][2], o["J"][3])
        self.assertEqual(o["join"], {"l": True, "t": False, "r": True, "b": False})
        self.assertLess(o["J"][0], 0.6)  # divides from a third of the time, not the last third
        self.assertEqual(o["side"], [True, False])
        self.assertEqual(o["bud"]["width"], 0); self.assertLess(o["bud"]["height"], 100); self.assertGreater(o["bud"]["top"], 0)

    def test_a_change_ends_the_running_one_first(self):
        'Details left out.'
        js = JS.read_text(encoding="utf-8")
        self.assertNotIn("shellNow", js)
        i = js.index("render=function(){"); body = js[i:i + 2400]
        self.assertLess(body.index("settleAll()"), body.index("snap(pre.clip)"))
        i = js.index("function settleAll("); self.assertIn("sweep(", js[i:i + 300])
        for k in ("view", "view-sh", "view-sq", "ctrl", "chrome", "subbar"):
            self.assertIn(f'"{k}"', js[js.index("const CHANGE="):js.index("const CHANGE=") + 120])
        self.assertIn("armWatch()", js[js.index("function watchdog("):js.index("function watchdog(") + 200])
        i = js.index("function makeShell("); self.assertIn("sh._gen===gen", js[i:i + 1800])
        i = js.index("function ctlMove("); body = js[i:js.index("function covers(")]
        self.assertNotIn("translate", body); self.assertIn("covers(gr)", body)
        # since the second frame pass (2026-12-19) the title-row pills change width through a pill window that only
        # translates (ctlPill -> pillRun), never a clip-path or width animation
        self.assertIn("ctlPill(", body); self.assertNotIn("clipRun(", body)
        i = js.index("function pillRun("); body = js[i:js.index("\n/* the samples of a window", i)]
        self.assertNotIn("width:`", body.split("const fa=")[1].split("A.style.transform")[0])
        i = js.index("function morphScreen("); body = js[i:js.index("\nfunction ", i + 20)]
        # since 2026-12-19 ("smooth and like cohesive") the plan is made on groups of boxes, still in the column, and
        # content rides only up and down
        self.assertIn("TRAVEL,col);", body); self.assertIn("rideOf(S[0]", body); self.assertIn("newWin(", body)
        # a change that cuts in starts from the shapes as drawn (read from the shells' progress before settleAll)
        i = js.index("render=function(){"); body = js[i:i + 2400]
        self.assertLess(body.index("drawnNow()"), body.index("settleAll()"))

    def test_one_cohesive_morph(self):
        'Details left out.'
        o = run("""const m=/cubic-bezier\\(([^)]*)\\)/.exec(C.EASE).slice(1)[0].split(",").map(Number);out.ease=m;
          const F={left:10,top:20,width:100,height:10},G={left:0,top:0,width:400,height:300},S=C.warpSamples(F,G,2,14,{one:true,n:10,via:true});
          out.one=S.one;out.n=S.length;out.lin=S.every((s,i)=>Math.abs(s.width-(100+300*s.t))<.02&&Math.abs(s.top-20*(1-s.t))<.02);out.end=[S[10].left,S[10].top,S[10].width,S[10].height];
          let seed=3;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648};let most=0,rowsOk=true,gapOk=true,lineOk=true;
          for(let k=0;k<300;k++){const list=[];let y=0;const rows=1+Math.floor(rnd()*14);
           for(let r=0;r<rows;r++){const n=1+Math.floor(rnd()*4),h=40+rnd()*200,w=(900-16*(n-1))/n;for(let i=0;i<n;i++)list.push({key:"k"+list.length,r:{left:100+i*(w+16),top:y,width:w,height:h}});y+=h+16}
           const gs=C.groupsOf(list);most=Math.max(most,gs.length);if(rows<=C.MAXG&&gs.length!==rows)rowsOk=false;
           for(const g of gs){const rs=g.m.map(i=>list[i].r),gl=C.closeGaps(rs);
            for(let i=0;i<gl.length;i++)for(let j=0;j<gl.length;j++){if(i===j)continue;const a=gl[i],b=gl[j];if(Math.abs(a.top-b.top)<1&&a.left<b.left&&Math.abs(a.left+a.width-b.left)>.01&&b.left-(rs[i].left+rs[i].width)<48&&b.left>a.left+a.width-1){const nb=gl.some((c,q)=>q!==i&&c.left>a.left&&c.left<b.left);if(!nb)gapOk=false}}}
           const col={left:100,right:1000},o2=list[Math.floor(rnd()*list.length)].r,N=list[Math.floor(rnd()*list.length)].r,L=C.edgeLine(o2,N,col);
           if(L.left<col.left-.01||L.left+L.width>col.right+.01||L.top<o2.top-C.TRAVEL-.01||L.top>o2.top+o2.height+C.TRAVEL+.01||(L.width>0&&L.height>0))lineOk=false}
          out.most=most;out.rowsOk=rowsOk;out.gapOk=gapOk;out.lineOk=lineOk;""")
        x1, y1, x2, y2 = o["ease"]
        self.assertEqual((y1, y2), (0, 1))  # speed zero at both ends: no step when it starts or stops
        self.assertTrue(0 < x1 < 1 and 0 < x2 < 1)
        self.assertTrue(o["one"]); self.assertEqual(o["n"], 11); self.assertTrue(o["lin"])  # straight, no flat bar
        self.assertEqual(o["end"], [0, 0, 400, 300])
        self.assertLessEqual(o["most"], 8)
        self.assertTrue(o["rowsOk"]); self.assertTrue(o["gapOk"]); self.assertTrue(o["lineOk"])

    def test_content_ride_is_capped_by_distance(self):
        o = run("""let worst=0;for(const[x,y]of[[400,300],[-90,60],[10,-200],[39,39],[0,0]]){const G={left:100,top:100,width:200,height:100};
           const s={left:G.left+x,top:G.top+y,width:200,height:100};const d=C.shiftAt(s,G,{ax:"l",ay:"t"});worst=Math.max(worst,Math.hypot(d.dx,d.dy))}out.w=worst;""")
        self.assertLessEqual(o["w"], 40.001)

    def test_rim_and_body_share_one_clock(self):
        """A body clip and its rim shell both carry --oa-pin, so neither runs on the compositor ahead of the other."""
        js = JS.read_text(encoding="utf-8"); css = CSS.read_text(encoding="utf-8")
        self.assertIn("@property --oa-pin", css)
        i = js.index("function clipRun("); body = js[i:i + 4000]
        self.assertIn("pin:!!lk", body); self.assertIn("inside:!!lk", body)
        i = js.index("function makeShell("); self.assertIn("pin", js[i:i + 1200])

    def test_fixed_panels_open_through_corner_windows(self):
        """Ninth pass: a menu, dialog or other panel in a fixed layer opens through four translate-only windows (one per
        rounded corner) over a copy that stays on the panel; their cut is exactly the outline at every sample. Tenth pass:
        while the outline is smaller than two corners, window A is scaled so every corner is min(R, w/2, h/2)."""
        o = run("""const n={left:100,top:200,width:400,height:300,y0:0,full:300},r0={left:100,top:200,width:400,height:300};
          const f=C.warpClip({left:180,top:200,width:160,height:10},n,5,12,48,{R:12,inside:true}),S0=f.S,S=C.pwDense(S0,12);
          const RR=12,Wm=Math.ceil(Math.max(...S.map(s=>s.width/C.pwK(s,RR))))+28,Hm=Math.ceil(Math.max(...S.map(s=>s.height/C.pwK(s,RR))))+28;
          const F0=C.pwFrames(S,r0,Wm,Hm,RR),tr=k=>k.transform.match(/-?[\\d.]+/g).map(Number);let worst=0,kw=0,inside=true,rw=0,kmin=1;
          /* also halfway between every two keyframes, as the compositor draws it (each number linear between them) */
          const mid=(x,y)=>{const a=tr(x),b=tr(y);return{transform:a.map((v,i)=>(v+b[i])/2).join(" ")}};const half=L=>L.flatMap((k,i)=>i?[mid(L[i-1],k),k]:[k]);
          const F={fa:half(F0.fa),fb:half(F0.fb),fc:half(F0.fc),fd:half(F0.fd),fk:half(F0.fk)},Sh=S.flatMap((s,i)=>i?[{left:(S[i-1].left+s.left)/2,top:(S[i-1].top+s.top)/2,width:(S[i-1].width+s.width)/2,height:(S[i-1].height+s.height)/2},s]:[s]);
          for(let i=0;i<Sh.length;i++){const[ax,ay,k]=tr(F.fa[i]),[bx,by]=tr(F.fb[i]),[cx,cy]=tr(F.fc[i]),[dx,dy]=tr(F.fd[i]),[kx,ky,ks]=tr(F.fk[i]);
           const A={l:ax,t:ay},B={l:A.l+k*bx,t:A.t+k*by},Cc={l:B.l+k*cx,t:B.t+k*cy},D={l:Cc.l+k*dx,t:Cc.t+k*dy},K={l:D.l+k*kx,t:D.t+k*ky};
           const rs=[A,B,Cc,D].map(w=>({l:w.l,t:w.t,r:w.l+k*Wm,b:w.t+k*Hm})),cut={l:Math.max(...rs.map(r=>r.l)),t:Math.max(...rs.map(r=>r.t)),r:Math.min(...rs.map(r=>r.r)),b:Math.min(...rs.map(r=>r.b))},s=Sh[i];
           worst=Math.max(worst,Math.abs(cut.l-s.left),Math.abs(cut.t-s.top),Math.abs(cut.r-s.left-s.width),Math.abs(cut.b-s.top-s.height));
           kw=Math.max(kw,Math.abs(K.l-r0.left),Math.abs(K.t-r0.top),Math.abs(k*ks-1)*100);kmin=Math.min(kmin,k);
           rw=Math.max(rw,Math.abs(RR*k-Math.min(RR,s.width/2,s.height/2)));
           if(s.left<n.left-.01||s.top<n.top-.01||s.left+s.width>n.left+n.width+.01||s.top+s.height>n.top+n.height+.01)inside=false}
          out.worst=worst;out.kw=kw;out.rw=rw;out.kmin=kmin;out.inside=inside;out.n=S0.length;out.dense=S.length;out.ok=[F0.fa,F0.fb,F0.fc,F0.fd,F0.fk].every(x=>C.allowed(x)&&x.linear&&x[0].offset===0&&x[x.length-1].offset===1);
          out.only=[F0.fa,F0.fb,F0.fc,F0.fd,F0.fk].every(x=>x.every(k=>Object.keys(k).every(p=>p==="transform"||p==="offset")));""")
        self.assertGreater(o["n"], 10)
        self.assertLessEqual(o["worst"], 0.3)  # the four windows cut the outline (px() rounds to 0.1), halfway between keyframes too
        self.assertLessEqual(o["kw"], 0.3)  # the copy never moves nor scales (0.3 % at most halfway): content stays on the panel
        # tenth pass: corners are as round as the outline allows (min(R, w/2, h/2)) from the first frame, the source bar included
        self.assertLess(o["kmin"], 1); self.assertLessEqual(o["rw"], 0.1); self.assertLess(o["dense"], 3 * o["n"])
        self.assertTrue(o["inside"] and o["ok"] and o["only"])
        js = JS.read_text(encoding="utf-8"); css = CSS.read_text(encoding="utf-8")
        i = js.index("function clipRun("); body = js[i:i + 2600]
        self.assertIn("winClip(ch,el,fr,dur,lk,z,o,fin)", body)  # fixed panels take the window path
        i = js.index("function winClip("); w = js[i:js.index("\nfunction clipRun(", i)]
        self.assertIn("oa-winhide", w); self.assertIn("ghostLayer(z)", w); self.assertIn("pwFrames(", w)
        self.assertIn(",false);", w)  # the rim shell is not pinned to the main thread
        self.assertNotIn("pin:true", w); self.assertNotIn("clipPath", w)
        self.assertIn(".oa-pwanc::before", css)
        self.assertIn('querySelectorAll(".oa-pwin")', js)  # the watchdog takes leftover windows back
        i = js.index("function toastBar("); self.assertNotIn("r.right", js[i:i + 120])  # R() boxes have no right edge (NaN outline)

    def test_rules_that_take_the_focus_ring_away_win(self):
        'Details left out.'
        page = re.sub(r"/\*.*?\*/", "", (KIT / "bible_page.html").read_text(encoding="utf-8"), flags=re.S)
        ring = re.findall(r"([^{}]*:focus-visible[^{}]*)\{outline:2px", page)
        self.assertTrue(ring and "#" in ring[0])
        offs = re.findall(r"([^{}]*:focus-visible[^{}]*)\{outline:(?:0|none)", page)
        self.assertGreaterEqual(len(offs), 3)
        for sel in offs:
            self.assertIn(":not(#_)", sel, sel)

    def test_second_row_reshapes_row_to_row(self):
        o = run("""out.k=[[1,1],[0,1],[1,0],[0,0]].map(([a,b])=>C.subPlan(!!a,!!b));
          const f=C.barFrames(100,300,50,400);out.f=f;
          out.mid=[0,.25,.5,.75,1].map(t=>{const x=100+(50-100)*t,w=300+(400-300)*t;return x+w/2});""")
        self.assertEqual(o["k"], ["reshape", "open", "close", "none"])  # row to row = reshape, none to row = open, row to none = close
        self.assertEqual(len(o["f"]), 2)  # straight edges: no leading-edge middle frame
        self.assertEqual(o["f"][0]["width"], "300px"); self.assertEqual(o["f"][1]["width"], "400px")
        self.assertTrue(all(abs(m - 250) < 1e-9 for m in o["mid"]))  # centred (250) at every point of the way

    def test_nothing_passes_its_target_and_comes_back(self):
        'Details left out.'
        o = run("""const r=(l,t,w,h)=>({left:l,top:t,width:w,height:h});let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
          const turns=v=>{let n=0,d=0;for(let i=1;i<v.length;i++){const s=Math.abs(v[i]-v[i-1])<.03?0:Math.sign(v[i]-v[i-1]);if(s&&d&&s!==d)n++;if(s)d=s}return n};
          let over=0,maxTurns=0,viaTurns=0,curves=0;
          for(let k=0;k<300;k++){const F=r(rnd()*800,rnd()*600,4+rnd()*600,4+rnd()*400),G=r(rnd()*800,rnd()*600,4+rnd()*600,4+rnd()*400);
           for(const o of [{},{exit:true},{n:14}]){const S=C.warpSamples(F,G,rnd()*20,rnd()*20,o),E=o.exit?S[S.length-1]:G;
            const ed=[s=>s.left,s=>s.top,s=>s.left+s.width,s=>s.top+s.height];
            for(const f of ed){const v=S.map(f),a=f(F),b=f(E),lo=Math.min(a,b)-.5,hi=Math.max(a,b)+.5;over=Math.max(over,...v.map(x=>Math.max(0,lo-x,x-hi)));maxTurns=Math.max(maxTurns,turns(v))}}
           const V=C.warpSamples(F,G,8,8,{via:true});for(const f of[s=>s.left,s=>s.top+s.height])viaTurns=Math.max(viaTurns,turns(V.map(f)))}
          for(let i=0;i<=100;i++){const t=i/100;if(C.lead(t)>1||C.follow(t)>1||(i&&(C.lead(t)<C.lead(t-.01)||C.follow(t)<C.follow(t-.01))))curves++}
          const p=C.pillFrames(10,40,200,80,0).map(k=>parseFloat(k.transform.slice(10)));out.pill=p;
          out.over=over;out.turns=maxTurns;out.via=viaTurns;out.curves=curves;out.ends=[C.lead(0),C.lead(1),C.follow(0),C.follow(1)];""")
        self.assertLessEqual(o["over"], 0.01)
        self.assertEqual(o["turns"], 0)
        self.assertLessEqual(o["via"], 1)
        self.assertEqual(o["curves"], 0)
        self.assertEqual(o["ends"], [0, 1, 0, 1])
        self.assertEqual(o["pill"], sorted(o["pill"]))

    def test_shell_slices_are_stretched_textures(self):
        o = run("""const S=C.warpSamples({left:0,top:0,width:100,height:10},{left:0,top:0,width:400,height:300},5,16,{n:14});
          const f=C.shellFrames(S,16,20,0,0,true),g=C.shellFrames(S,16,20,0,0);out.unit=[f.Lx,f.Ly];out.longest=[g.Lx,g.Ly];out.n=f.length;out.k=f[0].length;out.ok=f.every(C.allowed);
          out.sh=C.shadowReach("rgba(0, 0, 0, 0.06) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.3) 0px 8px 24px 0px, rgba(255,255,255,.1) 0px 1px 0px 0px inset");""")
        self.assertEqual(o["unit"], [1, 1])  # 1 px edges the GPU stretches (canvas slices): nothing is redrawn
        self.assertEqual(o["longest"], [369, 269])
        self.assertEqual((o["n"], o["k"]), (9, 15))
        self.assertTrue(o["ok"])
        self.assertEqual(o["sh"], 33)

    def test_solo_shell_draws_the_whole_look_and_joins_its_neighbours(self):
        """Eighth pass: one shell per shape carries fill, rim and shadow (10 slices); a joined side reaches into its
        neighbour while the group is joined (no seam), never past r+e, and is back to the box at rest."""
        o = run("""const S=C.warpSamples({left:0,top:0,width:100,height:10},{left:0,top:0,width:400,height:300},5,16,{n:14});
          const P=tr=>{const m=tr.match(/translate\(([-\d.]+)px,([-\d.]+)px\) scale\(([-\d.e]+),([-\d.e]+)\)/);return m.slice(1).map(Number)};
          const a=C.soloFrames(S,16,20,0,0,1);out.n=a.length;out.ok=a.every(C.allowed);
          const J=S.map(s=>Object.assign({},s));J.ext={r:1};const b=C.soloFrames(J,16,20,0,0,1);out.ok2=b.every(C.allowed);
          out.extra=b[1].length-a[1].length;const last=P(b[1][b[1].length-1].transform),plain=P(a[1][a[1].length-1].transform);out.rest=[last,plain];
          const off=b[1].filter(k=>k.offset<1).map(k=>k.offset);out.sorted=off.every((v,i)=>!i||v>=off[i-1]);
          const mid=Math.floor(S.length/2),sm=S[mid],k=Math.min(1,sm.width/32,sm.height/32),w=P(b[1][mid].transform)[2]-(sm.width-2*16*k+1);out.reach=w;out.cap=16*k+20*k;""")
        self.assertEqual(o["n"], 10)
        self.assertTrue(o["ok"] and o["ok2"])
        self.assertEqual(o["extra"], 1)  # one more sample: the reach retracts before the divide ends
        self.assertEqual(o["rest"][0], o["rest"][1])  # at rest exactly the box, no reach
        self.assertTrue(o["sorted"])
        self.assertGreater(o["reach"], 0)
        self.assertLessEqual(o["reach"], o["cap"] + 1e-6)

    def test_joined_group_starts_as_one_union_shape(self):
        """Thirteenth pass: a group joined edge to edge until JOIN is drawn by one union shell, whose samples are the
        tiles' union at every moment up to JOIN; tiles with a gap, an overlap or another height never get one."""
        o = run("""const J=C.JOIN,rs=[{left:0,top:100,width:200,height:120},{left:210,top:100,width:200,height:120},{left:420,top:100,width:200,height:120}];
          const smp=(t,r)=>({t,left:r.left,top:r.top,width:r.width,height:r.height,r:Math.min(12,r.width/2,r.height/2)});
          const mk=(rs,F)=>{const gl=C.closeGaps(rs),U=C.unionOf(rs);return rs.map((q,k)=>[smp(0,C.mapTo(gl[k],U,F)),smp(J,C.mapTo(gl[k],U,C.lerpR(F,U,J))),smp(1,q)])};
          const U=C.unionOf(rs),F={left:0,top:300,width:620,height:0},S=C.unionSamples(mk(rs,F),12);
          out.ok=!!S;out.s=S&&S.map(s=>[s.t,s.left,s.top,s.width,s.height].map(v=>+v.toFixed(2)));out.one=S&&S.one;
          out.want=[[0,0,300,620,0],[J,...[C.lerpR(F,U,J)].map(r=>[r.left,r.top,r.width,r.height])[0].map(v=>+v.toFixed(2))],[1,0,100,620,120]];
          const gap=mk(rs,F).map(S=>S.map(s=>Object.assign({},s)));gap[1][1].left+=6;gap[1][1].width-=6;out.gap=C.unionSamples(gap,12);
          const tall=rs.map(r=>Object.assign({},r));tall[2].height=180;out.tall=C.unionSamples(mk(tall,F),12);
          out.one1=C.unionSamples(mk(rs,F).slice(0,1),12);""")
        self.assertTrue(o["ok"])
        self.assertTrue(o["one"])
        self.assertEqual(o["s"][0], o["want"][0])
        for a, b in zip(o["s"][1], o["want"][1]):
            self.assertAlmostEqual(a, b, places=1)
        self.assertEqual(o["s"][2], o["want"][2])
        self.assertIsNone(o["gap"])
        self.assertIsNone(o["tall"])
        self.assertIsNone(o["one1"])

    def test_pair_from_a_seam_bud_is_one_union(self):
        """Sixteenth pass: two side-by-side tiles that open from one up-and-down bud on their seam (both tiles that line
        at the start) are one union shell until JOIN; a pair of other heights is not."""
        o = run("""const J=C.JOIN,smp=(t,r)=>({t,left:r.left,top:r.top,width:r.width,height:r.height,r:Math.min(12,r.width/2,r.height/2)});
          const mk=rs=>{const gl=C.closeGaps(rs),U=C.unionOf(gl),hb=U.height*.25,F={left:gl[0].left+gl[0].width,top:U.top+(U.height-hb)/2,width:0,height:hb};
           return rs.map((q,k)=>[smp(0,C.mapTo(gl[k],U,F)),smp(J,C.mapTo(gl[k],U,C.lerpR(F,U,J))),smp(1,q)])};
          const rs=[{left:0,top:100,width:300,height:120},{left:316,top:100,width:300,height:120}];
          const S=C.unionSamples(mk(rs),12);out.ok=!!S;out.s0=S&&[S[0].left,S[0].width,S[0].height];
          const odd=[rs[0],{left:316,top:100,width:300,height:160}];out.odd=C.unionSamples(mk(odd),12);""")
        self.assertTrue(o["ok"])
        self.assertEqual(o["s0"][1], 0)
        self.assertAlmostEqual(o["s0"][2], 30, places=1)
        self.assertIsNone(o["odd"])

    def test_outline_starts_as_the_old_shape_and_ends_past_the_box(self):
        o = run("""const n={left:100,top:200,width:400,height:300,y0:0,full:300};
          const f=C.warpClip({left:100,top:200,width:400,height:10},n,5,16,48);out.first=f[0];out.last=f[f.length-1];out.ok=C.allowed(f);out.lin=f.linear;
          const g=C.warpClip({left:600,top:50,width:100,height:40},n,20,16,48);out.g0=g[0];""")
        self.assertTrue(o["ok"] and o["lin"])
        self.assertEqual(o["first"], {"translate": "0px 0px", "clipPath": "inset(0px 0px 290px 0px round 5px)", "offset": 0})  # a flat bar
        self.assertEqual(o["last"], {"translate": "0px 0px", "clipPath": "inset(-48px -48px -48px -48px round 64px)", "offset": 1})  # shadow kept at rest
        self.assertNotEqual(o["g0"]["translate"], "0px 0px")  # away from the piece: moved along to start at the old box

    def test_outline_samples_and_rim_corners(self):
        o = run("""const n={left:100,top:200,width:400,height:300,y0:0,full:300};
          const f=C.warpClip({left:100,top:200,width:400,height:10},n,5,16,48,{R:12});out.S=f.S;""")
        S = o["S"]
        self.assertEqual((S[0]["width"], S[0]["height"]), (400, 10))  # the rim starts on the old shape
        self.assertEqual((S[-1]["width"], S[-1]["height"]), (400, 300))
        self.assertTrue(all(s["r"] <= 12 and s["r"] <= s["height"] / 2 + 1e-9 for s in S))  # the shell's own corners

    def test_content_rides_in_part_by_part_without_overshoot(self):
        o = run("""const F={left:100,top:200,width:300,height:20},G={left:100,top:200,width:600,height:300};
          const S=C.warpSamples(F,G,8,14,{n:24}),an=C.anchorOf(S,G);out.an=an;
          out.head=C.fitAt(S,G,C.leadOf({left:120,top:220,width:500,height:24},an),an,3);
          out.foot=C.fitAt(S,G,C.leadOf({left:120,top:440,width:500,height:24},an),an,3);
          const fr=C.rideFrames(S,G,an,out.head,.14);out.ok=C.allowed(fr);out.lin=fr.linear;out.first=fr[0];out.last=fr[fr.length-1];
          out.ops=fr.map(f=>f.opacity);out.sc=fr.map(f=>+f.scale);
          const cl=C.rideFrames(S,G,an,.2,.14,{left:100,top:200,width:600,height:300});out.clip=cl.every(f=>/^inset\(/.test(f.clipPath));""")
        self.assertEqual(o["an"], {"ax": "l", "ay": "t"})  # reading order: the top left comes in first
        self.assertLess(o["head"], o["foot"])  # the heading has room before the bottom line
        self.assertLess(o["head"], .5)
        self.assertTrue(o["ok"] and o["lin"] and o["clip"])
        self.assertEqual(o["first"]["opacity"], 0)
        self.assertEqual((o["last"]["translate"], o["last"]["opacity"], o["last"]["scale"]), ("0px 0px", 1, "1"))
        self.assertEqual(o["ops"], sorted(o["ops"]))  # never fades back out
        self.assertTrue(all(.9 <= v <= 1 for v in o["sc"]))  # never grows past its size

    def test_pills_slide_and_stretch(self):
        o = run("""out.f=C.pillFrames(10,80,200,120,3);out.l=C.pillFrames(200,120,10,80,0);out.ok=C.allowed(out.f)&&C.allowed(out.l);""")
        f = o["f"]
        self.assertTrue(o["ok"])
        self.assertEqual(f[0], {"transform": "translate(10px,3px)", "width": "80px"})  # its real width: round ends stay round
        self.assertEqual(f[-1], {"transform": "translate(200px,3px)", "width": "120px"})
        self.assertEqual(f[1]["offset"], 0.45)
        x = float(f[1]["transform"].split("(")[1].split("px")[0]); w = float(f[1]["width"][:-2])
        self.assertGreater(x + w, 90 + (320 - 90) * 0.7)  # the leading edge runs ahead, the pill is stretched mid-way
        self.assertGreater(w, 120)

    def test_every_piece_on_screen_or_one_block(self):
        """Bug 2026-12-17: rows 1 to 14 of the Pipeline moved and the rest of the visible rows just stood there. Now a
        list either has all its on-screen items as pieces, or (more than 16) moves as one block."""
        o = run("""const c={left:0,top:0,right:1600,bottom:976};
          const row=(p,i,h,l)=>({id:p+i,parentNode:p,getBoundingClientRect:()=>({left:l||0,right:(l||0)+700,width:700,height:h,top:i*h,bottom:i*h+h})});
          const list=(p,n,h,l)=>Array.from({length:n},(_,i)=>row(p,i,h,l));
          out.cards=C.onScreen(list("a",60,300),c,16).length;
          let asked=0;const big=list("a",5000,300).map(e=>({...e,getBoundingClientRect:()=>{asked++;return e.getBoundingClientRect()}}));
          out.big=C.onScreen(big,c,16).length;out.asked=asked;
          out.tooMany=C.onScreen(list("a",400,38),c,16);""")
        self.assertEqual(o["cards"], 4)  # 976 / 300: all of them, the half-visible last one included
        self.assertEqual(o["big"], 4)
        self.assertLess(o["asked"], 8)  # a huge list is not measured past the fold
        self.assertIsNone(o["tooMany"])  # more than 16 on screen: the caller moves their parent as one block


class NativeSelectPopup(unittest.TestCase):
    """The browser's own <select> list must never open over ours (bug 2026-12-17: F4 opened it; reproduced with trusted
    DevTools-protocol input, see the report). Every path opens #ddmenu instead, and a guard closes any native list."""
    def test_dropdown_block_blocks_every_native_path(self):
        page = (KIT / "bible_page.html").read_text(encoding="utf-8")
        i = page.index("/* ---------- custom dropdown ---------- */")
        block = page[i:page.index("/* ---------- desktop app ---------- */", i)]
        self.assertIn('e.key==="F4"', block)                       # F4 (Alt+Up/Down arrive as ArrowUp/ArrowDown)
        self.assertRegex(block, r'addEventListener\("mousedown",e=>\{const s=[^\n]*\n if\(s\)\{e\.preventDefault\(\)')
        self.assertIn("HTMLSelectElement.prototype.showPicker=", block)
        self.assertIn('s.matches(":open")', block)                  # the guard for any path not handled above
        for ev in ("keydown", "keyup", "mousedown", "click", "touchend", "focusin"):
            self.assertIn(f'"{ev}"', block.split("function ddNative")[1])


BANNED = r"(height|left|top|right|bottom|filter|backdropFilter|boxShadow|box-shadow|background|backgroundColor|backgroundPosition|color|borderRadius)"


class MotionStatic(unittest.TestCase):
    def test_closing_copy_can_fade_and_late_content_is_reaimed(self):
        # sixteenth pass: an important opacity on the panel copy beat the closing's opacity run (dialogs, the reader and
        # toasts vanished whole); content added mid-change or mid-opening re-aims the run instead of snapping at the end
        js = JS.read_text(encoding="utf-8")
        self.assertNotIn('cl.style.setProperty("opacity","1","important")', js)
        self.assertIn("REMO.observe(main", js)
        self.assertIn("REMO.takeRecords()", js)
        self.assertIn("W.mo.observe(el", js)
        self.assertRegex(js, r'clipRun\("toast-"\+el\._oaId,el,toastBar\(r\),\{back:true,grow:true')

    def test_css_durations_and_reduced_rule(self):
        css = CSS.read_text(encoding="utf-8")
        tokens = {k: int(v) for k, v in re.findall(r"--oa-t-([a-z]+):(\d+)ms", css)}
        self.assertTrue({"fast", "small", "mid", "panel", "slow", "exit"} <= set(tokens))
        self.assertTrue(all(120 <= v <= 480 for v in tokens.values()), tokens)
        self.assertTrue(280 <= tokens["slow"] <= 400)
        for v in re.findall(r"(?<![-\w])(\d*\.?\d+)(m?s)\b", re.sub(r"--oa-t-[a-z]+:\d+ms", "", css)):
            self.assertLessEqual(float(v[0]) * (1 if v[1] == "ms" else 1000), 480, v)
        self.assertIn("html.oa-reduced *", css)
        self.assertNotIn("scrollbar-width", css)  # kills ::-webkit-scrollbar styles in Chromium 121+

    def test_openings_on_one_clock(self):
        # twelfth pass (review finding 6): every opening runs on the one duration (T.warp) and the one curve; the CSS
        # openings use --oa-ease (= EASE) and no staged keyframes, and no CSS rule fades opacity on its own curve
        js = JS.read_text(encoding="utf-8"); css = re.sub(r"/\*.*?\*/", "", CSS.read_text(encoding="utf-8"), flags=re.S)
        self.assertNotRegex(js, r"duration:T\.(slow|mid|panel)\b")
        self.assertNotRegex(js, r"veil\([^)]*T\.mid")
        ease = re.search(r'const EASE="([^"]+)"', js).group(1)
        self.assertIn("--oa-ease:" + ease + ";", css)
        self.assertNotIn("--oa-ease-out)", css.split(".oatoast{")[0])  # lens, menu highlight, tooltip, suggestions
        self.assertIn(".sugs.on{animation:oa-open-up var(--oa-t-warp) var(--oa-ease)}", css)
        k = css.index("@keyframes oa-open-up"); body = css[k:css.index("}}", k)]
        self.assertNotIn("animation-timing-function", body); self.assertNotIn("40%", body)
        k = css.index("@keyframes oa-tip"); self.assertNotIn("opacity", css[k:css.index("}}", k)])
        self.assertIn(".tabs .lens{transition:none}", css)

    def test_no_dead_or_measuring_code_in_the_shipped_path(self):
        # twelfth pass (review finding 9): dead code removed; the measuring switches only work in the self-test
        js = JS.read_text(encoding="utf-8"); css = CSS.read_text(encoding="utf-8")
        core = (KIT / "page" / "00-core.js").read_text(encoding="utf-8")
        for gone in ("function chartBuild", "function partsOf", "SPRING", "function spring", "function growFrames", "function titleMorph", "oa-tmorph", "CHART_HIDE"):
            self.assertNotIn(gone, js, gone)
        self.assertNotIn("oa-tmorph", css); self.assertNotIn("_viewHtml", core)
        self.assertIn('variant:()=>window.__selftest&&window.__oaVariant||""', js)
        self.assertIn("!(window.__selftest&&window.__oaClipPath)", js)
        self.assertIn('const surfMode=()=>!window.__selftest?"solo":', js)

    def test_reduced_hint_says_what_reduced_mode_does(self):
        # twelfth pass (review finding 10): reduced mode fades a new view (120 ms) and skips every outline (clip-path)
        # opening, so the Settings hint promises no fade for menus and panels
        js = JS.read_text(encoding="utf-8")
        self.assertIn("A new view comes in with a short fade; menus, panels and dialogs open at once.", js)
        self.assertNotIn("menus and panels appear with a short fade", js)
        o = run("""const M=C.makeCore(env({reducedSys:()=>true})),e=el();out.mode=M.mode();
          out.clip=M.run("v",e,[{clipPath:"inset(40%)"},{clipPath:"inset(0px)"}],{duration:440});
          out.dim=M.run("v",e,[{opacity:0},{opacity:1}],{duration:440,still:true});
          const f=M.run("v",e,[{opacity:0},{opacity:1}],{duration:440});out.fade=f?f.o.duration:null""")
        self.assertEqual(o["mode"], "reduced")
        self.assertIsNone(o["clip"]); self.assertIsNone(o["dim"]); self.assertEqual(o["fade"], 120)

    def test_planning_refocus_finds_the_real_card(self):
        # twelfth pass (review finding 8): mid-change the motion's inert copies come first in the page
        src = (KIT / "page" / "30-planning.js").read_text(encoding="utf-8")
        self.assertIn('document.getElementById("main").querySelector(`[data-pb="${c}"]`)', src)
        self.assertIn("copiesInert:", (KIT / "app.py").read_text(encoding="utf-8"))

    def test_big_pieces_are_copied_without_what_lies_below(self):
        # twelfth pass (review finding 5): a piece over CAP elements is copied (window) and laid again (old screen)
        # without its parts wholly below the visible area; read in the read phase, before any write
        js = JS.read_text(encoding="utf-8")
        self.assertIn("const CAP=1500;", js)
        self.assertIn("cl=cloneSkip(el,el._oaSkip)", js)
        self.assertIn("n.el._oaSkip=bigOf(n.el)?belowOf(n.el,c.bottom+120):null", js)
        self.assertIn("if(bigOf(root))out.rootSkip=belowOf(root,c.bottom+120)", js)
        src = (KIT / "app.py").read_text(encoding="utf-8")
        self.assertIn("copiesCapped:", src)  # the hidden self-test measures it (hold probe)

    def test_css_only_moves_motion_properties(self):
        css = re.sub(r"/\*.*?\*/", "", CSS.read_text(encoding="utf-8"), flags=re.S)
        for decl in re.findall(r"transition(?:-property)?\s*:\s*([^;}]+)", css):
            if decl.strip().startswith("none"):
                continue
            for part in decl.split(","):
                prop = part.strip().split()[0]
                self.assertIn(prop, {"transform", "opacity", "translate", "scale", "rotate"}, decl)
        for body in re.findall(r"@keyframes\s+[\w-]+\s*\{(.*?)\}\s*\}", css, flags=re.S):
            for prop in re.findall(r"([a-z-]+)\s*:", body):
                self.assertIn(prop, {"transform", "opacity", "translate", "scale", "rotate", "clip-path", "animation-timing-function"}, body)

    def test_js_only_moves_motion_properties(self):
        js = JS.read_text(encoding="utf-8")
        # keyframe objects: any "{key:" or ",key:" with a banned key inside the motion's own frames
        frames = re.findall(r"M\.run\((.*?)\);?(?=\n|M\.run|\}\)|$)", js)
        self.assertGreaterEqual(len(frames), 6)  # most opening frames come from clipRun and pillRun (checked through warpClip below)
        for f in frames:
            f = re.sub(r"\{left:[^{}]*?top:[^{}]*?width:[^{}]*?height:[^{}]*?\}", "R", f)  # rectangles, not keyframes
            self.assertNotRegex(f, r"[{,]\s*" + BANNED + r"\s*:", f)
        for fn in ("function pillFrames", "function warpClip", "function rideFrames", "function clipRun", "function openWhole", "function rowFlip", "function morphScreen("):
            i = js.index(fn)
            body = js[i:js.index("\n", js.index("\n", i) + 1) + 400]
            for m in re.finditer(r"[{,]\s*" + BANNED + r"\s*:", body):
                ob = body.rfind("{", 0, m.start() + 1)
                rect = body[ob:].startswith("{left:") and "width:" in body[ob:ob + 140]  # a rectangle, not a keyframe
                self.assertTrue(rect or "cssText" in body[max(0, m.start() - 200):m.start()], (fn, m.group(0)))
        self.assertNotRegex(js, r"fill\s*:\s*\"(forwards|both)\"")
        self.assertIn("if(!allowed(frames))return skip(\"refused\")", js)  # the runtime guard as well

    def test_no_old_screen_and_no_stagger(self):
        js = JS.read_text(encoding="utf-8")
        i = js.index("/* ---------- screen changes"); j = js.index("/* ---------- closing in place")
        screen = js[i:j]
        # the one copy allowed: the leaving chapter slider in the title row (the app needs the real one hidden at once)
        k = js.index("function ghostOf("); g = js[k:js.index("\n", k)]
        self.assertIn('gh.inert=true', g); self.assertIn('setAttribute("aria-hidden","true")', g)
        js = js[:k] + js[k + len(g):]; screen = screen.replace(g, "")
        # windows (2026-12-19, "choppy"): a new piece is shown as a copy in a window that only translates, laid in shallow
        # copies of its parents; those two functions are the only other copies (sixth pass: and the second row's labels,
        # inert and aria-hidden, uncovered by the bar through a pill window: labelsOpen)
        # ninth pass: a fixed panel opening or closing is shown as a copy through its corner windows (cloneFor, winClip)
        for fn in ("function ctxWrap(", "function cloneSkip(", "function newWin(", "function ctlPill(", "function pillRun(", "function labelsOpen(", "function cloneFor(", "function winClip("):
            a = js.index(fn); b = js.index("\nfunction ", a + 5); js = js[:a] + js[b:]
            if fn in screen:
                a = screen.index(fn); b = screen.index("\nfunction ", a + 5); screen = screen[:a] + screen[b:]
        self.assertNotIn("cloneNode", screen)  # old pieces are plain boxes in their colour, never copies of the old screen
        self.assertNotIn("ghostLayer", screen)
        self.assertLessEqual(screen.count("delay:"), 1)  # only the parts of a warping box wait (until the shell holds them)
        self.assertIn("const MAXP=16", js)
        self.assertNotIn("cloneNode", js)  # closing dialogs move the removed node itself, never a copy

    def test_second_row_labels_by_transforms(self):
        # sixth pass: the labels are uncovered by a pill window (transforms) and the old main-thread clip-path is only
        # the fallback for a row scrolled sideways; the copy is inert and hidden from readers, the real labels clickable
        js = JS.read_text(encoding="utf-8")
        a = js.index("function labelsOpen("); body = js[a:js.index("\nfunction ", a + 5)]
        self.assertIn('pillRun("subbar",st,', body); self.assertIn("node:cl", body); self.assertIn("keep:true", body)
        self.assertIn("cl.inert=true", body); self.assertIn('setAttribute("aria-hidden","true")', body)
        self.assertLess(body.index("pillRun("), body.index("clipPath"))
        sub = js[js.index("function subMove("):]; sub = sub[:sub.index("\nfunction ", 5)]
        self.assertNotIn("clipPath", sub)
        css = CSS.read_text(encoding="utf-8")
        self.assertIn("#subtabs.oa-labhide>button:not(#_){opacity:0!important}", css)

    def test_pileup_has_a_sideways_scrolled_run(self):
        # sixth pass: the 4 px regression hid in the full self-test only (a page scrolled a few px sideways when a change
        # starts); the narrow pileup now scrolls it on purpose, and the clip comes before the old boxes are measured
        src = (KIT / "app.py").read_text(encoding="utf-8")
        self.assertIn('runOne("scrolled sideways"', src); self.assertIn("sideNotScrolled", src)
        js = JS.read_text(encoding="utf-8")
        self.assertLess(js.index("{xclip();pre.clip=clipRect()}"), js.index("pre.olds=snap(pre.clip)"))

    def test_module_is_inlined_in_the_app_page(self):
        sys.path.insert(0, str(KIT.parent))
        from novelkit.viewer import render_page
        page = render_page("Keystone", None, app=True)
        self.assertIn("95-motion.js", page)
        self.assertIn("--oa-t-fast", page)


if __name__ == "__main__":
    unittest.main()


class SelftestHidden(unittest.TestCase):
    'Details left out.'

    def test_hidden_by_default(self):
        src = (KIT / "app.py").read_text(encoding="utf-8")
        sel = src[src.index("def selftest("):src.index("def _selftest_books") if src.index("def _selftest_books") > src.index("def selftest(") else None]
        self.assertIn('if not show:\n        _HIDDEN["on"] = True', sel)
        self.assertIn('show="--show" in argv', src)
        self.assertIn('if _HIDDEN["on"]:\n        kw["focus"] = False', src)
        self.assertIn("_hide_window(hwnd)  # before the first Show", src)
        self.assertIn("CalculateNativeWinOcclusion", src)
        main = src[src.index("def main("):]
        self.assertNotIn("_HIDDEN[", main[:main.index("_warm(api)")])
        for k in ('"hidden"', '"foreground"'):
            self.assertIn(f'result.get({k}, {{}}).get("ok")', src)
        cli = (KIT / "cli.py").read_text(encoding="utf-8")
        self.assertIn('"--show"', cli)

    def test_cloak_keeps_logical_state(self):
        sys.path.insert(0, str(KIT.parent.parent))
        from tools.novelkit import app
        calls = []
        old = (app._HIDDEN["on"], app._HIDDEN["cloak"], app._dwm)

        class D:
            def DwmSetWindowAttribute(self, h, a, p, n):
                calls.append(p._obj.value)
        try:
            app._dwm = lambda: D()
            app._HIDDEN["on"] = True
            app._cloak(1, False)
            self.assertEqual(calls[-1], 1)  # the window stays cloaked
            self.assertFalse(app._is_cloaked(1))  # but the app's own state says uncloaked
            app._HIDDEN["on"] = False
            app._cloak(1, False)
            self.assertEqual(calls[-1], 0)
        finally:
            app._HIDDEN["on"], app._HIDDEN["cloak"], app._dwm = old


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class FirstVisitGate(unittest.TestCase):
    """Eleventh pass (coordinator 2026-12-20): the first visit after an app start is a warning under a regression
    ceiling; the warm pass keeps the 50 / 12 ms gate."""

    def verdict(self, first):
        sys.path.insert(0, str(KIT.parent.parent))
        from tools.novelkit import app
        body = "globalThis.window={};" + app._FIRST_VERDICT_JS + f"console.log(JSON.stringify(window.__firstVerdict({json.dumps(first)},{json.dumps(app.FIRST_VISIT_CEILING)})))"
        r = subprocess.run(["node", "-"], input=body, capture_output=True, text=True, encoding="utf-8")
        if r.returncode:
            raise AssertionError(r.stderr)
        return json.loads(r.stdout.strip().splitlines()[-1]), app.FIRST_VISIT_CEILING

    @staticmethod
    def change(name, fm, mx, fps=340, ok=None):
        return {"name": name, "ok": fm <= 50 and mx <= 12 if ok is None else ok, "present": {"firstMoved": fm, "maxAll": mx, "fps": fps}}

    def test_under_fifty_twelve_is_silent(self):
        v, _ = self.verdict([self.change("Today > Overview", 44, 8), self.change("Overview > Today", 38, 4)])
        self.assertTrue(v["ceilOk"])
        self.assertIsNone(v["warn"])

    def test_over_the_gate_but_under_the_ceiling_warns(self):
        v, ceil = self.verdict([self.change("Today > Overview", 72.8, 22.1), self.change("Overview > Today", 38, 4)])
        self.assertTrue(v["ceilOk"])
        self.assertIn("Today > Overview 72.8 / 22.1 ms", v["warn"])
        self.assertNotIn("Overview > Today", v["warn"])
        self.assertEqual(v["worst"]["name"], "Today > Overview")
        self.assertLess(72.8, ceil["firstMoved"]); self.assertLess(22.1, ceil["maxAll"])

    def test_over_the_ceiling_fails(self):
        _, ceil = self.verdict([])
        for fm, mx, fps in ((ceil["firstMoved"] + 1, 10, 340), (40, ceil["maxAll"] + 1, 340), (40, 8, ceil["fps"] - 1)):
            v, _ = self.verdict([self.change("Today > Overview", fm, mx, fps)])
            self.assertFalse(v["ceilOk"], (fm, mx, fps))
            self.assertIn("OVER THE CEILING", v["warn"])

    def test_unmeasured_first_visit_fails(self):
        v, _ = self.verdict([{"name": "Today > Overview", "ok": False, "present": {"ok": False, "why": "no swaps"}}])
        self.assertFalse(v["ceilOk"])

    def test_wiring(self):
        src = (KIT / "app.py").read_text(encoding="utf-8")
        frames = src[src.index('_FRAMES_JS = r"""'):src.index("_FRAMES_ONLY_JS")]
        self.assertIn("C.present.firstMoved<=50&&C.present.maxAll<=12", frames)  # the warm gate is not loosened
        self.assertIn("out.ok=out.warmOk&&out.firstCeilOk", frames)
        self.assertIn("out.firstOk=!out.first||out.first.every(c=>c.ok)", frames)  # the honest 50 / 12 verdict stays
        self.assertIn("fr.firstWarn=", src)
        # a warm retry only for a presented-frame miss with the renderer kept off the CPU, and never silent
        self.assertIn("if(!c.ok&&c.rafOk&&opt.retry!==false&&w!=null&&w>=4)", frames)
        self.assertIn("r.attempts=[att(c),att(r)]", frames)
        self.assertIn("fr.warmRetried=", src)
        # the keyframes are read after the run, never in the change's first frames
        change = frames[frames.index("async function change("):frames.index("C.rafOk=")]
        self.assertLess(change.index("await sleep(Math.round(D*.6)+250)"), change.index("getKeyframes()"))
        # eighteenth pass: the animations are listed 0.4 of the run after the click, never in its first frames
        self.assertLess(change.index("await sleep(Math.round(D*.4))"), change.index("const an=document.getAnimations()"))

    def test_trace_cpu_counts_outer_tasks_only(self):
        sys.path.insert(0, str(KIT.parent.parent))
        from tools.novelkit import app
        ev = [{"ph": "M", "name": "thread_name", "pid": 1, "tid": 2, "args": {"name": "CrRendererMain"}},
              {"ph": "X", "name": "ThreadControllerImpl::RunTask", "pid": 1, "tid": 2, "ts": 1000, "dur": 10000, "tdur": 6000},
              {"ph": "X", "name": "ThreadControllerImpl::RunTask", "pid": 1, "tid": 2, "ts": 2000, "dur": 3000, "tdur": 3000},
              {"ph": "X", "name": "ThreadControllerImpl::RunTask", "pid": 1, "tid": 2, "ts": 20000, "dur": 2000, "tdur": 2000},
              {"ph": "X", "name": "ThreadControllerImpl::RunTask", "pid": 1, "tid": 2, "ts": 500000, "dur": 2000, "tdur": 2000}]
        self.assertEqual(app._trace_cpu(ev, 0), {"CrRendererMain": {"wall": 12.0, "cpu": 8.0, "tasks": 2}})


class WebviewProfile(unittest.TestCase):
    """Fifth pass: the app keeps its WebView2 folder on disk for the shader cache; self-tests never touch it."""

    def test_selftest_uses_a_temp_profile_and_the_app_keeps_its_own(self):
        import os
        import tempfile
        import types
        from unittest import mock
        from tools.novelkit import app
        fake = types.SimpleNamespace(EdgeChrome=type("EdgeChrome", (), {"clear_user_data": lambda self: "deleted"}))
        old = dict(app._HIDDEN)
        try:
            with mock.patch.dict(os.environ, {}, clear=False), mock.patch.dict(sys.modules, {"webview.platforms.edgechromium": fake}):
                os.environ.pop("NOVELKIT_WEBVIEW_PROFILE", None)
                app._HIDDEN["on"] = True
                self.assertEqual(app._profile_kw(), {})  # a hidden self-test: pywebview's own temp folder
                with tempfile.TemporaryDirectory() as d:
                    os.environ["NOVELKIT_WEBVIEW_PROFILE"] = d
                    self.assertEqual(app._profile_kw(), {"storage_path": d})
                    self.assertIsNone(fake.EdgeChrome().clear_user_data())  # kept, not deleted, on close
            self.assertEqual(app.PROFILE, app.ROOT / ".webview")
            self.assertNotIn(app.PROFILE.parent, (app.ROOT / "books", app.ROOT / "appdata"))
        finally:
            app._HIDDEN.update(old)

    def test_shown_selftest_never_uses_the_real_profile(self):
        """Twelfth pass (review findings 4 and 9): --selftest --show is not hidden, but it is still a self-test (its temp
        folder is set), so it gets pywebview's temp folder; the app itself ignores NOVELKIT_WEBVIEW_PROFILE."""
        import os
        import tempfile
        import types
        from unittest import mock
        from tools.novelkit import app
        fake = types.SimpleNamespace(EdgeChrome=type("EdgeChrome", (), {"clear_user_data": lambda self: "deleted"}))
        old_h, old_st = dict(app._HIDDEN), dict(app._ST)
        try:
            with tempfile.TemporaryDirectory() as real, tempfile.TemporaryDirectory() as other, \
                    mock.patch.object(app, "PROFILE", Path(real) / ".webview"), \
                    mock.patch.dict(os.environ, {}, clear=False), mock.patch.dict(sys.modules, {"webview.platforms.edgechromium": fake}):
                os.environ.pop("NOVELKIT_WEBVIEW_PROFILE", None)
                app._HIDDEN["on"] = False
                app._ST.clear()
                app._ST["tmp"] = Path(other)  # selftest(show=True) sets this before webview.start
                self.assertEqual(app._profile_kw(), {})
                self.assertFalse(app.PROFILE.exists())
                os.environ["NOVELKIT_WEBVIEW_PROFILE"] = str(app.PROFILE)  # naming the app's own profile changes nothing
                self.assertEqual(app._profile_kw(), {})
                self.assertFalse(app.PROFILE.exists())
                app._ST.clear()  # the real app: its own folder, whatever the variable says
                os.environ["NOVELKIT_WEBVIEW_PROFILE"] = other
                self.assertEqual(app._profile_kw(), {"storage_path": str(app.PROFILE)})
        finally:
            app._HIDDEN.clear(); app._HIDDEN.update(old_h)
            app._ST.clear(); app._ST.update(old_st)


class OverlayGate(unittest.TestCase):
    'Details left out.'

    def test_gate_wired_and_not_loosened(self):
        src = (KIT / "app.py").read_text(encoding="utf-8")
        self.assertIn("OVERLAY_MAX = 60", src)
        self.assertIn("BRIGHT_MAX = 1.0", src)
        self.assertIn("BRIGHT_SPREAD = 2.0", src)
        ol = src[src.index('_OVERLAY_JS = r"""'):src.index("_OVERLAY_ONLY_JS")]
        self.assertIn("C.ok=C.maxOther<=LIM.area&&", ol)
        self.assertIn("C.bright.ok=!why&&held&&!trs.size&&C.bright.maxDm<=LIM.bright&&C.bright.maxDsd<=LIM.spread", ol)
        self.assertIn('result.get("overlay", {}).get("ok")', src)  # counted in the full self-test
        self.assertIn('"overlay" in argv', src)

    def test_old_content_sits_among_the_shapes(self):
        js = JS.read_text(encoding="utf-8")
        self.assertIn("function backRun(", js)  # new text brings the canvas over old content
        self.assertIn("function backOf(", js)   # a see-through piece blends over what is behind it
        self.assertIn("op=opOf(el)", js)
        css = CSS.read_text(encoding="utf-8")
        self.assertIn(".oa-lv.oa-lvlo>:nth-child(1)", css)
        self.assertIn(".oa-notr:not(#_){transition:none!important}", css.replace(".oa-bare:not(#_),.oa-winhide:not(#_),", ""))

    def test_logo_symbol_is_the_book_and_the_dot(self):
        page = (KIT / "bible_page.html").read_text(encoding="utf-8")
        sym = page[page.index('<symbol id="oamark"'):page.index("</symbol>", page.index('<symbol id="oamark"'))]
        self.assertEqual(sym.count("<path"), 2)   # one book per theme
        self.assertEqual(sym.count("<circle"), 2) # one dot per theme
        self.assertIn("M128,131.9 A528 528 0 0 1 512,236.0 A528 528 0 0 1 896,131.9", sym)


class PillFontNeutral(unittest.TestCase):
    'Details left out.'

    def test_pill_wrappers_inherit_font_style(self):
        js = JS.read_text(encoding="utf-8")
        start = js.index("function pillRun(")
        body = js[start:js.index("\nfunction ", start + 1)]
        sets = re.findall(r"\b([A-Z])\.style\.cssText=(.{0,80})", body)
        names = {n for n, _ in sets}
        self.assertTrue({"A", "B", "C", "W"} <= names, names)
        for n, rhs in sets:
            if n == "B":  # B is an <i> only when a node is copied; otherwise it is a clone of the real button
                self.assertIn('o.node?"font-style:inherit;font-weight:inherit;"', rhs)
            else:
                self.assertIn("font-style:inherit;font-weight:inherit;", rhs[:60], n)
        # no other <i> made in pillRun without a font-neutral style
        self.assertEqual(body.count('createElement("i")'), 4)

    def test_fonts_gate_wired(self):
        src = (KIT / "app.py").read_text(encoding="utf-8")
        self.assertIn("_HANDOVER_JS = _HANDOVER_JS + \"\\n\" + _FONTHAND_JS", src)
        self.assertIn('only==="fonts"', src)
        self.assertIn("!!(out.fonts&&out.fonts.ok)", src)
