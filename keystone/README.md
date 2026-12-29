# Keystone

A desk for writing long novels: chapters, characters, plot threads, timelines and checks that nothing contradicts itself.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13 with the packages in `requirements.txt`.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: put it in a folder next to the `overarch` repository, then unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `overarch/shell/runtime` and copy `overarch/shell/program` to `overarch/shell/runtime/resources/app`.

## Start

```
python -m pip install -r requirements.txt
pythonw NovelBible.pyw
```

This is the version without any novels. `books/` starts empty; the demo book for the tests is in `tools/tests/fixtures`. One test file is left out because it names something from a private book.

The Research tab reads public book lists through your own browser, and only when you start it. Look at each site's rules before you use it. The publishing rules page compares its facts with a report that is not in here, so it marks them as unconfirmed, and three tests of it fail. The guides are in `docs/`.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.
