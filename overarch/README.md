# Overarch

The hub. It shows all the apps of the family, opens and closes them, and says which version each one has.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13 with the packages in `requirements.txt`.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `shell/runtime`, then copy the files of `shell/program` into `shell/runtime/resources/app`.

## Start

```
python -m pip install -r requirements.txt
pythonw Overarch.pyw
```

`apps.json` lists the apps and their folders. It is different on every PC, so it is not in here: copy `apps.example.json` to `apps.json` and put your own folders in for `{SUITE}` and your `pythonw.exe` for `{PYTHONW}`. The setup of `overarch-suite` does that by itself.

`shell/program` is the window program that all apps share. `link` lets your own Claude use the apps on your PC. It is off until you say yes to Overarch's question or turn it on in Settings, and you can unlink it there.

Linking lets your Claude read and change things in these apps. You can unlink it in Settings at any time.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.

## Licence

Free to use, but not open source. You may install and use Overarch. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Overarch is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together. Claude and Claude Code are trademarks of Anthropic, PBC.
