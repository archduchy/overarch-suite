"""Runs a command and everything it starts so that none of it can make a sound. Nothing in Windows is changed: no volume, no sound scheme, no device.

It watches the command as a debugger does. Windows reports every program that the command starts, and every library a program loads, before the first
instruction of it runs. In these programs' own memory the few ways to a sound get a stop at their first instruction and then a plain "done":
  win32u        what every box, TaskDialog and MessageBeep asks Windows with
  winmm         PlaySound and sndPlaySound
  kernelbase    Beep
  mmdevapi      the one door to the sound devices: waveOut, DirectSound, WASAPI and Chromium's sound all go through it
  wpnapps       Windows' notifications, which Windows itself plays a sound for
Each stop is noted, so a run says what would have made a sound. A program in which a way cannot be closed is ended at once, and the run is BAD.
Not covered: what Windows plays from its own core for a key that a window cannot use, which is the "Default Beep" of the sound scheme."""
import ctypes
import os
import struct
import subprocess
import sys
import time
from ctypes import wintypes as W
from pathlib import Path

k = ctypes.WinDLL("kernel32", use_last_error=True)
P = ctypes.c_void_p
for name, back, args in (("OpenThread", P, (W.DWORD, W.BOOL, W.DWORD)), ("CloseHandle", W.BOOL, (P,)), ("TerminateProcess", W.BOOL, (P, W.UINT)),
                         ("ReadProcessMemory", W.BOOL, (P, P, P, ctypes.c_size_t, P)), ("WriteProcessMemory", W.BOOL, (P, P, P, ctypes.c_size_t, P)),
                         ("FlushInstructionCache", W.BOOL, (P, P, ctypes.c_size_t)), ("GetFinalPathNameByHandleW", W.DWORD, (P, W.LPWSTR, W.DWORD, W.DWORD)),
                         ("GetThreadContext", W.BOOL, (P, P)), ("Wow64GetThreadContext", W.BOOL, (P, P)), ("WaitForDebugEvent", W.BOOL, (P, W.DWORD)),
                         ("ContinueDebugEvent", W.BOOL, (W.DWORD, W.DWORD, W.DWORD))):
    f = getattr(k, name)
    f.restype, f.argtypes = back, args

DONE, NO_CLASS, FAILED = 1, 0x80040111, 0x80004005
# library: {its function: (what it answers, bytes of arguments that a 32-bit one takes off the stack)}
DOORS = {
    "win32u.dll": {"NtUserMessageBeep": (DONE, 4), "NtUserPlayEventSound": (DONE, 4)},
    "winmm.dll": {"PlaySound": (DONE, 12), "PlaySoundA": (DONE, 12), "PlaySoundW": (DONE, 12), "sndPlaySoundA": (DONE, 8), "sndPlaySoundW": (DONE, 8)},
    "kernelbase.dll": {"Beep": (DONE, 8)},
    "mmdevapi.dll": {"DllGetClassObject": (NO_CLASS, 12), "ActivateAudioInterfaceAsync": (FAILED, 20)},
    "wpnapps.dll": {"DllGetActivationFactory": (NO_CLASS, 8)},
}
STOPPED, CREATED, GONE, LOADED, UNLOADED = 1, 3, 5, 6, 7
GO_ON, NOT_MINE = 0x00010002, 0x80010001
STOPS = (0x80000003, 0x4000001F)                            # a breakpoint, and one in a 32-bit program


class Event(ctypes.Structure):
    _fields_ = [("code", W.DWORD), ("pid", W.DWORD), ("tid", W.DWORD), ("pad", W.DWORD), ("u", ctypes.c_ubyte * 160)]


def exports(file: str) -> tuple[bool, dict[str, int]]:
    """Whether a library is a 64-bit one, and where its functions begin."""
    d = Path(file).read_bytes()
    head, = struct.unpack_from("<I", d, 60)
    count, size = struct.unpack_from("<H", d, head + 6)[0], struct.unpack_from("<H", d, head + 20)[0]
    wide = struct.unpack_from("<H", d, head + 24)[0] == 0x20B
    parts = [struct.unpack_from("<IIII", d, head + 24 + size + 40 * i + 8) for i in range(count)]

    def at(place: int) -> int:
        return next(place - start + raw for length, start, rawsize, raw in parts if start <= place < start + max(length, rawsize))
    table = at(struct.unpack_from("<I", d, head + 24 + (112 if wide else 96))[0])
    names, starts, words, order = struct.unpack_from("<IIII", d, table + 24)
    found = {}
    for i in range(names):
        a = at(struct.unpack_from("<I", d, at(words) + 4 * i)[0])
        found[d[a:d.index(b"\0", a)].decode("ascii")] = struct.unpack_from("<I", d, at(starts) + 4 * struct.unpack_from("<H", d, at(order) + 2 * i)[0])[0]
    return wide, found


class Watch:
    """One command and all it starts. `asked` holds every sound that was asked for: seconds, program, function, its first argument."""

    def __init__(self):
        self.asked, self.bad, self.programs = [], [], {}    # programs: every one that ran, by pid
        self._open, self._doors, self._known, self._begun, self.left, self.t0 = {}, {}, {}, set(), [], time.time()

    def _file(self, handle) -> str:
        name = ctypes.create_unicode_buffer(1024)
        return name.value.removeprefix("\\\\?\\") if handle and k.GetFinalPathNameByHandleW(handle, name, 1024, 0) else ""

    def _end(self, pid: int, why: str) -> None:
        self.bad.append(f"{self.programs.get(pid)} ({pid}): {why}")
        k.TerminateProcess(self._open[pid], 1)

    def _close(self, pid: int, base: int, file: str) -> None:
        name = os.path.basename(file).lower()
        if name not in DOORS:
            return
        wide, where = self._known[file] = self._known.get(file) or exports(file)
        for function, (answer, off) in DOORS[name].items():
            if function not in where:
                self._end(pid, f"{name} has no {function}")
                return
            code = b"\xCC\xB8" + struct.pack("<I", answer) + (b"\xC3" if wide else b"\xC2" + struct.pack("<H", off))
            place = base + where[function]
            if not k.WriteProcessMemory(self._open[pid], place, code, len(code), None):
                self._end(pid, f"{function} could not be closed: {ctypes.get_last_error()}")
                return
            k.FlushInstructionCache(self._open[pid], place, len(code))
            self._doors[pid][place] = (function, code, wide, base)

    def _still_closed(self, pid: int) -> None:
        for place, (function, code, *_) in self._doors[pid].items():
            now = ctypes.create_string_buffer(len(code))
            if not k.ReadProcessMemory(self._open[pid], place, now, len(code), None) or now.raw != code:
                self._end(pid, f"{function} did not stay closed")
                return

    def _first(self, pid: int, tid: int, wide: bool):
        """The first argument of the function that a thread stopped in."""
        thread = k.OpenThread(0x0048, False, tid)
        try:
            room = ctypes.create_string_buffer(1232 + 16)
            at = (ctypes.addressof(room) + 15) & ~15
            if wide:
                ctypes.c_uint32.from_address(at + 0x30).value = 0x100002
                return ctypes.c_uint64.from_address(at + 0x80).value if k.GetThreadContext(thread, at) else None
            ctypes.c_uint32.from_address(at).value = 0x10001
            value = ctypes.c_uint32()
            if k.Wow64GetThreadContext(thread, at) and k.ReadProcessMemory(self._open[pid], ctypes.c_uint32.from_address(at + 196).value + 4, ctypes.byref(value), 4, None):
                return value.value
            return None
        finally:
            k.CloseHandle(thread)

    def _one(self, e: Event) -> int:
        u = ctypes.addressof(e.u)
        if e.code == CREATED:
            file, process, _, base = (ctypes.c_uint64.from_address(u + 8 * i).value for i in range(4))
            self._open[e.pid], self._doors[e.pid] = P(process), {}      # Windows closes this handle itself once the program is gone
            self.programs[e.pid] = os.path.basename(self._file(P(file)))
            if file:
                k.CloseHandle(P(file))
        elif e.code == LOADED:
            file, base = (ctypes.c_uint64.from_address(u + 8 * i).value for i in range(2))
            name = self._file(P(file))
            if file:
                k.CloseHandle(P(file))
            if name:
                self._close(e.pid, base, name)
            else:
                self._end(e.pid, "a library without a name was loaded")
            self._still_closed(e.pid)
        elif e.code == UNLOADED:                            # its doors went with it; loaded again, they are closed again
            base = ctypes.c_uint64.from_address(u).value
            self._doors[e.pid] = {place: door for place, door in self._doors[e.pid].items() if door[3] != base}
        elif e.code == GONE:
            del self._open[e.pid], self._doors[e.pid]
            self._begun -= {(e.pid, s) for s in STOPS}      # Windows gives a number out again
        elif e.code == STOPPED:
            code, place = ctypes.c_uint32.from_address(u).value, ctypes.c_uint64.from_address(u + 16).value
            if code in STOPS:
                door = self._doors[e.pid].get(place)
                if door:
                    self.asked.append((round(time.time() - self.t0, 1), self.programs[e.pid], door[0], self._first(e.pid, e.tid, door[2])))
                    return GO_ON
                if (e.pid, code) not in self._begun:        # Windows stops a watched program once itself before it begins, a 32-bit one once in each way
                    self._begun.add((e.pid, code))
                    return GO_ON
            return NOT_MINE                                 # the program's own business
        return GO_ON

    def run(self, start, seconds: float, look=None):
        """`start` starts the command with creation flag 1 and gives back its pid. Gives back its exit code, or None when the time was over. What the command
        left running is ended with it and is named in `left`. `look`, if given, is called about once a second and gives back the pids of programs that must all
        be watched ones."""
        os.environ["_NO_DEBUG_HEAP"] = "1"                  # else Windows gives watched programs its slow memory for finding faults
        root, e, end, code, looked, strange = start(), Event(), self.t0 + seconds, None, 0.0, set()
        while True:
            if k.WaitForDebugEvent(ctypes.byref(e), 500):
                if e.code == GONE and e.pid == root:
                    code, end = ctypes.c_uint32.from_address(ctypes.addressof(e.u)).value, time.time() + 3     # its console window ends a moment later
                answer = NOT_MINE
                try:
                    answer = self._one(e)
                finally:
                    k.ContinueDebugEvent(e.pid, e.tid, answer)
            if code is not None and (not self._open or time.time() > end):
                break
            if code is None and time.time() > end:
                break
            if look and time.time() - looked > 1:
                looked = time.time()
                for pid in look() - set(self.programs) - strange:
                    strange.add(pid)
                    self.bad.append(f"program {pid} is not watched and has a window here")
        self.left = [f"{self.programs[pid]} ({pid})" for pid in self._open]
        for handle in self._open.values():
            k.TerminateProcess(handle, 1)
        while self._open and k.WaitForDebugEvent(ctypes.byref(e), 5000):
            if e.code == GONE:
                self._open.pop(e.pid, None)
            k.ContinueDebugEvent(e.pid, e.tid, GO_ON if e.code != STOPPED else NOT_MINE)
        return code

    def words(self) -> str:
        lines = [f"no sound: {len(self.programs)} programs watched, {len(self.asked)} times a sound was asked for, none was let out"]
        lines += [f"  after {s} s: {program}, {function}({'?' if a is None else hex(a)})" for s, program, function, a in self.asked]
        return "\n".join(lines + [f"BAD  no sound: {b}" for b in self.bad])


def popen(line, **more):
    """For `run`: a command started with subprocess."""
    return lambda: subprocess.Popen(line, creationflags=1 | 0x08000000, **more).pid


if __name__ == "__main__":                                  # python no_sound.py <seconds> <command>: its words, then the sounds it asked for; its exit code
    w = Watch()
    result = w.run(popen(sys.argv[2:], stdout=sys.stdout, stderr=sys.stderr), float(sys.argv[1]))
    print(w.words())
    if w.left:
        print("BAD  still ran at the end and was ended: " + ", ".join(w.left))
    sys.exit(1 if w.bad or w.left or result is None else result)
