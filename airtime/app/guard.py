"""A lock on what a helper process may do, set before any of the content project's code is loaded.

Python tells an audit hook about every file it opens, every program it starts and every network call. install() refuses
all of them except reading inside the named folders and, for the one process that saves a decision, writing the named
files. It cannot be taken off again.

It guards against mistakes (code there that changes later), not against malice: Python reports the opening of a file, not
what is done with it afterwards. A file opened for adding can still be emptied with truncate() on the open file, and
compiled modules can do things without a report. So decide.py also compares the decision log before and after."""
from __future__ import annotations

import os
import re
import sys

SECRET = re.compile(r"(^\.(salt|env))|(key\.txt$)|credential|token|secret|cookie|login|\.pem$", re.I)
NEVER = ("subprocess.", "_winapi.Create", "os.system", "os.startfile", "os.exec", "os.spawn", "os.posix_spawn", "os.fork",
         "socket.", "urllib.", "http.client.", "ftplib.", "smtplib.", "poplib.", "imaplib.", "telnetlib.", "webbrowser.",
         "winreg.CreateKey", "winreg.SetValue", "winreg.DeleteKey", "winreg.DeleteValue", "os.link", "os.symlink",
         "os.truncate", "os.chmod", "os.chown", "os.utime", "os.rmdir", "os.setxattr", "shutil.", "tempfile.", "sqlite3.",
         "ctypes.", "os.kill", "_winapi.TerminateProcess", "cpython.PyInterpreterState_New")
WRITING = (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
           | getattr(os, "O_TEMPORARY", 0))  # O_TEMPORARY deletes the file when it is closed
INTERPRETERS = ("_xxsubinterpreters", "_interpreters", "_testcapi", "_testinternalcapi", "_testmultiphase")  # a second interpreter in this process would run without the hook


def norm(p) -> str:
    return os.path.normcase(os.path.realpath(os.path.abspath(os.fsdecode(p))))


def install(read=(), write=(), replace=(), append=()) -> list:
    """read: folders that may be read (Python's own are always). write: exact files that may be opened for writing.
    append: exact files that may only be opened for adding, not for overwriting (see above for what that leaves open).
    replace: (from, to) pairs that may be renamed, whose first one may also be removed. Returns the list of refusals."""
    python = [norm(p) for p in (sys.base_prefix, sys.prefix)]
    folders = [norm(p) for p in read]
    files, adds = {norm(p) for p in write}, {norm(p) for p in append}
    moves = {(norm(a), norm(b)) for a, b in replace}
    drops = {a for a, _ in moves}
    refused: list = []

    def no(what):
        if len(refused) < 50:
            refused.append(what)
        raise PermissionError(f"not allowed here: {what}")

    def inside(p, where):
        return any(p == f or p.startswith(f + os.sep) for f in where)

    def hook(event, args):
        if event == "open":
            path, mode, flags = (*args, None, None)[:3]
            if isinstance(path, int):
                return
            p = norm(path)
            if (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & WRITING):
                adding = (isinstance(flags, int) and flags & os.O_APPEND
                          and not flags & (os.O_TRUNC | os.O_RDWR | getattr(os, "O_TEMPORARY", 0)))
                if p not in files and not (p in adds and adding):
                    no(f"write {p}")
            elif p == norm(os.devnull) or p.startswith("\\\\.\\"):
                return
            elif inside(p, python):
                return
            elif not inside(p, folders) or SECRET.search(os.path.basename(p)):
                no(f"read {p}")
        elif event == "os.rename":
            if (norm(args[0]), norm(args[1])) not in moves:
                no(f"rename {args[0]}")
        elif event == "os.remove":
            if norm(args[0]) not in drops:
                no(f"remove {args[0]}")
        elif event == "os.mkdir":
            if not os.path.isdir(args[0]):  # makedirs(exist_ok) on a folder that is there changes nothing
                no(f"new folder {args[0]}")
        elif event == "import":
            if args[0] in INTERPRETERS:
                no(event)
        elif event.startswith(NEVER):
            no(event)
    sys.addaudithook(hook)
    return refused
