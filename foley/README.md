# Foley

Search, hear and see every sound and asset on this PC, and copy one into a project.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: put it in a folder next to the `overarch` repository, then unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `overarch/shell/runtime` and copy `overarch/shell/program` to `overarch/shell/runtime/resources/app`.

## Start

```
pythonw Foley.pyw
```

No sounds are in here. The folders it looks through are named in `settings.json`: copy `settings.example.json` to `settings.json`, put your folders in, then press Scan.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`. One test compares the shared files with the kit on the owner's PC.
