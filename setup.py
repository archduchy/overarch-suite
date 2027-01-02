"""Gets the whole suite ready on this PC (Windows 10 or 11, Python 3.10 to 3.13).

    python setup.py                      Python packages, the shared window program, and the lists with this PC's folders
    python setup.py --no-packages        without installing Python packages
    python setup.py --electron FILE      use an Electron zip you already have instead of fetching it
    python setup.py --accept-licence     without the question: you have read LICENSE.txt and accept it

Everything stays in this folder, except the Python packages, which go to the Python that runs this. It can be run again
at any time: it never replaces a list you filled in yourself. Emboss has to be built first (see its README)."""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ELECTRON = "45.7.0"
SHA256 = "911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82"
URL = f"https://github.com/electron/electron/releases/download/v{ELECTRON}/electron-v{ELECTRON}-win32-x64.zip"


def licence() -> None:
    print("Overarch suite: free to use, not open source, no warranty.")
    try:
        answer = input("The licence is in LICENSE.txt. Type yes to accept it: ")
    except EOFError:  # nobody there to answer
        print()
        answer = ""
    if answer.strip() != "yes":
        raise SystemExit("Nothing was installed.")


def packages() -> None:
    print("Installing the Python packages...")
    r = subprocess.run([sys.executable, "-m", "pip", "install", "-r", str(HERE / "overarch" / "requirements.txt")])
    if r.returncode:
        raise SystemExit("The Python packages could not be installed. Look at the lines above, then run this again.")


def window_program(given: str) -> None:
    top = HERE / "overarch" / "shell"
    runtime = top / "runtime"
    if not (runtime / "electron.exe").is_file():
        if runtime.exists():
            raise SystemExit(f"{runtime} is there but has no electron.exe. Move that folder away, then run this again.")
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(given) if given else Path(tmp) / "electron.zip"
            if not given:
                print("Fetching the window program (Electron, about 120 MB)...")
                urllib.request.urlretrieve(URL, file)
            if hashlib.sha256(file.read_bytes()).hexdigest() != SHA256:
                raise SystemExit(f"This is not Electron {ELECTRON} as its makers published it. Nothing was unpacked.")
            half = top / "runtime.new"
            shutil.rmtree(half, ignore_errors=True)
            with zipfile.ZipFile(file) as z:
                z.extractall(half)
            half.rename(runtime)
    own = runtime / "resources" / "app"
    own.mkdir(parents=True, exist_ok=True)
    for f in (top / "program").iterdir():
        shutil.copyfile(f, own / f.name)
    print("Window program: ready")


def armature() -> None:
    """Armature is a program of its own: the window program with Armature's files in it, in armature/beta."""
    app = HERE / "armature" / "app"
    if not app.is_dir():
        return
    version = json.loads((app / "package.json").read_text(encoding="utf-8"))["version"]
    to, stamp = HERE / "armature" / "beta", HERE / "armature" / "beta" / "version.json"
    if stamp.is_file() and json.loads(stamp.read_text(encoding="utf-8")).get("version") == version:
        print(f"Armature {version}: already there")
        return
    half = to.with_name("beta.new")
    shutil.rmtree(half, ignore_errors=True)
    shutil.copytree(HERE / "overarch" / "shell" / "runtime", half, ignore=lambda d, names: ["app"] if Path(d).name == "resources" else [])
    (half / "electron.exe").rename(half / "Armature.exe")
    (half / "resources" / "default_app.asar").unlink(missing_ok=True)
    shutil.copytree(app, half / "resources" / "app")
    (half / "version.json").write_text(json.dumps({"version": version}), encoding="utf-8")
    try:
        if to.exists():
            shutil.rmtree(to)
        half.rename(to)
    except OSError:
        raise SystemExit("Armature is open. Close it, then run this again.")
    print(f"Armature {version}: ready")


def filled(text: str) -> dict:
    """An example file with this PC's folders in it."""
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    for mark, value in (("{SUITE}", HERE), ("{PYTHONW}", pythonw), ("{HOME}", Path.home())):
        text = text.replace(mark, str(value).replace("\\", "\\\\"))
    return json.loads(text)


def lists() -> None:
    for example in ("overarch/apps.example.json", "checkpoint/games.example.json", "foley/settings.example.json"):
        src = HERE / example
        to = src.with_name(src.name.replace(".example", ""))
        if to.exists():
            print(f"{to.relative_to(HERE)}: already there, left as it is")
            continue
        data = filled(src.read_text(encoding="utf-8"))
        if "apps" in data:  # an app that has to be built first joins the list once its program is there
            built, later = [], []
            for a in data["apps"]:
                if not Path(a["folder"]).is_dir():
                    continue
                exe = a["run"][0]
                ok = not exe.lower().endswith(".exe") or Path(a["folder"], exe).is_file()
                (built if ok else later).append(a)
            data["apps"] = built
            if later:
                print("Not in Overarch's list yet, because they have to be built first: " + ", ".join(a["name"] for a in later))
        to.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{to.relative_to(HERE)}: made")


def commons() -> None:
    npm = shutil.which("npm")
    if not npm:
        print("Node.js is missing. Relay needs version 24 or newer, Commons 22.13 or newer: https://nodejs.org")
    elif not (HERE / "commons" / "node_modules" / "ws").is_dir():
        if subprocess.run([npm, "ci", "--omit=dev"], cwd=HERE / "commons").returncode:
            print("Commons' one package (ws) could not be fetched. Run `npm ci --omit=dev` in the folder commons.")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--no-packages", action="store_true")
    p.add_argument("--electron", default="")
    p.add_argument("--accept-licence", action="store_true")
    a = p.parse_args()
    if sys.platform != "win32" or not (3, 10) <= sys.version_info[:2] <= (3, 13):
        raise SystemExit("This needs Windows and Python 3.10 to 3.13.")
    if not a.accept_licence:
        licence()
    if not a.no_packages:
        packages()
    window_program(a.electron)
    armature()
    lists()
    commons()
    print("\nDone. Open the hub with:  pythonw overarch\\Overarch.pyw")


if __name__ == "__main__":
    main()
