"""Writes dashboard.html: one self-contained file (data inlined, no network, no libraries)."""
import json
from pathlib import Path

TEMPLATE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Webnovel trends - __DATE__</title>
<style>
:root{--bg:#f6f7f9;--fg:#1c2330;--mut:#667;--card:#fff;--ac:#2b6cb0;--ln:#dde1e8}
@media(prefers-color-scheme:dark){:root{--bg:#14171c;--fg:#e6e9ee;--mut:#9aa3b2;--card:#1d222b;--ac:#6aa7ff;--ln:#2d3440}}
body{margin:0;font:14px/1.4 system-ui,Segoe UI,sans-serif;background:var(--bg);color:var(--fg)}
header{padding:12px 20px;border-bottom:1px solid var(--ln);background:var(--card);display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
h1{font-size:18px;margin:0}.mut{color:var(--mut);font-size:12px}
nav{display:flex;gap:4px;padding:8px 20px;flex-wrap:wrap}
nav button{border:1px solid var(--ln);background:var(--card);color:var(--fg);padding:6px 12px;border-radius:6px;cursor:pointer}
nav button.on{background:var(--ac);color:#fff;border-color:var(--ac)}
main{padding:0 20px 40px}section{display:none}section.on{display:block}
table{border-collapse:collapse;width:100%;background:var(--card);margin:8px 0 20px}
th,td{padding:5px 8px;border-bottom:1px solid var(--ln);text-align:left;vertical-align:top}
th{cursor:pointer;position:sticky;top:0;background:var(--card);white-space:nowrap;font-size:12px}
td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
a{color:var(--ac);cursor:pointer;text-decoration:none}a:hover{text-decoration:underline}
.tag{display:inline-block;background:var(--bg);border:1px solid var(--ln);border-radius:10px;padding:0 6px;margin:1px;font-size:11px}
.up{color:#1a8f3c}.dn{color:#c0392b}input,select{padding:5px 8px;border:1px solid var(--ln);border-radius:6px;background:var(--card);color:var(--fg)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:12px}.card{background:var(--card);border:1px solid var(--ln);border-radius:8px;padding:10px}
svg text{fill:var(--mut);font-size:10px}.note{color:var(--mut);font-size:12px;margin:4px 0}
</style></head><body>
<header><h1>Webnovel trends</h1><span class="mut">snapshot __DATE__ &middot; __NB__ books tracked &middot; __ND__ day(s) of history &middot; local file, no network</span></header>
<nav id="nav"></nav><main id="main"></main>
<script>
const D=__DATA__;
const $=(s,e=document)=>e.querySelector(s), fmt=n=>n==null?'':(n>=1e6?(n/1e6).toFixed(2)+'M':n>=1e4?(n/1e3).toFixed(1)+'K':(+n).toLocaleString());
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const B=Object.fromEntries(D.books.map(b=>[b.id,b]));
const tabs=[['up','Up & coming'],['trend','Trending'],['pop','Popular'],['tags','Tags & gaps'],['auth','Authors'],['books','Books'],['boards','Boards']];
function chg(v){return v==null?'':`<span class="${v>0?'up':v<0?'dn':''}">${v>0?'▲':v<0?'▼':''}${Math.abs(v)||''}</span>`}
function table(cols,rows,opts={}){ // cols: [label,fn(row)->html,numeric?,sortfn?]
  const id='t'+Math.random().toString(36).slice(2);let sortI=-1,asc=false;
  const el=document.createElement('div');
  function draw(){let r=rows.slice();if(sortI>=0){const f=cols[sortI][3]||(x=>cols[sortI][1](x));r.sort((a,b)=>{let x=f(a),y=f(b);x=x==null||x===''?-Infinity:x;y=y==null||y===''?-Infinity:y;return (x>y?1:x<y?-1:0)*(asc?1:-1)})}
    el.innerHTML='<table><thead><tr>'+cols.map((c,i)=>`<th data-i="${i}">${c[0]}${i===sortI?(asc?' ▲':' ▼'):''}</th>`).join('')+'</tr></thead><tbody>'+
    r.slice(0,opts.limit||200).map(x=>'<tr>'+cols.map(c=>`<td class="${c[2]?'n':''}">${c[1](x)??''}</td>`).join('')+'</tr>').join('')+'</tbody></table>';
    el.querySelectorAll('th').forEach(th=>th.onclick=()=>{const i=+th.dataset.i;asc=(i===sortI)?!asc:false;sortI=i;draw()})}
  draw();return el}
const bookLink=b=>`<a onclick="openBook('${b.id}')">${esc(b.t)}</a>`;
const tagsHtml=b=>(b.tg||[]).slice(0,6).map(t=>`<span class="tag">${esc(t)}</span>`).join('');
const baseCols=[['Book',b=>bookLink(b)+'<div class="mut">'+esc(b.a)+' · '+esc(b.g||b.k)+'</div>',0,b=>b.t],['Tags',tagsHtml,0,null],
 ['Age d',b=>b.age,1,b=>b.age],['Ch',b=>fmt(b.ch),1,b=>b.ch],['Views',b=>fmt(b.v),1,b=>b.v],['Views/day',b=>fmt(b.vpd),1,b=>b.vpd],
 ['Views/ch',b=>fmt(b.vpc),1,b=>b.vpc],['Rating',b=>b.rt?b.rt.toFixed(2)+' ('+b.rc+')':'',1,b=>b.rt],['Best rank',b=>b.br_now??'',1,b=>b.br_now==null?null:-b.br_now]];
const views={
 up(){const d=document.createElement('div');
  d.innerHTML='<p class="note">Breakout score (0-100) = 40% growth (views/day) + 25% views per chapter + 20% youth + 15% 7-day rank momentum, percentile-ranked among books launched in the last 180 days. Growth is lifetime views/day until a book has two readings; <b>__GROWTHNOTE__</b></p>';
  const young=D.books.filter(b=>b.bo!=null).sort((a,b)=>b.bo-a.bo);
  d.append(Object.assign(document.createElement('h3'),{textContent:'Highest breakout score'}));
  d.append(table([['Score',b=>b.bo,1,b=>b.bo],...baseCols,['Charting',b=>b.ch_now?'yes':'',0,b=>b.ch_now?1:0]],young));
  const fresh=D.books.filter(b=>b.age!=null&&b.age<=30&&b.v).sort((a,b)=>(b.vpd||0)-(a.vpd||0));
  d.append(Object.assign(document.createElement('h3'),{textContent:'New arrivals (launched <= 30 days ago) by growth'}));
  d.append(table(baseCols,fresh));
  const disc=D.books.filter(b=>!b.ch_now&&b.disc&&b.v).sort((a,b)=>(b.vpd||0)-(a.vpd||0));
  d.append(Object.assign(document.createElement('h3'),{textContent:'Not charting yet but surfaced on homepage / browse'}));
  d.append(table(baseCols,disc));return d},
 trend(){const d=document.createElement('div');
  const sel=document.createElement('select');D.boards.filter(x=>/season|bi_annual\/power|best_sellers/.test(x.board)&&!/all_time/.test(x.board)).forEach(x=>sel.add(new Option(x.board,x.board)));
  const holder=document.createElement('div');
  const show=()=>{holder.innerHTML='';const rows=D.rows.filter(r=>r.board===sel.value).map(r=>({...B[r.id],...r,id:r.id}));
    holder.append(table([['#',r=>r.rank,1,r=>-r.rank],['1d',r=>chg(r.c1),1,r=>r.c1],['7d',r=>chg(r.c7),1,r=>r.c7],['Days on board',r=>r.dob,1,r=>r.dob],['Score',r=>esc(r.score),1,r=>r.sv],...baseCols],rows))};
  sel.onchange=show;d.append(sel);d.append(holder);show();
  d.append(Object.assign(document.createElement('h3'),{textContent:'Biggest climbers (7 days, any chart)'}));
  d.append(table([['Climb 7d',b=>chg(b.cl7),1,b=>b.cl7],['Climb 1d',b=>chg(b.cl1),1,b=>b.cl1],...baseCols],D.books.filter(b=>b.cl7>0).sort((a,b)=>b.cl7-a.cl7)));return d},
 pop(){const d=document.createElement('div');
  d.innerHTML='<p class="note">Books on all-time and annual boards, by total views.</p>';
  d.append(table([...baseCols,['Boards',b=>Object.keys(b.bn||{}).filter(x=>/all_time|annual/.test(x)).map(x=>x.replace('novel/','n/').replace('fanfic/','f/')+' #'+b.bn[x]).join('<br>')]],D.books.filter(b=>Object.keys(b.bn||{}).some(x=>/all_time|annual/.test(x))).sort((a,b)=>(b.v||0)-(a.v||0))));return d},
 tags(){const d=document.createElement('div');
  d.innerHTML='<p class="note">Supply = how many tracked books use the tag. Chart share = share of charting books with the tag. <b>Gap</b> = chart share / supply share (above 1 = readers reward it more than writers supply it). Pairs: charting rate vs the overall rate (lift &gt; 1).</p>';
  for(const k of Object.keys(D.aggs.tags)){
   d.append(Object.assign(document.createElement('h3'),{textContent:'Tags - '+k}));
   d.append(table([['Tag',r=>esc(r.tag),0,r=>r.tag],['Books',r=>r.books,1,r=>r.books],['Supply %',r=>r.supply_share,1,r=>r.supply_share],['Views share %',r=>r.views_share,1,r=>r.views_share],['Charting',r=>r.charting,1,r=>r.charting],['Chart share %',r=>r.chart_share,1,r=>r.chart_share],['Median views/day',r=>fmt(r.median_growth_vpd),1,r=>r.median_growth_vpd],['Growth lift',r=>r.growth_lift,1,r=>r.growth_lift],['Gap',r=>r.gap,1,r=>r.gap]],D.aggs.tags[k]));
   if((D.aggs.pairs[k]||[]).length){d.append(Object.assign(document.createElement('h3'),{textContent:'Tag pairs that outperform - '+k}));
   d.append(table([['Pair',r=>esc(r.pair),0,r=>r.pair],['Books',r=>r.books,1,r=>r.books],['Charting',r=>r.charting,1,r=>r.charting],['Chart rate %',r=>r.chart_rate,1,r=>r.chart_rate],['Lift',r=>r.lift,1,r=>r.lift],['Median views/day',r=>fmt(r.median_growth_vpd),1,r=>r.median_growth_vpd]],D.aggs.pairs[k]))}}
  d.append(Object.assign(document.createElement('h3'),{textContent:'Fanfic: most common tags (fandoms)'}));
  d.append(table([['Tag',r=>esc(r[0]),0,r=>r[0]],['Books',r=>r[1],1,r=>r[1]]],D.aggs.fandoms.top_tags||[]));return d},
 auth(){const d=document.createElement('div');
  d.append(table([['Author',r=>esc(r.author),0,r=>r.author],['Books',r=>r.books,1,r=>r.books],['Charting',r=>r.charting,1,r=>r.charting],['Total views',r=>fmt(r.views),1,r=>r.views],['Chapters/week',r=>r.chapters_per_week,1,r=>r.chapters_per_week],['Titles',r=>esc((r.titles||[]).join(' · '))]],D.aggs.authors));return d},
 books(){const d=document.createElement('div');const q=document.createElement('input');q.placeholder='search title, author or tag';q.style.width='320px';
  const holder=document.createElement('div');const run=()=>{const s=q.value.toLowerCase();holder.innerHTML='';
   holder.append(table(baseCols,D.books.filter(b=>!s||(b.t+' '+b.a+' '+(b.tg||[]).join(' ')).toLowerCase().includes(s)).sort((a,b)=>(b.v||0)-(a.v||0)),{limit:100}))};
  q.oninput=run;d.append(q);d.append(holder);run();return d},
 boards(){const d=document.createElement('div');
  d.append(table([['Board',r=>esc(r.board),0,r=>r.board],['Rows',r=>r.rows,1,r=>r.rows],['Top tags',r=>r.tags.map(t=>`<span class="tag">${esc(t[0])} ${t[2]}%</span>`).join(''),0,null],['Top genres',r=>r.genres.map(t=>`<span class="tag">${esc(t[0])} ${t[2]}%</span>`).join(''),0,null]],
   Object.entries(D.aggs.tag_share).map(([board,v])=>({board,rows:v.rows,tags:v.tags,genres:v.genres}))));return d}};
function line(pts,w,h,label){ // pts [[x,y]] x=date index
  pts=pts.filter(p=>p[1]!=null);if(pts.length<1)return '<div class="mut">no data</div>';
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs)||1,y0=Math.min(...ys),y1=Math.max(...ys);
  const X=x=>30+(x1===x0?0.5:(x-x0)/(x1-x0))*(w-40),Y=y=>h-18-(y1===y0?0.5:(y-y0)/(y1-y0))*(h-32);
  return `<svg width="${w}" height="${h}"><text x="30" y="10">${label} (${fmt(y0)} – ${fmt(y1)})</text><polyline fill="none" stroke="#2b6cb0" stroke-width="2" points="${pts.map(p=>X(p[0])+','+Y(p[1])).join(' ')}"/>${pts.map(p=>`<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3" fill="#2b6cb0"><title>${p[2]||''} ${fmt(p[1])}</title></circle>`).join('')}<text x="30" y="${h-4}">${pts[0][2]||''}</text><text x="${w-60}" y="${h-4}">${pts[pts.length-1][2]||''}</text></svg>`}
function openBook(id){const b=B[id];if(!b)return;const h=b.h||[];const dt=s=>Date.parse(s)/864e5;
  const pv=k=>h.map(r=>[dt(r[0]),r[k],r[0]]);
  const rk=Object.entries(b.rk||{}).map(([bd,s])=>`<div class="card">${line(s.map(r=>[dt(r[0]),-r[1],r[0]]),340,110,'rank (up = better) '+esc(bd)+' (#'+s[s.length-1][1]+')')}</div>`).join('');
  const subs=[['writing',b.sr_w],['stability',b.sr_s],['story',b.sr_st],['characters',b.sr_c],['world',b.sr_wo]].filter(x=>x[1]).map(x=>x[0]+' '+(+x[1]).toFixed(2)).join(' · ');
  $('#main').innerHTML=`<p><a onclick="show('books')">&larr; back</a></p><h2>${esc(b.t)}</h2><div class="mut">${esc(b.a)} · ${esc(b.g||'')} · ${esc(b.k)} · ${esc(b.src||'')} · <a href="${esc(b.url)}" target="_blank" rel="noopener">open on webnovel.com</a></div>
  <p>${tagsHtml({tg:b.tg||[]})}</p><p>${esc(b.bl||'')}</p>
  <table><tr><th>launched</th><td>${esc(b.pub||'')}</td><th>last update</th><td>${esc(b.upd||'')}</td><th>update cadence</th><td>${esc(b.uf||'')}</td><th>R18</th><td>${b.r18?'yes':'no'}</td></tr>
  <tr><th>chapters</th><td>${fmt(b.ch)}</td><th>views</th><td>${fmt(b.v)}</td><th>views/day</th><td>${fmt(b.vpd)} <span class="mut">(${esc(b.gb||'')})</span></td><th>views/chapter</th><td>${fmt(b.vpc)}</td></tr>
  <tr><th>rating</th><td>${b.rt||''} (${b.rc||0} ratings, ${b.rv||0} reviews)</td><th>sub-ratings</th><td colspan="3">${subs||'-'}</td><th>breakout</th><td>${b.bo??'-'}</td></tr>
  <tr><th>top fans votes</th><td>${fmt(b.tfv)}</td><th>first on a chart</th><td>${esc(b.fcd||'-')}</td><th>launch → chart (days)</th><td>${b.l2c??'-'}</td><th>days on boards</th><td>${esc(JSON.stringify(b.dob||{}))}</td></tr></table>
  <div class="grid"><div class="card">${line(pv(1),340,110,'views')}</div><div class="card">${line(pv(2),340,110,'chapters')}</div><div class="card">${line(pv(3),340,110,'rating count')}</div>${rk}</div>
  <p class="note">History points: ${h.length}. Charts fill in as daily snapshots accumulate.</p>`;window.scrollTo(0,0)}
function show(t){document.querySelectorAll('#nav button').forEach(x=>x.classList.toggle('on',x.dataset.t===t));const m=$('#main');m.innerHTML='';m.append(views[t]())}
$('#nav').innerHTML=tabs.map(([k,l])=>`<button data-t="${k}">${l}</button>`).join('');
document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>show(b.dataset.t));show('up');
</script></body></html>"""


def _slim(b):
    return {
        "id": b["book_id"], "t": b.get("title") or "", "a": b.get("author") or "", "k": b.get("kind") or "novel",
        "g": b.get("category") or b.get("genre") or "", "tg": b.get("tags") or [], "pub": b.get("published") or "",
        "upd": b.get("last_update") or "", "age": b.get("age_days"), "ch": b.get("chapters"), "v": b.get("views_latest"),
        "vpd": b.get("growth_vpd"), "gb": b.get("growth_basis"), "vpc": b.get("views_per_chapter"), "rt": b.get("rating"),
        "rc": b.get("rating_count"), "rv": b.get("review_count"), "bo": b.get("breakout"), "url": b.get("url") or f"https://www.webnovel.com/book/{b['book_id']}",
        "br_now": b.get("best_rank_now"), "ch_now": b.get("charting"), "bn": b.get("board_now"), "cl7": b.get("best_climb_7d"),
        "cl1": b.get("best_climb_1d"), "dob": b.get("days_on_board"), "fcd": b.get("first_chart_date"), "l2c": b.get("days_launch_to_chart"),
        "bl": (b.get("blurb") or "")[:400], "src": b.get("source"), "uf": b.get("update_frequency"), "r18": b.get("r18"),
        "tfv": b.get("top_fans_votes"), "sr_w": b.get("rating_writing"), "sr_s": b.get("rating_stability"),
        "sr_st": b.get("rating_story"), "sr_c": b.get("rating_characters"), "sr_wo": b.get("rating_world"),
        "disc": any(k.startswith(("home/", "browse/")) for k in b["ranks"]),
        "h": [[h["date"], h.get("views"), h.get("chapters"), h.get("rating_count")] for h in b["history"]],
        "rk": {bd: s for bd, s in b["ranks"].items() if bd.startswith(("novel/", "fanfic/", "comic/"))},
    }


def build(books, aggs, days, today, out_path):
    keep = [b for b in books.values() if b.get("views_latest") or b["charting"]]
    keep.sort(key=lambda b: -(b.get("views_latest") or 0))
    keep = keep[:2500]
    rows = []
    latest = days[-1]["entries"]
    for e in latest:
        if e.get("book_id") and e["board"].startswith(("novel/", "fanfic/", "comic/")):
            b = books.get(e["book_id"], {})
            rc = (b.get("rank_change") or {}).get(e["board"], {})
            rows.append({"board": e["board"], "id": e["book_id"], "rank": e["rank"], "score": e.get("score_text", ""),
                         "sv": e.get("score_value"), "c1": rc.get(1), "c7": rc.get(7), "dob": (b.get("days_on_board") or {}).get(e["board"])})
    boards = [{"board": bd} for bd in sorted({r["board"] for r in rows})]
    have_growth = sum(1 for b in keep if b.get("growth_basis") not in (None, "lifetime"))
    note = (f"{have_growth} books already have a measured day-over-day growth." if have_growth
            else "no measured growth yet (needs a second daily snapshot).")
    data = {"books": [_slim(b) for b in keep], "rows": rows, "boards": boards, "aggs": aggs}
    html = (TEMPLATE.replace("__DATE__", today.isoformat()).replace("__NB__", str(len(keep)))
            .replace("__ND__", str(len(days))).replace("__GROWTHNOTE__", note)
            .replace("__DATA__", json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str).replace("</", "<\\/")))
    Path(out_path).write_text(html, encoding="utf-8")
    return len(html)
