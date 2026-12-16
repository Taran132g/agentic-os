"""Filesystem layout shared by every trader_watch module (same on the Mac and on Oracle)."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "trader_watch"
TRADERS_FILE = Path(__file__).resolve().parent / "traders.json"
SIGNALS_FILE = DATA_DIR / "signals.jsonl"
