"""Whom the update notice believes. Constants only: nothing here is read from a setting, a file or the environment.
KEYS: {"k1": the 32 bytes of the public key in Base64, ...}. Empty: no file is ever believed, so nobody is told anything."""
PAGE = "https://github.com/OWNER/overarch-suite/releases"
HOSTS = ("github.com", "*.githubusercontent.com")
KEYS = {}
MUTEX = "OverarchAppsSetup"
CERTIFICATES = None  # Windows' own list
