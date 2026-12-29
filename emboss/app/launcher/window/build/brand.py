"""While building only: gives the window's program file Emboss's icon, name and version texts, through Windows' own functions.
	python brand.py <exe> <ico> <version> <copyright>"""
import ctypes
import struct
import sys
from ctypes import wintypes as w

ICON, GROUP, VERSION = 3, 14, 16
ENGLISH, UNICODE = 0x409, 1200
AS_DATA = 2
P = ctypes.c_void_p
kernel = ctypes.WinDLL("kernel32", use_last_error=True)


def function(name, result, *arguments):
	found = getattr(kernel, name)
	found.restype, found.argtypes = result, arguments
	return found


load, free = function("LoadLibraryExW", P, w.LPCWSTR, P, w.DWORD), function("FreeLibrary", w.BOOL, P)
NAME = ctypes.WINFUNCTYPE(w.BOOL, P, P, P, P)
LANGUAGE = ctypes.WINFUNCTYPE(w.BOOL, P, P, P, w.WORD, P)
names = function("EnumResourceNamesW", w.BOOL, P, P, NAME, P)
languages = function("EnumResourceLanguagesW", w.BOOL, P, P, P, LANGUAGE, P)
begin = function("BeginUpdateResourceW", P, w.LPCWSTR, w.BOOL)
update = function("UpdateResourceW", w.BOOL, P, P, P, w.WORD, P, w.DWORD)
end = function("EndUpdateResourceW", w.BOOL, P, w.BOOL)


def must(answer):
	if not answer:
		raise ctypes.WinError(ctypes.get_last_error())
	return answer


def listed(exe):
	"""(type, number, language) of every icon, icon group and version text in it; the file is not run."""
	module, found = must(load(exe, None, AS_DATA)), []
	try:
		for kind in (ICON, GROUP, VERSION):
			numbers = []
			names(module, kind, NAME(lambda _m, _t, number, _l: numbers.append(number) or True), None)
			for number in numbers:
				if number is None or number > 0xFFFF:
					raise ValueError("an icon with a name in place of a number")
				languages(module, kind, number, LANGUAGE(lambda _m, _t, _n, language, _l: found.append((kind, number, language)) or True), None)
	finally:
		free(module)
	return found


def pictures(ico):
	"""[(the 8 bytes that describe it, its bytes)] of an .ico"""
	data = open(ico, "rb").read()
	zero, one, count = struct.unpack_from("<HHH", data)
	if (zero, one) != (0, 1):
		raise ValueError(f"{ico} is not an icon")
	out = []
	for at in range(6, 6 + 16 * count, 16):
		length, start = struct.unpack_from("<II", data, at + 8)
		out.append((data[at:at + 8], data[start:start + length]))
	return out


def padded(data):
	return data + bytes(-len(data) % 4)


def block(key, value=b"", is_text=False, inside=b""):
	"""One node of a VS_VERSIONINFO tree."""
	head = padded(bytes(6) + (key + "\0").encode("utf-16-le"))
	body = padded(head + value) + inside if inside else head + value
	length = len(value) // 2 if is_text else len(value)
	return struct.pack("<HHH", len(body), length, int(is_text)) + body[6:]


def version_texts(version, copyright):
	major, minor, patch = map(int, version.split("."))
	numbers = (major << 16 | minor, patch << 16)
	fixed = struct.pack("<13I", 0xFEEF04BD, 0x10000, *numbers, *numbers, 0x3F, 0, 0x40004, 1, 0, 0, 0)
	texts = {
		"CompanyName": "Emboss", "FileDescription": "Emboss", "FileVersion": version, "InternalName": "Emboss",
		"LegalCopyright": copyright, "OriginalFilename": "Emboss.exe", "ProductName": "Emboss", "ProductVersion": version,
	}
	strings = b"".join(padded(block(key, (text + "\0").encode("utf-16-le"), True)) for key, text in texts.items())
	table = block("StringFileInfo", inside=block(f"{ENGLISH:04x}{UNICODE:04x}", inside=strings))
	translation = block("VarFileInfo", inside=block("Translation", struct.pack("<HH", ENGLISH, UNICODE)))
	return block("VS_VERSION_INFO", fixed, inside=padded(table) + translation)


def brand(exe, ico, version, copyright):
	before, icons = listed(exe), pictures(ico)
	groups = [entry for entry in before if entry[0] == GROUP]
	if len(groups) != 1:
		raise ValueError(f"the program has {len(groups)} icons in place of one")
	_, group, language = groups[0]
	changes = must(begin(exe, False))
	for kind, number, spoken in before:
		must(update(changes, kind, number, spoken, None, 0))
	directory = struct.pack("<HHH", 0, 1, len(icons))
	for number, (head, data) in enumerate(icons, 1):
		must(update(changes, ICON, number, language, data, len(data)))
		directory += head + struct.pack("<IH", len(data), number)
	must(update(changes, GROUP, group, language, directory, len(directory)))
	texts = version_texts(version, copyright)
	must(update(changes, VERSION, 1, ENGLISH, texts, len(texts)))
	must(end(changes, False))


if __name__ == "__main__":
	brand(*sys.argv[1:5])
