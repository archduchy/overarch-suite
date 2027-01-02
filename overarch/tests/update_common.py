"""What the tests of the update notice share: a pretend releases page on 127.0.0.1 with a certificate of this run, a pretend
installer that installs nothing, made-up folders, and test keys of this run. Nothing leaves this PC, and everything lies in one
temporary folder that is deleted at the end.
UPDATE_HUB names another folder with the five modules: update_mutants.py tries copies with one protection taken out."""
import atexit
import base64
import ctypes
import datetime
import hashlib
import http.server
import ipaddress
import json
import os
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from ctypes import wintypes as W
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
HUB = Path(os.environ.get("UPDATE_HUB") or HERE.parent / "hub")
PAGE_PARTS = HUB / "page"
SOURCE = HERE.parent if (HERE.parent / "hub" / "winapi.py").is_file() else HERE.parents[4] / "overarch"  # while it is a part of its own
sys.path.insert(0, str(SOURCE))
import hub  # noqa: E402

hub.__path__.insert(0, str(HUB))
from cryptography import x509  # noqa: E402
from cryptography.hazmat.primitives import hashes, serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from hub import update_file, update_link, update_start, update_trust, updates  # noqa: E402

TMP = Path(os.path.realpath(tempfile.mkdtemp(prefix="overarch-update-test-")))
atexit.register(shutil.rmtree, TMP, True)
os.environ["TEMP"] = os.environ["TMP"] = str(TMP)
NO_WINDOW = 0x08000000
k = ctypes.WinDLL("kernel32", use_last_error=True)
k.OpenProcess.restype = k.CreateJobObjectW.restype = k.GetCurrentProcess.restype = k.CreateMutexW.restype = W.HANDLE
k.CreateMutexW.argtypes = [ctypes.c_void_p, W.BOOL, W.LPCWSTR]
k.AssignProcessToJobObject.argtypes = [W.HANDLE, W.HANDLE]
k.SetInformationJobObject.argtypes = [W.HANDLE, ctypes.c_int, ctypes.c_void_p, W.DWORD]
k.WaitForSingleObject.argtypes, k.CloseHandle.argtypes = [W.HANDLE, W.DWORD], [W.HANDLE]
b64 = lambda b: base64.b64encode(b).decode()


def wait(ok, seconds=10.0, every=0.02):
    end = time.monotonic() + seconds
    while not (got := ok()):
        if time.monotonic() > end:
            return got
        time.sleep(every)
    return got


# ---- keys and signed files ---------------------------------------------------------------------------------------------
class Key:
    """A test key of this run. Its name begins with "test-", which no released key list may hold."""

    def __init__(self, name):
        assert name.startswith("test-")
        self.name, self.key = name, Ed25519PrivateKey.generate()
        self.public = {name: b64(self.key.public_key().public_bytes_raw())}

    def pair(self, body, first=b"overarch-update-v1", name=None):
        return f"{name or self.name} {b64(self.key.sign(first + bytes([10]) + body))}".encode()


KEY, KEY2, STRANGER = Key("test-1"), Key("test-2"), Key("test-3")


def content(version="2.5.0", body=b"", **more):
    return {"for": "overarch-suite", "version": version, "made": "2027-01-01", "size": len(body) or 1000, "sha256": hashlib.sha256(body).hexdigest(),
            "space": 1000, "apps": {"overarch": version, "keystone": "1.4.0"}, "news": ["Drawing is faster", "Two small faults are repaired"], "licence": "1.1", **more}


def signed(fields, *keys):
    """The bytes of a signed file. fields: a dict, or the JSON's own bytes."""
    body = base64.b64encode(fields if isinstance(fields, bytes) else json.dumps(fields, ensure_ascii=False).encode())
    return b"\n".join([b"overarch-update-v1", b" ".join(key.pair(body) for key in keys or (KEY,)), body, b""])


# ---- the pretend releases page -----------------------------------------------------------------------------------------
def certificate():
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "pretend page of a test")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(days=2)).not_valid_after(now + datetime.timedelta(days=2))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False)
            .add_extension(x509.BasicConstraints(ca=True, path_length=None), True).sign(key, hashes.SHA256()))
    pem = cert.public_bytes(serialization.Encoding.PEM).decode()
    fd, name = tempfile.mkstemp(dir=TMP)
    with open(fd, "wb") as f:
        f.write(pem.encode() + key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(name)
    os.unlink(name)
    return pem, tls


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.page.hits.append((self.server.name, self.path, dict(self.headers.items())))
        what = self.server.page.routes.get((self.server.name, self.path))
        try:
            if what is None:
                self.answer(404, b"Not Found")
            elif callable(what):
                what(self)
            else:
                self.answer(*what)
        except OSError:  # the other side has hung up, as some tests want it to
            pass

    def answer(self, status, body=b"", to="", length=None):
        self.send_response(status)
        if to:
            self.send_header("Location", to)
        self.send_header("Content-Length", str(len(body) if length is None else length))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client):  # a handshake that the other side broke off
        self.page.broken.append(str(sys.exc_info()[1]))


class Page:
    """"github" and "files" are allowed addresses, like GitHub's two. "elsewhere" and "plain" (http) are not, but would really
    give the file: a missing check would show."""

    def __init__(self):
        self.pem, tls = certificate()
        _, other = certificate()
        self.routes, self.hits, self.broken, self.servers, self.at = {}, [], [], {}, {}
        for name in ("github", "files", "elsewhere", "plain", "impostor"):
            s = Server(("127.0.0.1", 0), Handler)
            s.name, s.page = name, self
            if name != "plain":
                s.socket = (other if name == "impostor" else tls).wrap_socket(s.socket, server_side=True, do_handshake_on_connect=False)
            threading.Thread(target=s.serve_forever, args=(0.05,), daemon=True).start()
            self.servers[name], self.at[name] = s, f"127.0.0.1:{s.server_address[1]}"
        self.url = f"https://{self.at['github']}/made-up/releases"

    def trust(self, **more):
        return SimpleNamespace(**{"PAGE": self.url, "HOSTS": (self.at["github"], self.at["files"]), "KEYS": dict(KEY.public), "MUTEX": f"OverarchUpdateTest{os.getpid()}",
                                  "CERTIFICATES": self.pem, **more})

    def clear(self):
        self.routes.clear()
        self.hits.clear()
        self.broken.clear()

    def news(self, raw):
        """Puts up the newest signed file, behind GitHub's two redirects. None: there is none."""
        self.routes["github", f"/made-up/releases/latest/download/{update_file.NAME}"] = (302, b"", f"{self.url}/download/now/{update_file.NAME}")
        self.routes["github", f"/made-up/releases/download/now/{update_file.NAME}"] = (302, b"", f"https://{self.at['files']}/news?a=1&b=2")
        self.routes["files", "/news"] = self.routes["files", "/news?a=1&b=2"] = (200, raw) if raw is not None else None

    def file_path(self, version):
        return f"/made-up/releases/download/setup-{version}/Overarch.Setup.{version}.exe"

    def release(self, version="2.5.0", body=b"", given=None, **more):
        """A release as it will be put up. given: the bytes that come instead of the signed ones."""
        self.news(signed(content(version, body, **more)))
        self.routes["github", self.file_path(version)] = (302, b"", f"https://{self.at['files']}/file-{version}")
        self.routes["files", f"/file-{version}"] = (200, body if given is None else given)
        return body

    def count(self, part):
        return sum(part in path for _, path, _ in self.hits)


# ---- the pretend installer ---------------------------------------------------------------------------------------------
PLACE = TMP / "pretend"
_body, _past = [], set()


def setup_file(name: str) -> Path | None:
    """A file of the installer's own folder, which is only on the PC where the installer is made."""
    places = [HERE.parents[2] / "overarch-setup", HERE.parents[1] / "overarch-setup", HERE.parents[1] / "claude app" / "work" / "overarch-setup"]
    return next((p / name for p in places if (p / name).is_file()), None)


def installer() -> bytes:
    if not _body:
        PLACE.mkdir(exist_ok=True)
        iscc = setup_file("downloads/inno/app/ISCC.exe")
        assert iscc, "the installer's compiler is not on this PC"
        r = subprocess.run([str(iscc), "/Q", f"/DPlace={PLACE}", str(HERE / "pretend.iss")], capture_output=True, text=True, creationflags=NO_WINDOW)
        assert r.returncode == 0, r.stdout + r.stderr
        _body.append((PLACE / "pretend.exe").read_bytes())
    return _body[0]


def forget() -> None:
    """What was started until now no longer counts."""
    _past.update(PLACE.glob("started*.txt"))


def starts() -> list[dict]:
    """How often the pretend installer was started since then, and with what."""
    out = []
    for f in sorted(set(PLACE.glob("started*.txt")) - _past):
        pid, exe, folder, mark, words = update_start.patient(lambda: f.read_text(encoding="utf-8-sig")).splitlines()[:5]
        out.append({"pid": int(pid), "exe": exe, "folder": folder, "mark": mark, "words": words})
    return out


def lives(pid: int) -> bool:
    h = k.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
    try:
        return bool(h) and k.WaitForSingleObject(h, 0) == 0x102
    finally:
        if h:
            k.CloseHandle(h)


def end_installer(code: int) -> None:
    for f in set(PLACE.glob("started*.txt")) - _past:
        (PLACE / "end.new").write_text(str(code))
        os.replace(PLACE / "end.new", PLACE / f.name.replace("started", "end"))


class Mutex:
    """A running installer's mutex, as long as the block lasts or until go()."""

    def __init__(self, name):
        self.h = k.CreateMutexW(None, False, name)

    def go(self):
        if self.h:
            k.CloseHandle(self.h)
            self.h = None

    __enter__ = lambda self: self
    __exit__ = lambda self, *a: self.go()


def job(flags: int):
    """A Windows job with these limit flags. 0x800: what is in it may start something outside. 0x2000: closing it ends all."""
    h = k.CreateJobObjectW(None, None)
    info = (ctypes.c_byte * 144)()
    ctypes.c_uint32.from_buffer(info, 16).value = flags
    assert k.SetInformationJobObject(h, 9, info, len(info)), ctypes.get_last_error()
    return h


def free_to_leave() -> None:
    """Whatever started the tests may forbid to leave its job. Then the design's start is refused, rightly. A job of our own in
    between that allows it makes the ordinary case testable; what is started stays inside the outer job."""
    try:
        subprocess.Popen([sys.executable, "-c", ""], creationflags=updates.BREAKAWAY | NO_WINDOW).wait()
    except PermissionError:
        assert k.AssignProcessToJobObject(job(0x800), k.GetCurrentProcess()), ctypes.get_last_error()


# ---- a made-up PC ------------------------------------------------------------------------------------------------------
class Bench:
    """A person's folders, with everything that makes names hard: a space, ' % & and a letter outside ASCII."""

    def __init__(self, page: Page, **trust):
        self.top = Path(tempfile.mkdtemp(prefix="Zoë's 100% & co ", dir=TMP))
        self.page, self.trust = page, page.trust(**trust)
        self.root, self.data = self.top / "Overarch apps", self.top / "Overarch apps" / "overarch" / "data"
        self.folder, self.desktop = self.top / "Local" / updates.FOLDER, self.top / "Desktop"
        self.desktop.mkdir()
        self.data.mkdir(parents=True)
        self.list = {"made": "2026-12-01", "apps": {"overarch": self.an_app("2.4.0"), "keystone": self.an_app("1.4.0")}, "known": ["overarch", "keystone"],
                     "shortcuts": [], "updates": {"root": str(self.root)}}
        self.logs, self.opened, self.apps, self.time, self.all = [], [], [], [1_800_000_000.0], []
        PLACE.mkdir(exist_ok=True)
        forget()
        (PLACE / "mutex.txt").write_text(self.trust.MUTEX)
        self.write()
        self.accepted({"version": "1.1", "day": "2027-01-01", "text": "a" * 64})

    def accepted(self, what):
        """accepted.json, as the installer writes it once a person has accepted the licence. what: a dict, the file's own bytes, or None for no file."""
        f = self.root / "Setup files" / "accepted.json"
        if what is None:
            f.unlink(missing_ok=True)
        else:
            f.write_bytes(what if isinstance(what, bytes) else json.dumps(what, indent=2).encode())

    @staticmethod
    def an_app(version, name=""):
        return {"version": version, "name": name, "folder": "x", "main": "x.pyw", "files": []}

    def write(self, **more):
        self.list.update(more)
        self.list = {k: v for k, v in self.list.items() if v is not None}
        f = self.root / "Setup files" / "installed.json"
        f.parent.mkdir(exist_ok=True)
        f.write_text(json.dumps(self.list), encoding="utf-8")
        self.before = f.read_bytes()

    def unfinished(self, yes=True, since="2026-12-31 10:00:00"):
        self.write(unfinished={"version": "2.5.0", "since": since} if yes else None)

    def installed(self, version="2.5.0"):
        """What the real installer writes at its end."""
        self.list["apps"]["overarch"] = self.an_app(version)
        self.unfinished(False)

    def words(self, **put):
        f = self.data / "update.json"
        if put:
            f.write_text(json.dumps({**self.words(), **put}))
        return json.loads(f.read_text()) if f.exists() else {}

    def new(self, looks=False, **more):
        """Overarch starts. looks: with its daily look; otherwise that is not due."""
        if not looks:
            self.words(looked=self.time[0])
        u = updates.Updates(self.root, self.data, self.folder, self.trust, lambda: list(self.apps), self.logs.append, desktop=self.desktop, browse=self.opened.append,
                            environment=lambda: {**os.environ, "PRETEND_MARK": "the person's own"}, now=lambda: self.time[0], **more)
        u.first_look, u.gone_wait = 0.01, 5.0
        self.all.append(u)
        return u

    def until(self, u, *kinds, seconds=15.0):
        """The strip as soon as it says one of these. What it says in the end, if it never does."""
        wait(lambda: self.kind(u) in kinds, seconds)
        return self.strip(u)

    def strip(self, u):
        return u.do("state")["strip"]

    def kind(self, u):
        return (self.strip(u) or {}).get("kind", "")

    def press(self, u, word, *kinds):
        u.do(word)
        return self.until(u, *kinds)

    def ready(self, **more):
        u = self.new(**more)
        assert self.press(u, "get", "ready", "failed", "fake", "offline", "space")["kind"] == "ready", self.logs
        return u

    def kept(self):
        """Everything in the folder where the installer is kept."""
        def gone(e):  # a folder that is deleted while this looks
            if not isinstance(e, FileNotFoundError):
                raise e
        # Windows says "access denied" for a folder that is on its way out, so it is asked again for a moment
        return update_start.patient(lambda: sorted(Path(at, n).relative_to(self.folder).as_posix() for at, dirs, files in os.walk(self.folder, onerror=gone) for n in dirs + files))

    @property
    def link(self):
        return self.desktop / update_link.NAME

    def unchanged(self):
        """Nothing was started and nothing was changed."""
        return {"starts": len(starts()), "list": (self.root / "Setup files" / "installed.json").read_bytes() == self.before, "desktop": [p.name for p in self.desktop.iterdir()]}

    def close(self):
        for u in self.all:
            u.close()
        pids = [s["pid"] for s in starts()]
        end_installer(0)
        left = [p for p in pids if not wait(lambda: not lives(p), 15)]
        gone = wait(lambda: not shutil.rmtree(self.top, ignore_errors=True) and not self.top.exists(), 15)
        return left, gone


UNCHANGED = {"starts": 0, "list": True, "desktop": []}


def as_overarch(file):
    """A process of its own that does what Overarch does, for the tests with Windows jobs: gets the update, starts it, says how it went."""
    d = json.loads(Path(file).read_text(encoding="utf-8"))
    sys.stdin.readline()  # it is in its job now
    u = updates.Updates(d["root"], d["data"], d["folder"], SimpleNamespace(**d["trust"]), desktop=Path(d["desktop"]), log=lambda t: print("log", t.splitlines()[0], flush=True))
    kind = lambda: (u.do("state")["strip"] or {}).get("kind", "")
    u.do("get")
    wait(lambda: kind() not in ("downloading", "checking"), 20)
    print(kind(), flush=True)
    before = set(Path(d["place"]).glob("started*.txt"))
    u.do("start")
    wait(lambda: kind() != "starting" or set(Path(d["place"]).glob("started*.txt")) != before, 20)
    print(kind(), flush=True)
    sys.stdin.readline()
    u.close()


if __name__ == "__main__":
    as_overarch(sys.argv[1])
