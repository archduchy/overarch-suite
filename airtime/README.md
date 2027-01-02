# Airtime

Post calendar, drafts waiting for an OK, ideas and results per brand, for a video project. It never posts anything itself.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: put it in a folder next to the `overarch` repository, then unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `overarch/shell/runtime` and copy `overarch/shell/program` to `overarch/shell/runtime/resources/app`.

## Start

```
pythonw Airtime.pyw
```

It is a front end for a separate content project, which is not in here. It looks for that project in a folder `content` beside its own files and says so when there is none. The two brands are called `brand1` and `brand2` in this copy.

Airtime shows a video project that you already have on your PC, in the form it reads. That project is not included. Without one Airtime is empty.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`. Many tests read the content project and fail without it.

## Licence

Free to use, but not open source. You may install and use Airtime. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Airtime is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together.
