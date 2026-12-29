"""The icon inside an .exe, through Windows' own functions (nothing to download).
	python tools/exe_icon.py <exe> <ico>              compares them picture by picture, and looks for icons of the original program
	python tools/exe_icon.py <exe> <ico> <folder>     also saves the pictures read back out of the exe
	python tools/exe_icon.py --window <folder> <ico>  compares window-icon-small.png and -big.png there (try-build.ps1 takes them from the running window)
put(exe, ico) is what build.py uses."""
import ctypes, os, struct, sys
from ctypes import wintypes as w
k = ctypes.WinDLL("kernel32", use_last_error=True); P = ctypes.c_void_p
def fn(name, res, *args): f = getattr(k, name); f.restype = res; f.argtypes = args; return f
load, free = fn("LoadLibraryExW", P, w.LPCWSTR, P, w.DWORD), fn("FreeLibrary", w.BOOL, P)
find, size, get, lock = fn("FindResourceExW", P, P, P, P, w.WORD), fn("SizeofResource", w.DWORD, P, P), fn("LoadResource", P, P, P), fn("LockResource", P, P)
NAME, LANG = ctypes.WINFUNCTYPE(w.BOOL, P, P, P, P), ctypes.WINFUNCTYPE(w.BOOL, P, P, P, w.WORD, P)
names, langs = fn("EnumResourceNamesW", w.BOOL, P, P, NAME, P), fn("EnumResourceLanguagesW", w.BOOL, P, P, P, LANG, P)
begin, update, end = fn("BeginUpdateResourceW", P, w.LPCWSTR, w.BOOL), fn("UpdateResourceW", w.BOOL, P, P, P, w.WORD, P, w.DWORD), fn("EndUpdateResourceW", w.BOOL, P, w.BOOL)
ICON, GROUP = 3, 14
def must(x):
	if not x: raise ctypes.WinError(ctypes.get_last_error())
	return x
def read(exe):
	"""{(type, number, language): bytes} of every icon and icon group."""
	h = must(load(os.path.abspath(exe), None, 2)); out = {}  # 2: as data, the program is not run
	try:
		for t in (ICON, GROUP):
			ids = []
			names(h, t, NAME(lambda m, _t, n, l: ids.append(n) or True), None)
			for n in ids:
				if n is None or n > 65535: raise ValueError("an icon with a name in place of a number")
				ls = []; langs(h, t, n, LANG(lambda m, _t, _n, lang, l: ls.append(lang) or True), None)
				for lang in ls: r = must(find(h, t, n, lang)); out[t, n, lang] = ctypes.string_at(lock(get(h, r)), size(h, r))
	finally: free(h)
	return out
def pictures(ico):
	"""[(the 8 bytes that describe it, its bytes)] of an .ico"""
	b = open(ico, "rb").read(); z, one, n = struct.unpack_from("<HHH", b); assert (z, one) == (0, 1), "not an .ico"; out = []
	for i in range(n): e = 6 + 16 * i; length, at = struct.unpack_from("<II", b, e + 8); out.append((b[e:e + 8], b[at:at + length]))
	return out
def put(exe, ico):
	"""Every icon in the exe goes, the pictures of the .ico take their place, under the same group."""
	old = read(exe); groups = [x for x in old if x[0] == GROUP]; assert len(groups) == 1, groups
	_, group, lang = groups[0]; pics = pictures(ico); h = must(begin(os.path.abspath(exe), False))
	for t, n, l in old: must(update(h, t, n, l, None, 0))
	for i, (_, data) in enumerate(pics, 1): must(update(h, ICON, i, lang, data, len(data)))
	g = struct.pack("<HHH", 0, 1, len(pics)) + b"".join(head + struct.pack("<IH", len(data), i) for i, (head, data) in enumerate(pics, 1))
	must(update(h, GROUP, group, lang, g, len(g))); must(end(h, False)); return old
def compare(exe, ico, original=None):
	"""What is wrong (nothing: []), and the pictures read back, by size."""
	now, bad, back = read(exe), [], {}; groups = [v for (t, _, _), v in now.items() if t == GROUP]; icons = {n: v for (t, n, _), v in now.items() if t == ICON}
	if len(groups) != 1: return [f"{len(groups)} icon groups"], back
	g = groups[0]; used = set()
	for i in range(struct.unpack_from("<H", g, 4)[0]): e = 6 + 14 * i; n = struct.unpack_from("<H", g, e + 12)[0]; used.add(n); back[g[e] or 256] = (g[e:e + 8], icons.get(n, b""))
	want = {head[0] or 256: (head, data) for head, data in pictures(ico)}
	for s in sorted(set(want) | set(back)):
		if want.get(s) != back.get(s): bad.append(f"{s}: differs")
	if set(icons) != used: bad.append(f"icons no group uses: {sorted(set(icons) - used)}")
	if original:
		whole = open(exe, "rb").read()
		for (t, n, _), v in read(original).items():
			if whole.find(v) >= 0: bad.append(f"the original's {'icon' if t == ICON else 'group'} {n} is still in the file")
	return bad, back
def window(folder, ico):
	"""The running window's own icons against the .ico, point by point (Windows may keep them a shade off: see-through points are stored multiplied)."""
	import io; from PIL import Image, ImageChops
	frames = {head[0] or 256: Image.open(io.BytesIO(data)).convert("RGBA") for head, data in pictures(ico)}; bad, said = [], []; on = lambda im: Image.alpha_composite(Image.new("RGBA", im.size, (128, 128, 128, 255)), im).convert("RGB")
	for n in ("small", "big"):
		p = os.path.join(folder, f"window-icon-{n}.png")
		if not os.path.exists(p): bad.append(f"{n}: the window gave none"); continue
		im = Image.open(p).convert("RGBA"); size = im.size[0]; src = min((s for s in frames if s >= size), default=max(frames)); want = frames[src] if src == size else frames[src].resize(im.size, Image.LANCZOS)
		d = list(ImageChops.difference(on(im), on(want)).convert("L").tobytes()); mean, top = sum(d) / len(d), max(d); said.append(f"{n} {size} px: off by {mean:.2f} of 255 on average, {top} at most")
		if mean > (1 if src == size else 6): bad.append(f"{n} differs")
	return bad, said
if __name__ == "__main__" and sys.argv[1] == "--window":
	bad, said = window(sys.argv[2], sys.argv[3]); print("FAIL" if bad else "ok  ", "the running window shows the icon", "; ".join(said), bad or ""); sys.exit(bool(bad))
if __name__ == "__main__":
	root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); bad, back = compare(sys.argv[1], sys.argv[2], os.path.join(root, "unpacked-original", "R6 Animator.exe"))
	if len(sys.argv) > 3:
		os.makedirs(sys.argv[3], exist_ok=True)
		for s, (_, data) in back.items(): open(os.path.join(sys.argv[3], f"exe-icon-{s}.png"), "wb").write(data)
	print(f"{'FAIL' if bad else 'ok  '} the icon in {os.path.basename(os.path.dirname(os.path.abspath(sys.argv[1])))}\\{os.path.basename(sys.argv[1])} is {os.path.basename(sys.argv[2])} at {', '.join(map(str, sorted(back)))} pixels, and none of the original's is left {bad or ''}"); sys.exit(bool(bad))
