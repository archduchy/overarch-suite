"""Tether's one tool for Claude: does it run, is its server on, how many devices are connected.

It asks only Windows: the process list, the visible windows and the network connections. Tether itself is never asked, none of its
files but version.json is opened, and of a server's command line only the script's name is used, since a fixed PIN may stand in it.
Addresses are counted and never given out."""
from __future__ import annotations

import os

from hub import winapi
from hub.registry import script_of

from .. import system
from ..safe import log, obj
from ..tool import Tool

UNKNOWN = "can't be told from here"


def _in(folder, p: str) -> bool:
    f, p = (os.path.normcase(os.path.normpath(str(x))) for x in (folder, p))
    return p.startswith(f + os.sep)


def _is_server(app, p, starter, own: bool) -> bool:
    """Is this process a server.py of Tether's folder? With a short path its Python says it, or the one that started it, or the window."""
    if not p or not os.path.basename(p["exe"]).lower().startswith("python"):
        return False
    script = script_of(p["argv"])[0] or ""
    if os.path.basename(script).lower() != "server.py":
        return False
    return _in(app.folder, script) if os.path.isabs(script) else own or _in(app.folder, p["exe"]) or bool(starter) and _in(app.folder, starter["exe"])


def look(app) -> dict:
    """{"running", "window", "server", "ports", "by_window", "devices"}; None is what couldn't be found out."""
    out = dict.fromkeys(("running", "window", "server", "by_window", "devices")) | {"ports": []}
    try:
        every = winapi.processes()
        some = {n: winapi.process(n) for n, (name, _) in every.items() if name.startswith("python")}
        tops = {n for n, p in some.items() if p and app.is_mine(p)}
        family = system.family(tops, {n: by for n, (_, by) in every.items()})
        out["running"] = bool(tops) or (None if any(p and app.may_be_mine(p) for p in some.values()) else False)  # started by hand with a short path: whose it is isn't said
        out["window"] = any(w["pid"] in family and w["title"] for w in winapi.top_windows())
    except OSError as e:
        log(f"tether: the processes can't be read: {e!r}")
        return out
    try:
        rows = system.tcp()
    except OSError as e:
        log(f"tether: the connections can't be read: {e!r}")
        return out
    listens = [(pid, port) for state, here, port, _, pid in rows if state == system.LISTENS and pid in some and not here.startswith("127.")]
    servers = {pid for pid, _ in listens if _is_server(app, some[pid], winapi.process(every[pid][1]), pid in family)}
    if not servers and any(some[pid] is None for pid, _ in listens):
        return out  # a Python that listens and can't be looked at: it may be the server, started as administrator
    ports = sorted({port for pid, port in listens if pid in servers})
    ends = {there for state, here, port, there, pid in rows if state == system.CONNECTED and pid in servers and port in ports and there != here and not there.startswith("127.")}
    return {**out, "server": bool(servers), "ports": ports, "by_window": bool(servers & family) if servers else None, "devices": len(ends) if servers else 0}


def status(app, a, cancel) -> dict:
    d = look(app)
    said = [f"{f'Tether {app.version.read()}'.strip()}: " + {None: f"whether it runs {UNKNOWN}.", False: "not running."}.get(
        d["running"], "running, its window is open." if d["window"] else "running without a window: beside the clock, or still opening.")]
    if d["server"] is None:
        said.append(f"Whether its server is on {UNKNOWN}.")
    elif not d["server"]:
        said.append("Its server is off, so no phone can connect.")
    else:
        said.append(f"Its server is on, port {', '.join(map(str, d['ports']))}" + ("." if d["by_window"] else ", started without the window."))
        n = d["devices"]
        said.append(f"Connected to it right now: {n or 'no'} device{'s' * (n != 1)}. Whether they are signed in, and what they see or do, {UNKNOWN}.")
    return {"text": "\n".join(said), "data": d}


TOOLS = [Tool("status", "Does Tether run, is its server on, and how many devices are connected to it. Only looks; nothing is turned on or off from here.", obj(), status)]
