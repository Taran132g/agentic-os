"""
Tweet text. Pure functions, no I/O: every tweet the system can post is written here.

Paid channels are only ever tweeted AFTER a call has closed (closed_call / scoreboard).
new_call is for traders marked "public": true in traders.json (free channels, credited).
"""

import unicodedata
from datetime import datetime

TWEET_LIMIT = 280
CLOSED_PHRASE = {"target": "target hit", "stop": "stopped out", "breakeven": "first target, then out at entry",
                 "time": "closed at the time limit", "manual": "closed by the trader"}
FOOTER = "Graded on real prices, not the trader's own recap."


def weighted_len(text: str) -> int:
    """X's count: Latin text and punctuation weigh 1, CJK and emoji weigh 2."""
    total = 0
    for ch in unicodedata.normalize("NFC", text):
        cp = ord(ch)
        light = cp <= 0x10FF or 0x2000 <= cp <= 0x200D or 0x2010 <= cp <= 0x201F or 0x2032 <= cp <= 0x2037
        total += 1 if light else 2
    return total


def fit(lines: list[str], optional: list[str] = ()) -> str:
    """Join lines; add optional lines only while the tweet stays within the limit."""
    text = "\n".join(lines)
    if weighted_len(text) > TWEET_LIMIT:
        raise ValueError(f"tweet over {TWEET_LIMIT}: {text!r}")
    for extra in optional:
        if weighted_len(f"{text}\n{extra}") <= TWEET_LIMIT:
            text = f"{text}\n{extra}"
    return text


def price(v: float | None) -> str:
    if v is None:
        return "?"
    if abs(v) >= 1000:
        return f"{v:,.0f}"
    if abs(v) >= 1:
        return f"{v:,.2f}".rstrip("0").rstrip(".")
    return f"{v:.4g}"


def cashtag(asset: str) -> str:
    return f"${asset}"


def _day(iso: str) -> str:
    return datetime.fromisoformat(iso).strftime("%b %-d")


def _mark(r: float) -> str:
    return "✅" if r > 0.05 else "❌" if r < -0.05 else "➖"


def _levels(c: dict) -> str:
    stop = f"Stop {price(c['stop_used'])}" + (" (none given)" if c.get("implied_stop") else "")
    targets = list(c.get("targets") or [])[:3]
    tgt = f"Targets {' / '.join(price(t) for t in targets)}" if targets else ""
    return " · ".join(x for x in (f"Entry {price(c['fill'])}", stop, tgt) if x)


def closed_call(c: dict) -> str:
    """One finished call, with its real result. c = a graded signal (simulate.Result fields merged in)."""
    r = c["r_net"]
    move = r * c["stop_pct"] * 100          # after fees, so it always agrees with R
    held = datetime.fromisoformat(c["exit_time"]) - datetime.fromisoformat(c["fill_time"])
    days = max(1, round(held.total_seconds() / 86400))
    head = f"{_mark(r)} {c['trader_label']} · {cashtag(c['norm_asset'])} {c['side']} · {r:+.1f}R ({move:+.1f}%)"
    when = f"Called {_day(c['date'])}, {CLOSED_PHRASE.get(c['exit_reason'], 'closed')} {_day(c['exit_time'])} ({days}d)"
    return fit([head, _levels(c), when], optional=[FOOTER])


def new_call(c: dict) -> str:
    """Live call from a PUBLIC source only (never a paid channel)."""
    head = f"📣 New call · {c['trader_label']} · {cashtag(c['norm_asset'])} {c['side']}"
    entry = f"Entry {price(c['entry'])}" if c.get("entry") else "Entry at market"
    stop = f"Stop {price(c['stop'])}" if c.get("stop") else "No stop given"
    targets = " / ".join(price(t) for t in (c.get("targets") or [])[:3])
    levels = " · ".join(x for x in (entry, stop, f"Targets {targets}" if targets else "") if x)
    return fit([head, levels], optional=["Tracking it; the result gets posted when it closes."])


def scoreboard(rows: list[dict], days: int) -> str:
    """rows: {label, total_r, n, win} sorted best first."""
    lines = [f"Signal scoreboard, last {days} days", "Every call graded on real prices, same rules for all", ""]
    for i, row in enumerate(rows, 1):
        lines.append(f"{i}. {row['label']}: {row['total_r']:+.1f}R ({row['n']} calls, {row['win']:.0%} wins)")
    return fit(lines)
