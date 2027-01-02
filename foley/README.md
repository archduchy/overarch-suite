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

Foley repeats what files on your PC say about a licence. It doesn't check it. Read the licence yourself before you publish or pass a file on.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`. One test compares the shared files with the kit on the owner's PC.

## Licence

Free to use, but not open source. You may install and use Foley. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Foley is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together.
