"""Checkpoint's tools for sessions, behind the two of small.py (`games`, `game`): who works in which Studio place, how many
Studios fit, versions, a game's state, playtests, faults, and the list before a publish; copies of places and what differs between
them, pictures of maps from fixed cameras, scripted matches. Checkpoint's own files are only read."""
from __future__ import annotations

from . import marquee_copies, marquee_games, marquee_match, marquee_places, marquee_same, marquee_studio, marquee_views

TOOLS = [*marquee_places.TOOLS, *marquee_studio.TOOLS, *marquee_games.TOOLS, *marquee_copies.TOOLS, *marquee_same.TOOLS, *marquee_views.TOOLS, *marquee_match.TOOLS]
