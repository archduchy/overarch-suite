"""The other half of cuts.mjs: puts the texts in where their marks stand, hidden first and shortened then."""
from __future__ import annotations

import re

from .safe import hide, line

MARK = re.compile("\x01(\\d+),(\\d+)\x02")


def fill(answer: dict) -> dict:
    if "texts" not in answer:  # an app's script that shortens nothing
        return answer
    texts = [hide(t) for t in answer.pop("texts")]

    def put(v):
        if isinstance(v, str):
            return MARK.sub(lambda m: line(texts[int(m[1])], int(m[2])), v)
        if isinstance(v, list):
            return [put(x) for x in v]
        return {k: put(x) for k, x in v.items()} if isinstance(v, dict) else v
    return put(answer)
