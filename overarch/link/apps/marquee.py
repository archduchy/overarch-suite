"""Checkpoint's tools for sessions, behind the two of small.py (`games`, `game`): who works in which Studio place, how many
Studios fit, versions, a game's state, playtests, faults, and the list before a publish. Checkpoint's own files are only read."""
from __future__ import annotations

from . import marquee_games, marquee_places, marquee_studio

TOOLS = [*marquee_places.TOOLS, *marquee_studio.TOOLS, *marquee_games.TOOLS]
