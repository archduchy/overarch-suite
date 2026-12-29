"""Make a synthetic 1,200-chapter book for scale checks: python tools/tests/gen_big_book.py <empty-folder>
Then time e.g. `python novel.py --book <folder> brief 1201`. Write it outside books/."""
import random, sys, pathlib
root = pathlib.Path(sys.argv[1]); random.seed(1)
for d in ["chapters","facts","canon/characters","canon/places","outline","summaries/arcs","summaries/volumes"]:
    (root/d).mkdir(parents=True, exist_ok=True)
(root/"book.yaml").write_text("title: Big Test\n", encoding="utf-8")
chars=[f"c{i}" for i in range(250)]; places=[f"p{i}" for i in range(50)]
for c in chars:
    (root/f"canon/characters/{c}.md").write_text(f"---\nname: Char{c.upper()}x Name{c}\naliases: [Alias{c}]\ntags: [major]\ninitial: {{status: alive, level: 1, gold: 100}}\n---\n## Appearance\n"+"Lorem ipsum dolor. "*40, encoding="utf-8")
for p in places:
    (root/f"canon/places/{p}.md").write_text(f"---\nname: Place{p}\n---\nA place.", encoding="utf-8")
arcs=[];vols=[]
for a in range(60):
    s,e=a*20+1,a*20+20; arcs.append(f"  - {{id: arc{a}, title: Arc {a}, volume: {a//10+1}, chapters: [{s}, {e}]}}")
    (root/f"summaries/arcs/arc{a}.md").write_text("Arc summary. "*60, encoding="utf-8")
for v in range(6):
    vols.append(f"  - {{n: {v+1}, title: Vol {v+1}}}")
    if v<5: (root/f"summaries/volumes/{v+1}.md").write_text("Volume summary. "*150, encoding="utf-8")
(root/"outline/arcs.yaml").write_text("volumes:\n"+"\n".join(vols)+"\narcs:\n"+"\n".join(arcs)+"\n", encoding="utf-8")
threads=[]
for n in range(1,1201):
    (root/f"chapters/{n:04d}.md").write_text(f"---\ntitle: Ch {n}\n---\n"+(" ".join(random.choice(["the","Char"+random.choice(chars).upper()+"x","went","to","sword","Place"+random.choice(places)]) for _ in range(3000))), encoding="utf-8")
    pres=random.sample(chars,6)
    lines=[f"chapter: {n}",f"title: Ch {n}",f"day: {n*2}",f"location: {random.choice(places)}",f"pov: {pres[0]}","summary: >","  "+"Something happened here. "*25,f"present: [{', '.join(pres)}]","changes:"]
    for c in pres[:3]:
        lines.append(f"  - {{id: {c}, field: level, delta: 1, note: grew}}")
        lines.append(f"  - {{id: {c}, field: location, value: {random.choice(places)}}}")
    lines.append("facts:")
    for c in pres[:2]: lines.append(f"  - {{id: {c}, text: Detail number {n} about them}}")
    lines.append("relationships:\n  - {a: %s, b: %s, value: allies}" % (pres[0],pres[1]))
    tb=["threads:","  open:", f"    - {{id: t{n}, title: Thread {n}, kind: mystery, due: [{n+10}, {n+200}], about: [{pres[0]}]}}"]
    open_ids=[t for t in threads]
    if open_ids:
        tb.append("  touch:"); tb += [f"    - {{id: {t}, note: came up}}" for t in random.sample(open_ids,min(2,len(open_ids)))]
    if len(threads)>30:
        c=threads.pop(0); tb += ["  close:", f"    - {{id: {c}, outcome: paid}}"]
    threads.append(f"t{n}")
    lines+=tb
    (root/f"facts/{n:04d}.yaml").write_text("\n".join(lines)+"\n", encoding="utf-8")
print("ok")
