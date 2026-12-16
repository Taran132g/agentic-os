"""Call hygiene shared by the backtest and the tweet scorecard."""

from datetime import datetime, timedelta

from trader_watch.assets import normalize

DEDUPE_WINDOW = timedelta(hours=12)
SAME_ENTRY = 0.02


def dedupe(calls: list[dict]) -> list[dict]:
    """A trader re-posting the same call within 12h (same side, entry within 2%) is one trade."""
    out, last = [], {}
    for c in sorted(calls, key=lambda c: c["date"]):
        key = (c["trader"], normalize(c["asset"]), c["side"])
        prev = last.get(key)
        if prev and datetime.fromisoformat(c["date"]) - datetime.fromisoformat(prev["date"]) < DEDUPE_WINDOW:
            a, b = prev.get("entry"), c.get("entry")
            if (a is None and b is None) or (a and b and abs(a / b - 1) < SAME_ENTRY):
                continue
        last[key] = c
        out.append(c)
    return out
