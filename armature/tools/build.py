"""python tools/build.py  : makes "Armature/" (the finished app, started by double-click) from app/ and the runtime the
original came with (unpacked-original/). Nothing is downloaded. The exe is the original one with texts changed in
place: its version, its name (R6 Animator -> Armature, shown by Windows) and the checksum it holds for app.asar. Its icon is taken
out and icon/armature-<n>.ico put in, by Windows' own functions (tools/exe_icon.py)."""
import hashlib, json, os, re, shutil, struct, subprocess, sys
import exe_icon
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); ICO = "armature-1.ico"; P = lambda *a: os.path.join(ROOT, *a)
OLD = "0.1.0"; OLD_SUM = b"4a5d5447f67a363f3101e594bffc326af5a70ac42f64803e6ccfa857907369c8"
new = json.load(open(P("app", "package.json"), encoding="utf8"))["version"]
if not re.fullmatch(r"\d\.\d\.\d", new) or new == OLD: sys.exit(f"raise the version in app/package.json first (it says {new}; one digit each)")
if subprocess.run([sys.executable, P("tools", "check.py")]).returncode: sys.exit(1)
tmp, out = P("build", "Armature"), P("Armature")
if os.path.exists(P("build")): shutil.rmtree(P("build"))
shutil.copytree(P("unpacked-original"), tmp)
asar = os.path.join(tmp, "resources", "app.asar"); os.remove(asar)
r = subprocess.run(["node", P("tools", "asar.cjs"), "pack", P("app"), asar], capture_output=True, text=True, check=True).stdout
total = re.search(r"header sha256 ([0-9a-f]{64})", r).group(1).encode()
exe = os.path.join(tmp, "Armature.exe"); os.rename(os.path.join(tmp, "R6 Animator.exe"), exe)
exe_icon.put(exe, P("icon", ICO)); wrong, _ = exe_icon.compare(exe, P("icon", ICO), P("unpacked-original", "R6 Animator.exe"))
if wrong: sys.exit(f"the icon did not go in: {wrong}")
d = bytearray(open(exe, "rb").read())
def swap(old, to, at_least=1):
	assert len(old) == len(to); n = d.count(old); assert n >= at_least, (old[:20], n); i = d.find(old)
	while i >= 0: d[i:i + len(old)] = to; i = d.find(old, i + len(to))
	return n
n1 = swap(OLD_SUM, total)
# the version resource only: its texts (UTF-16) and the fixed numbers after the signature
sigs = [i for i in (d.find(struct.pack("<II", 0xFEEF04BD, 0x10000), m.end(), m.end() + 64) for m in re.finditer(re.escape("VS_VERSION_INFO".encode("utf-16-le")), d)) if i > 0]
assert len(sigs) == 1, sigs; sig = sigs[0]
v = [int(x) for x in new.split(".")]; ms, ls = v[0] << 16 | v[1], v[2] << 16
assert struct.unpack_from("<II", d, sig + 8) == (0 << 16 | 1, 0); struct.pack_into("<IIII", d, sig + 8, ms, ls, ms, ls)
seg = bytes(d[sig:sig + 2000]); n2 = seg.count(OLD.encode("utf-16-le")); assert n2 == 2, n2; seg = seg.replace(OLD.encode("utf-16-le"), new.encode("utf-16-le"))
u = lambda t: t.encode("utf-16-le"); n3 = seg.count(u("R6 Animator")); assert n3 == 4, n3
d[sig:sig + 2000] = seg.replace(u("R6 Animator"), u("Armature\0\0\0"))
open(exe, "wb").write(d); shutil.copy(P("docs", "READ ME FIRST.txt"), tmp)
json.dump({"version": new}, open(os.path.join(tmp, "version.json"), "w"))
if os.path.exists(out): shutil.rmtree(out)
shutil.move(tmp, out); shutil.rmtree(P("build"))
print(f"built {out} {new}: checksum places {n1}, version texts {n2}, app.asar {hashlib.sha256(open(os.path.join(out, 'resources', 'app.asar'), 'rb').read()).hexdigest()[:16]}")
