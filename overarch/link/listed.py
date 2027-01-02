"""Whether a long mix of letters and digits is a name in Foley's own list. To safe.hide such a name looks like a key, and many
sound libraries name their files so (DSGNErie_NoiseBoxHit_10_InMotionAudio_SinisterTextures4.wav): the list tells them apart for sure."""
from __future__ import annotations

import re

from .safe import Refused, log


def known(foley):
    """known(token) for one answer. Foley's list is read once, and only when something would be hidden. A name may have been cut
    short at its end, so its beginning counts too. When the list can't be read, everything stays hidden."""
    names = None

    def look(token: str) -> bool:
        nonlocal names
        if names is None:
            from .small import _ask
            try:
                some = _ask(foley, *((f"SELECT DISTINCT {c} FROM files WHERE length({c})>=32", ()) for c in ("name", "title", "dir")))
                names = "\n".join(r[0] for rows in some for r in rows)
            except Refused as e:
                log(f"names stay hidden: {e}")
                names = ""
        return token in names and re.search(r"(?<![\w-])" + re.escape(token), names) is not None
    return look
