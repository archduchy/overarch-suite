"""python tools/check.py : both bundles parse, and no fix gave a top-level name that the bundle already had (the later one would silently win).
Also: every hook for the files beside the bundles is still there (tools/hooks.txt; `check.py --hooks` writes that list anew after a wanted change) and reached,
the page loads out/renderer/studio, the logo files in app/ are the approved ones, every file beside the bundles parses, the suite's kit is
the copied one byte for byte, and app.css has every colour in both themes and every variable the scripts ask for."""
import hashlib, re, subprocess, shutil, sys, tempfile, os
from collections import Counter
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); bad = 0
names = lambda p: Counter(re.findall(r"^(?:async )?(?:function\*?|var|let|const|class) ([\w$]+)", open(p, encoding="utf8").read(), re.M))
with tempfile.TemporaryDirectory() as tmp:
	for rel, ext in (("out/main/index.js", "cjs"), ("out/renderer/assets/index-BarETlm1.js", "mjs")):
		p = os.path.join(root, "app", rel); t = os.path.join(tmp, "x." + ext); shutil.copy(p, t)
		r = subprocess.run(["node", "--check", t], capture_output=True, text=True)
		if r.returncode: bad = 1; print("SYNTAX", rel, r.stderr[:800])
		was = names(os.path.join(root, "app-original", rel)); now = names(p)
		clash = [n for n, c in now.items() if c > max(1, was[n])]
		if clash: bad = 1; print("NAME USED TWICE", rel, clash)
# a function with a `hooks` of its own (createTimeline has one) can't reach the files beside the bundle by that name: it would silently do nothing
for part in re.split(r"(?m)^(?=(?:async )?(?:function\*?|var|let|const|class) )", open(os.path.join(root, "app/out/renderer/assets/index-BarETlm1.js"), encoding="utf8").read()):
	if "hooks.beside" in part and re.search(r"(?m)^\s+(?:const|let|var) hooks\b|^(?:async )?function[^\n]*\([^)\n]*\bhooks\b", part): bad = 1; print("HOOKS HIDDEN BY A LOCAL NAME", part.split("\n", 1)[0][:120])
# what stands in the right column or in the timeline can stand by itself too (studio/dock.js): css and scripts reach it in both places (docs/130-layout.md)
for f in ("look/app.css", "look/dock.css"):
	css = re.sub(r"/\*.*?\*/", "", open(os.path.join(root, "app/out/renderer", f), encoding="utf8").read(), flags=re.S)
	for m in re.finditer(r"(?<![\w,(>-])#(?:side|bottom) [^{},]*(?=[{,])", css): bad = 1; print("CSS FOR ONE PLACE ONLY", f, m.group(0)[:120])
# what is on top of the keys, and every row of a feature, is known to shared/base.mjs alone: a bundle that looks at one of these fields itself forgets the others
for rel in ("out/renderer/assets/index-BarETlm1.js", "out/main/index.js"):
	for n, l in enumerate(open(os.path.join(root, "app", rel), encoding="utf8"), 1):
		if re.search(r"\b(?:doc|d|cur|before|after|s)\.(?:shakes|effects|links)\b", l): bad = 1; print("ASK layerKinds.base", rel, n, l.strip()[:120])
hooks = []
for side, rel in (("page", "out/renderer/assets/index-BarETlm1.js"), ("main", "out/main/index.js")):
	hooks += [side + " " + l.strip()[:200] for l in open(os.path.join(root, "app", rel), encoding="utf8") if re.search(r"\b(ownKind|ownOf|layerKinds|nullLike|beside|shownAt|setShown|fieldLook|hangs|base[A-Z]\w*)\b", l) and not l.strip().startswith(("*", "/"))]
listed = os.path.join(root, "tools", "hooks.txt")
if "--hooks" in sys.argv: open(listed, "w", encoding="utf8", newline="\n").write("\n".join(hooks) + "\n"); print(len(hooks), "hook lines listed")
gone = Counter(open(listed, encoding="utf8").read().splitlines()) - Counter(hooks)
for l in gone: bad = 1; print("HOOK GONE", l)
if './studio/main.js"></script>' not in open(os.path.join(root, "app/out/renderer/index.html"), encoding="utf8").read(): bad = 1; print("index.html does not load studio/main.js")
for d in ("out/shared", "out/renderer/studio", "out/main", "out/preload", "out/renderer/kit", "out/renderer/look"):
	for f in sorted(os.listdir(os.path.join(root, "app", d))):
		p = os.path.join(root, "app", d, f)
		if not os.path.isfile(p) or f == "index.js" and d == "out/main" or not f.endswith(("js", "mjs", "cjs")): continue
		with tempfile.TemporaryDirectory() as tmp:
			t = os.path.join(tmp, "x." + ("mjs" if d.endswith(("shared", "studio")) else "cjs")); shutil.copy(p, t)
			r = subprocess.run(["node", "--check", t], capture_output=True, text=True)
			if r.returncode: bad = 1; print("SYNTAX", d, f, r.stderr[:800])
for a, b in (("icon/armature-1.ico", "app/out/icon/armature-1.ico"), ("logo/armature/icons/armature.ico", "app/out/icon/armature-1.ico"), ("logo/armature/svg/armature-wordmark-on-dark.svg", "app/out/renderer/logo/armature-wordmark-on-dark.svg")):
	if open(os.path.join(root, a), "rb").read() != open(os.path.join(root, b), "rb").read(): bad = 1; print("LOGO CHANGED", b, "is not", a)
for f, want in (("suite.css", "31cd9bef09bdf2ae7e5f53029a766ac4460c8e8ccca9ad834441772d69764891"), ("suite.js", "239944ea43071bcbba6a22da351fcac062885bc97db37db3224230c0cdc63b15"), ("icons.js", "cecb36c8d855776acea9fb1931db2c02274dc97040cd441b218fbc09d56edc67")):
	if hashlib.sha256(open(os.path.join(root, "app/out/renderer/kit", f), "rb").read()).hexdigest() != want: bad = 1; print("KIT CHANGED", f)
css = open(os.path.join(root, "app/out/renderer/look/app.css"), encoding="utf8").read(); ours = r"--(?:tl|gr|cv|pv|v3|box)-[\w-]+"
dark, light = (set(re.findall("(" + ours + r")\s*:", css[css.index(a):css.index("}", css.index(a))])) for a in ("--tl-bg:#1a1a20", "--tl-bg:#ffffff"))
if dark != light: bad = 1; print("NOT IN BOTH THEMES", sorted(dark ^ light))
used = set(re.findall('"(' + ours + ')"', "".join(open(os.path.join(root, "app", f), encoding="utf8").read() for f in ("out/renderer/assets/index-BarETlm1.js", "out/renderer/look/look.js")))) | set(re.findall(r"var\((" + ours + r")\)", css))
if used - dark: bad = 1; print("NO SUCH COLOUR", sorted(used - dark))
# no test may be heard on this PC: the test host mutes itself, and every start of the finished program in tools/ carries the switch
if 'appendSwitch("mute-audio")' not in open(os.path.join(root, "tools/harness/main.cjs"), encoding="utf8").read(): bad = 1; print("A TEST COULD BE HEARD", "tools/harness/main.cjs")
for f in ["tools/try-build.ps1"] + ["tools/look/" + f for f in sorted(os.listdir(os.path.join(root, "tools/look")))]:
	for n, l in enumerate(open(os.path.join(root, f), encoding="utf8"), 1):
		if re.search(r"(?<!--mute-audio )--user-data-dir=", l): bad = 1; print("A TEST COULD BE HEARD", f, n)
print("check failed" if bad else "check ok"); sys.exit(bad)
