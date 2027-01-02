# Easel

Draw pixel art and animations, look through them, and review them.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13, Pillow and numpy.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: put it in a folder next to the `overarch` repository, then unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `overarch/shell/runtime` and copy `overarch/shell/program` to `overarch/shell/runtime/resources/app`.

## Start

```
python -m pip install pillow numpy
pythonw PixelArtHub.pyw
```

No drawings are in here.

- **Draw (Alt+6)** makes new drawings and opens PNG, GIF, WebP and sprite sheets. They are kept as `.easel` files in `drawings/`.
- **A finished animation** (GIF or WebP) goes into a folder of its own inside `output/`, for example `output/walk/walk.gif`, and shows up by itself. Pictures for it go into `source/`.

## Drawing

New in 1.6.0:

- Layers, frames with their own times, tags, onion skin, and a palette. Drawings up to 1024 x 1024, 240 frames and 32 layers; opening pictures, sprite sheets and sending to Review go up to 60 million pixels in all.
- Pencil, eraser, fill, line, rectangle, ellipse, colour picker, two ways to select, move and shade. Also a mirror, a grid, and every pixel you draw has hard edges.
- Unsaved work is kept while you draw, and earlier versions of a drawing can be brought back.
- Export as PNG, separate frames, a sprite sheet with its JSON, GIF or WebP, or send the drawing to Review.
- "Edit a copy" in Review opens an animation as a new drawing, when it has a sprite sheet or a GIF in its real size (`..._1x.gif`). The animation itself stays as it is.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.

## Licence

Free to use, but not open source. You may install and use Easel. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Easel is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together.
