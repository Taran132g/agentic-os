"""
Tweet queue: one JSON line per tweet, keyed by a stable id so nothing is drafted or posted twice.

status: new -> sent (shown to Taran on Telegram) -> posted (on X) | backlog (too old to post)
"""

import json
from datetime import datetime, timezone
from pathlib import Path

from trader_watch.paths import DATA_DIR

DRAFTS_FILE = DATA_DIR / "x" / "drafts.jsonl"


def load(path: Path = DRAFTS_FILE) -> dict[str, dict]:
    if not path.exists():
        return {}
    rows = (json.loads(line) for line in path.read_text().splitlines() if line.strip())
    return {r["id"]: r for r in rows}


def _write(rows: dict[str, dict], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows.values()))
    tmp.replace(path)


def draft(id_: str, kind: str, text: str, status: str = "new") -> dict:
    return {"id": id_, "kind": kind, "text": text, "status": status,
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "tweet_id": None}


def add(new: list[dict], path: Path = DRAFTS_FILE) -> list[dict]:
    """Store drafts not seen before; return only those."""
    rows = load(path)
    fresh = [d for d in new if d["id"] not in rows]
    if fresh:
        _write({**rows, **{d["id"]: d for d in fresh}}, path)
    return fresh


def mark(id_: str, path: Path = DRAFTS_FILE, **fields) -> None:
    rows = load(path)
    if id_ in rows:
        _write({**rows, id_: {**rows[id_], **fields}}, path)
