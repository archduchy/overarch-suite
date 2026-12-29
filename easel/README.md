# Easel

Look through, review and version pixel art and animations.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13, Pillow and numpy.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: put it in a folder next to the `overarch` repository, then unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `overarch/shell/runtime` and copy `overarch/shell/program` to `overarch/shell/runtime/resources/app`.

## Start

```
python -m pip install pillow numpy
pythonw PixelArtHub.pyw
```

No drawings are in here. Put a finished animation (GIF or WebP) into a folder of its own inside `output/`, for example `output/walk/walk.gif`, and it shows up by itself. Drawings go into `source/`.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.
