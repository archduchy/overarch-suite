"""The Timeline view's layout (page/55-timeline.js, the part between TL-PURE-START and TL-PURE-END), run in node:
gaps for skipped days, cards that never overlap, events with no day, flashbacks, the as-of filter, search, lanes,
escaping, and speed on a big book. The view itself is checked in the real window (see the module's notes)."""
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parents[1] / "novelkit"
MOD = KIT / "page" / "55-timeline.js"


def pure_src() -> str:
    src = MOD.read_text(encoding="utf-8")
    m = re.search(r"/\* TL-PURE-START.*?\*/(.*?)/\* TL-PURE-END \*/", src, re.S)
    assert m, "TL-PURE markers missing"
    return m.group(1)


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class TimelineLayout(unittest.TestCase):
    def run_js(self, body: str):
        js = pure_src() + "\nconst out=(()=>{" + body + "})();console.log(JSON.stringify(out));"
        r = subprocess.run(["node", "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_module_parses(self):
        r = subprocess.run(["node", "--check", str(MOD)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_gaps_for_skipped_days(self):
        out = self.run_js("""
          const tl=[1,2,5,105,105].map((d,i)=>({ch:i+1,event:"e"+i,who:[],day:d}));
          const P=TL.prep(tl,[],99,"");const L=TL.layout(P.dated,TL.params("all",1));
          return {gaps:L.gaps.map(g=>[g.from,g.to,g.label,g.w]),days:L.days.map(d=>[d.day,d.x,d.w]),width:L.width}""")
        self.assertEqual([g[:3] for g in out["gaps"]], [[2, 5, "3 days later"], [5, 105, "100 days later"]])
        days = out["days"]
        self.assertEqual(days[1][1], days[0][1] + days[0][2], "day 2 follows day 1 with no gap")
        self.assertTrue(all(g[3] <= 120 for g in out["gaps"]), "a gap is a short marked block, not 100 empty days")
        self.assertLess(out["width"], 1600)

    def test_gap_label_for_long_stretches(self):
        out = self.run_js("return [TL.gapLabel(12),TL.gapAbout(12),TL.gapLabel(36500),TL.gapAbout(36500),TL.gapAbout(90)]")
        self.assertEqual(out, ["12 days later", "", "36,500 days later", "about 100 years", "about 3 months"])

    def test_cards_never_overlap(self):
        out = self.run_js("""
          let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
          const tl=[];for(let i=0;i<2500;i++){const d=Math.floor(rnd()*300);tl.push({ch:1+Math.floor(i/3),event:"x",who:[],day:rnd()<.3?d:Math.floor(i/9)})}
          const P=TL.prep(tl,[],1e9,""),bad=[];let cards=0,checked=0;
          for(const z of [.55,.7,1,1.6,2.5]){const L=TL.layout(P.dated,TL.params("all",z));
            const boxes=L.items.map(it=>TL.cardBox(it,L));cards+=boxes.length;
            /* cards in the same lane: disjoint, with room between */
            const byLane={};L.items.forEach((it,i)=>(byLane[it.lane]=byLane[it.lane]||[]).push(boxes[i]));
            for(const l in byLane){const b=byLane[l];for(let i=1;i<b.length;i++){checked++;if(b[i].left<b[i-1].left+b[i-1].w+L.p.cardGap-1e-6)bad.push([z,l,i])}}
            /* any two cards: rectangles never intersect (checked near each other, sorted by left) */
            const s=boxes.slice().sort((a,b)=>a.left-b.left);
            for(let i=0;i<s.length;i++)for(let j=i+1;j<s.length&&s[j].left<s[i].left+s[i].w;j++){checked++;
              if(s[j].left<s[i].left+s[i].w-1e-6&&s[j].top<s[i].top+s[i].h&&s[i].top<s[j].top+s[j].h)bad.push([z,"rect",i,j])}
            /* cards stay inside their day's column; points in order */
            L.days.forEach(d=>{for(let k=d.first;k<d.first+d.n;k++){const b=boxes[k];if(b.left<d.x||b.left+b.w>d.x+d.w)bad.push([z,"day",d.day,k])}});
            for(let i=1;i<L.items.length;i++)if(L.items[i].x<L.items[i-1].x)bad.push([z,"order",i]);
            if(L.usedA>3||L.usedB>3)bad.push([z,"rows",L.usedA,L.usedB])}
          return {bad:bad.slice(0,5),n:bad.length,cards,checked}""")
        self.assertEqual(out["n"], 0, out["bad"])
        self.assertGreater(out["checked"], 10000)

    def test_stems_pass_behind_few_cards(self):
        """A stem to an outer row would be hidden where a nearer card still covers its x. Cards are placed in waves,
        outer rows first, so that never happens; layout() counts it, and an independent recount agrees."""
        out = self.run_js("""
          const rec=L=>{let c=0;const ends={};for(const it of L.items){const sd=it.lane%2,row=it.lane>>1;
            for(let r=0;r<row;r++){const e=ends[r*2+sd];if(e!=null&&e>it.x-1)c++}ends[it.lane]=TL.cardBox(it,L).left+L.p.cardW}return c};
          const mk=(n,per)=>{const t=[];for(let i=0;i<n;i++)t.push({ch:i+1,event:"e",who:[],day:Math.floor(i/per)});return TL.prep(t,[],1e9,"").dated};
          const r={};for(const [name,per] of [["sparse",2],["day4",4],["dense",12],["crowd",40]]){const L=TL.layout(mk(480,per),TL.params("all",1));
            r[name]={c:L.crossings,recount:rec(L),n:L.items.length,rows:[L.usedA,L.usedB]}}return r""")
        for name, v in out.items():
            self.assertEqual(v["c"], v["recount"], name)
            self.assertEqual(v["c"], 0, (name, v))
            self.assertLessEqual(max(v["rows"]), 3)

    def test_told_later_in_plain_words_and_whole_pixels(self):
        out = self.run_js("""
          const P=TL.prep([{ch:1,event:"a",who:[],day:326},{ch:164,event:"b",who:[],day:-519},{ch:165,event:"c",who:[],day:325}],[{n:165,day:400,flashback:true}],999,"");
          const L=TL.layout(P.dated,TL.params("all",.77)),Ld=TL.layout(P.dated,TL.params("lanes",.33));
          return [P.dated.filter(e=>e.later).map(TL.toldLater),L.items.concat(Ld.items).every(i=>Number.isInteger(i.x)),L.gaps.every(g=>g.w>=g.lw)]""")
        self.assertEqual(out[0], ["Told in chapter 164, but happens 845 days earlier (the story had already reached day 326).",
                                  "Told in chapter 165, but happens 1 day earlier (the story had already reached day 326)."])
        self.assertTrue(out[1], "points sit on whole pixels, so 2 px lines and even dots share a centre")
        self.assertTrue(out[2], "a gap in card view is wide enough for its label")

    def test_markup_classes_dont_meet_base_rules(self):
        """The reverse of the scoping test: a bare class in this module's markup must not be one the base page styles
        (a notch once had class "top", and the app's top bar rule turned it into a wide oval). Reused app components
        are listed on purpose."""
        js = (KIT / "page" / "55-timeline.js").read_text(encoding="utf-8")
        toks = set()
        for m in re.finditer(r'class="([^"$]*)', js):
            toks.update(re.findall(r"[a-zA-Z][\w-]*", m.group(1)))
        reuse = {"card", "av", "xs", "s", "chead", "chn", "clk", "empty", "mute", "pbtn", "seg2", "on", "sep", "lock", "dead"}
        base = re.findall(r"<style[^>]*>(.*?)</style>", (KIT / "bible_page.html").read_text(encoding="utf-8"), re.S)
        base += [f.read_text(encoding="utf-8") for f in (KIT / "page").glob("*.css") if "55-timeline" not in f.name]
        sels = re.findall(r"([^{}]*)\{", "\n".join(base))
        bad = sorted(t for t in toks if not t.startswith("oatl") and t not in reuse
                     and any(re.search(r"\.%s(?![\w-])" % re.escape(t), s) for s in sels))
        self.assertEqual(bad, [])

    def test_missing_zero_repeated_and_string_days(self):
        out = self.run_js("""
          const tl=[{ch:1,event:"a",who:[],day:0},{ch:1,event:"b",who:[]},{ch:2,event:"c",who:[],day:null},
            {ch:2,event:"d",who:[],day:""},{ch:3,event:"e",who:[],day:"spring"},{ch:3,event:"f",who:[],day:NaN},
            {ch:4,event:"g",who:[],day:"12"},{ch:4,event:"h",who:[],day:0},{ch:5,event:"i",who:[],day:-40}];
          const P=TL.prep(tl,[],99,"");const L=TL.layout(P.dated,TL.params("all",1));
          return {dated:P.dated.map(e=>[e.text,e.day]),undated:P.undated.map(e=>e.text),days:L.days.map(d=>[d.day,d.n])}""")
        self.assertEqual(out["undated"], ["b", "c", "d", "e", "f"])
        self.assertEqual(out["dated"], [["i", -40], ["a", 0], ["h", 0], ["g", 12]])
        self.assertEqual(out["days"], [[-40, 1], [0, 2], [12, 1]])

    def test_flashbacks_sit_at_their_day_and_are_marked(self):
        out = self.run_js("""
          const ch=[{n:1,day:1},{n:2,day:5},{n:3,day:10},{n:4,day:3,flashback:true},{n:5,day:11},{n:6,day:12}];
          const tl=[{ch:1,event:"start",who:[],day:1},{ch:2,event:"mid",who:[],day:5},{ch:3,event:"late",who:[],day:10},
            {ch:4,event:"flash",who:[],day:3},{ch:5,event:"memory",who:[],day:2},{ch:5,event:"now",who:[],day:11},
            {ch:6,event:"flag only",who:[],day:12}];
          const ch2=ch.map(c=>c.n===6?{...c,flashback:true}:c);
          const P=TL.prep(tl,ch2,99,"");const L=TL.layout(P.dated,TL.params("all",1));
          const x=t=>L.items.find(i=>i.e.text===t).x;
          return {order:P.dated.map(e=>e.text),later:P.dated.filter(e=>e.later).map(e=>[e.text,e.before]),
                  xs:[x("start"),x("memory"),x("flash"),x("mid"),x("late")]}""")
        self.assertEqual(out["order"], ["start", "memory", "flash", "mid", "late", "now", "flag only"])
        self.assertEqual(out["later"], [["memory", 10], ["flash", 10], ["flag only", 11]])
        self.assertEqual(out["xs"], sorted(out["xs"]), "placed by story day, not by chapter")

    def test_first_chapter_is_never_told_later(self):
        out = self.run_js("""
          const P=TL.prep([{ch:1,event:"night before",who:[],day:0},{ch:1,event:"morning",who:[],day:1}],[{n:1,day:1}],9,"");
          return P.dated.map(e=>e.later)""")
        self.assertEqual(out, [False, False])

    def test_date_label_only_when_it_belongs_to_the_day(self):
        out = self.run_js("""
          const ch=[{n:1,day:1,date:"Monday, morning"}];
          const P=TL.prep([{ch:1,event:"a",who:[],day:0,date:"Monday, morning"},{ch:1,event:"b",who:[],day:1,date:"Monday, morning"}],ch,9,"");
          return [P.dated.map(e=>e.date),TL.daySub([{date:"Monday, day 1, morning"},{date:"Monday, dusk"}]),TL.daySub([{date:"A"},{date:"B, x"}]),TL.daySub([{date:""}])]""")
        self.assertEqual(out, [["", "Monday, morning"], "Monday", "A", ""])

    def test_as_of_filter_and_search(self):
        out = self.run_js("""
          const tl=[{ch:1,event:"Joss wakes",where:"farm",who:["joss"],day:1},{ch:2,event:"Fight",where:"castle",who:["king"],day:2},
            {ch:3,event:"Supper",where:"farm",who:["joss","king"],day:3},{ch:4,event:"Late",who:[],day:9}];
          const name=id=>({joss:"Joss Tanner",king:"Berengar",farm:"Tanner House",castle:"Demon Castle"})[id]||id;
          const r=(n,q)=>TL.prep(tl,[],n,q,name).dated.map(e=>e.text);
          return [r(2,""),r(0,""),r(99,"berengar"),r(99,"tanner house"),r(99,"CH 4"),r(2,"supper"),TL.prep(tl,[],2,"",name).total]""")
        self.assertEqual(out, [["Joss wakes", "Fight"], [], ["Fight", "Supper"], ["Joss wakes", "Supper"], ["Late"], [], 2])

    def test_told_later_ignores_the_search(self):
        out = self.run_js("""
          const tl=[{ch:1,event:"a",who:[],day:9},{ch:2,event:"b",who:[],day:2}];
          return [TL.prep(tl,[],9,"b").dated[0].later,TL.prep(tl,[],9,"").dated.find(e=>e.text==="b").later]""")
        self.assertEqual(out, [True, True])

    def test_lanes_busiest_first(self):
        out = self.run_js("""
          const tl=[{ch:1,event:"1",who:["a","b"],where:"p",day:1},{ch:2,event:"2",who:["b"],where:"q",day:2},
            {ch:3,event:"3",who:["c","b","b"],where:"q",day:3},{ch:4,event:"4",who:["a"],day:4},{ch:5,event:"5",who:["c"],day:5}];
          const P=TL.prep(tl,[],9,"");const L=TL.layout(P.dated,TL.params("lanes",1));
          return [TL.lanes(L.items,"person").map(l=>[l.id,l.idx]),TL.lanes(L.items,"place").map(l=>[l.id,l.idx.length])]""")
        self.assertEqual(out[0], [["b", [0, 1, 2]], ["a", [0, 3]], ["c", [2, 4]]])
        self.assertEqual(out[1], [["q", 2], ["p", 1]])

    def test_fit_zoom_fits(self):
        out = self.run_js("""
          const tl=[];for(let i=0;i<600;i++)tl.push({ch:i+1,event:"e",who:[],day:Math.floor(i/2)});
          const P=TL.prep(tl,[],1e9,"");const r=[];
          for(const [m,w] of [["all",1200],["all",400],["lanes",900],["all",1e7]]){const z=TL.fitZoom(P.dated,m,w);r.push([z,TL.layout(P.dated,TL.params(m==="all"?"all":"lanes",z)).width,w])}
          const small=TL.fitZoom(P.dated.slice(0,3),"all",1200);return {r,small}""")
        for z, width, w in out["r"]:
            self.assertLessEqual(width, max(w, 0) if z > 0.011 else width)
        self.assertEqual(out["small"], 1.6, "a short book fits at full card size")

    def test_escaping(self):
        bad = '<script>alert(1)</script>" onmouseover="x\' &'
        out = self.run_js("""
          const bad=%s;const e={ch:3,text:bad,where:bad,who:[bad,"ok"],day:2,date:bad,later:true,before:4};
          const o={name:x=>x,av:x=>"background:red",ini:x=>x.slice(0,2),isEnt:()=>true};
          return [TL.cardHtml(e,o),TL.tipHtml(e,o),TL.h(bad)]""" % json.dumps(bad))
        for html in out:
            self.assertNotIn("<script", html)
            self.assertNotIn('" onmouseover', html)
            self.assertNotIn("' &", html)
        self.assertIn("&lt;script&gt;", out[0])
        self.assertIn('data-go="e:&lt;script&gt;', out[0])
        self.assertIn("Told later", out[0])

    def test_big_book_layout_is_fast(self):
        out = self.run_js("""
          const tl=[];let s=3;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
          for(let c=1;c<=1200;c++)for(let k=0;k<4;k++)tl.push({ch:c,event:"Something happens "+k,where:"p"+(c%50),who:["c"+(c%250),"c"+((c*7)%250)],day:rnd()<.05?null:c*2+(rnd()<.03?-300:0)});
          const t0=Date.now();const P=TL.prep(tl,[],1200,"");const t1=Date.now();
          const L=TL.layout(P.dated,TL.params("all",1));const t2=Date.now();
          const La=TL.layout(P.dated,TL.params("lanes",1)),ln=TL.lanes(La.items,"person");const t3=Date.now();
          const z=TL.fitZoom(P.dated,"all",1300);const t4=Date.now();
          return {n:P.dated.length,u:P.undated.length,prep:t1-t0,layout:t2-t1,lanes:t3-t2,fit:t4-t3,lanesN:ln.length,width:L.width,z}""")
        self.assertGreater(out["n"], 4000)
        self.assertLess(out["prep"] + out["layout"] + out["lanes"], 400, out)
        self.assertLess(out["fit"], 1500, out)

    def test_css_is_scoped_to_its_own_prefix(self):
        """Every selector names an oatl- class or id, so no rule can reach the base page or another module
        (a bare .tlsp once pushed the title bar's logo off centre)."""
        css = re.sub(r"/\*.*?\*/", "", (KIT / "page" / "55-timeline.css").read_text(encoding="utf-8"), flags=re.S)
        sels = []
        for m in re.finditer(r"([^{}]+)\{", css):
            head = m.group(1).strip()
            if head.startswith("@"):
                continue
            sels += [x.strip() for x in head.split(",") if x.strip()]
        self.assertGreater(len(sels), 40)
        bad = [x for x in sels if not re.search(r"[.#]oatl-", x)]
        self.assertEqual(bad, [], "selectors without an oatl- class or id")
        # and the prefix is ours alone: nothing else in the page or other modules uses an oatl- name
        mine = set(re.findall(r"oatl-[\w-]+", css + MOD.read_text(encoding="utf-8")))
        others = [KIT / "bible_page.html"] + [f for f in (KIT / "page").iterdir() if f.is_file() and not f.name.startswith("55-timeline")]
        for f in others:
            used = mine & set(re.findall(r"oatl-[\w-]+", f.read_text(encoding="utf-8")))
            self.assertEqual(used, set(), f.name)
        # every class the module writes into its HTML is either oatl- or one the base page defines on purpose
        src = MOD.read_text(encoding="utf-8")
        plain = {c for attr in re.findall(r'class="([^"$]*)', src) for c in attr.split() if c and not c.startswith("oatl-")}
        self.assertLessEqual(plain, {"card", "seg2", "pbtn", "mute", "empty", "chead", "av", "xs", "chn", "clk", "sheet",
                                     "on", "odd", "thin", "lane", "later", "below", "above", "hov", "dash", "sep"}, plain)

    def test_static_page_keeps_the_table(self):
        page = (KIT / "bible_page.html").read_text(encoding="utf-8")
        self.assertIn("<th>Ch</th><th>Day</th><th>Where</th><th>Event</th><th>Who</th>", page)
        src = MOD.read_text(encoding="utf-8")
        self.assertIn('if(typeof views!=="object"||typeof views.Timeline!=="function")return;', src)
        self.assertNotIn("—", src, "no em dashes on screen")


if __name__ == "__main__":
    unittest.main()
