"""Send app.log of a test run to a temp file, so tests never push real errors out of the project's app.log.

Import it before novelkit (it also works after). Subprocesses inherit it through NOVELKIT_LOG."""
from __future__ import annotations

import atexit
import os
import shutil
import sys
import tempfile
from pathlib import Path

_DIR = Path(tempfile.mkdtemp(prefix="overarch-test-log-"))
LOG = _DIR / "app.log"
os.environ["NOVELKIT_LOG"] = str(LOG)
atexit.register(shutil.rmtree, _DIR, ignore_errors=True)
for _name in ("novelkit.app", "tools.novelkit.app"):
    if _name in sys.modules:
        sys.modules[_name].LOG = LOG
