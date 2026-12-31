"""The child process of the model tools: one JSON request on stdin, one JSON answer on stdout. Started by __init__.py with
Python -I -B. argv: the folder with Pillow and numpy. It writes only into the folder it is told to."""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "pics")]
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.path.append(os.path.dirname(os.path.dirname(HERE)))      # for link.rbxfile
sys.dont_write_bytecode = True
import w_base  # noqa: E402
from w_base import plain  # noqa: E402, F401

MOST_MEMORY = 1_400_000_000


def bounded() -> str:
    """Windows itself refuses this process more memory than MOST_MEMORY. "" or why it could not be set."""
    if os.name != "nt":
        return "this is not Windows"
    import ctypes
    from ctypes import wintypes as w

    class Basic(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("flags", w.DWORD), ("c", ctypes.c_size_t), ("d", ctypes.c_size_t), ("e", w.DWORD), ("f", ctypes.c_size_t),
                    ("g", w.DWORD), ("h", w.DWORD)]

    class Limits(ctypes.Structure):
        _fields_ = [("basic", Basic), ("io", ctypes.c_uint64 * 6), ("one", ctypes.c_size_t), ("all", ctypes.c_size_t), ("peak1", ctypes.c_size_t), ("peak2", ctypes.c_size_t)]
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = k.GetCurrentProcess.restype = w.HANDLE
    k.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]
    k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    job = k.CreateJobObjectW(None, None)
    x = Limits(one=MOST_MEMORY)
    x.basic.flags = 0x100   # JOB_OBJECT_LIMIT_PROCESS_MEMORY
    if not job or not k.SetInformationJobObject(job, 9, ctypes.byref(x), ctypes.sizeof(x)) or not k.AssignProcessToJobObject(job, k.GetCurrentProcess()):
        return f"Windows error {ctypes.get_last_error()}"
    return ""


def answer(req: dict) -> dict:
    return w_base.answer(req, dict.fromkeys(("model_look", "model_measure", "model_check"), "m_tools"),
                         f"That needs more memory than a model tool may take ({MOST_MEMORY / 1e9:.1f} GB). Look at a part of the model with `only`, or at fewer models at once.")


if __name__ == "__main__":
    why = bounded()
    w_base.serve(answer, f"The memory limit for this look could not be set ({why})." if why else "")
