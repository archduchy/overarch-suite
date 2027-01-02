"""Textures of a model: the size comes from the header, and only what is drawn is opened, made smaller at once."""
from __future__ import annotations

import io

from PIL import Image

from m_base import MOST_PICTURES, Model, Picture
from w_base import FORMATS, MOST_PIXELS, Bad, as_rgba

LARGEST = 1024   # to draw with; the size told is the file's own


def add(model: Model, name: str, source, used="colour") -> int:
    """source: bytes, a path, or None when it is not there. The number of the picture in the model."""
    pic = Picture(name=name[:120], used=used)
    model.pictures.append(pic)
    n = len(model.pictures) - 1
    if source is None:
        pic.why = "not in the file and not found beside it"
        return n
    if n >= MOST_PICTURES:
        pic.why = f"only the first {MOST_PICTURES} are opened"
        return n
    try:
        im = Image.open(io.BytesIO(source) if isinstance(source, (bytes, memoryview)) else source, formats=FORMATS)
    except (OSError, ValueError, SyntaxError) as e:
        pic.why = f"can't be opened as a picture ({type(e).__name__})"
        return n
    pic.size = im.size
    if im.width * im.height > MOST_PIXELS:
        pic.why = f"has {im.width} x {im.height} px, too large to open here"
        return n
    if used != "colour":
        return n
    try:
        if max(im.size) > LARGEST:
            im.draft("RGB", (LARGEST, LARGEST))
        im = as_rgba(im)
        if max(im.size) > LARGEST:
            im.thumbnail((LARGEST, LARGEST), Image.BOX)
        pic.image = im
    except (OSError, ValueError, SyntaxError, Bad) as e:
        pic.why = f"is damaged ({type(e).__name__})"
    return n


def beside(files: dict, name: str):
    """A file next to the model or in the folder the caller named: by its relative path, then by its name alone."""
    key = name.replace("\\", "/").lower().strip()
    while key.startswith("./"):
        key = key[2:]
    return files.get(key) or files.get(key.rsplit("/", 1)[-1])
