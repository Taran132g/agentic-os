"""
Grade the live signals (signals.jsonl, written by the watcher on Oracle) on real prices,
with the same follower rules as the multi-year backtest.
"""

import json
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path

from trader_watch.assets import kind, normalize
from trader_watch.calls import dedupe
from trader_watch.multiyear.candles import Bars
from trader_watch.multiyear.simulate import simulate
from trader_watch.paths import SIGNALS_FILE, TRADERS_FILE

CLOSED = {"stop", "target", "breakeven", "time", "manual"}
PRICE_LOOKBACK = timedelta(days=20)      # bars before the call, for the volatility stop

log = logging.getLogger("trader_watch.x")


def label(name: str) -> str:
    return name.removeprefix("Trader ").replace(" (VIP)", "").strip()


def load_traders(path: Path = TRADERS_FILE) -> dict[str, dict]:
    """name -> {label, market, public}. Traders with "tweet": false (Matter's Arena) are left out."""
    out = {}
    for t in json.loads(path.read_text()):
        if t.get("tweet", True) is False:
            continue
        out[t["name"]] = {"label": t.get("label") or label(t["name"]), "market": t.get("market"),
                          "public": bool(t.get("public"))}
    return out


def load_calls(traders: dict[str, dict], path: Path = SIGNALS_FILE) -> list[dict]:
    """new_trade signals from tweetable traders, as calls the simulator understands."""
    calls = []
    for line in path.read_text().splitlines() if path.exists() else []:
        s = json.loads(line)
        t = traders.get(s.get("trader"))
        if not t or s.get("kind") != "new_trade" or not s.get("asset") or s.get("side") not in ("long", "short"):
            continue
        if kind(s["asset"], t["market"]) == "none":
            continue
        calls.append({**s, "entry_type": "limit" if s.get("entry") else "market", "horizon": "swing",
                      "norm_asset": normalize(s["asset"]), "market": t["market"],
                      "trader_label": t["label"], "public": t["public"]})
    return dedupe(calls)


def grade(calls: list[dict], now: datetime | None = None) -> list[dict]:
    """Each call + its simulate.Result. Price cache is per day, so a daily run fetches once."""
    if not calls:
        return []
    today = (now or datetime.now(timezone.utc)).replace(hour=0, minute=0, second=0, microsecond=0)
    first = {}
    for c in calls:
        when = datetime.fromisoformat(c["date"])
        first[c["norm_asset"]] = min(first.get(c["norm_asset"], when), when)
    bars = Bars(min(first.values()) - PRICE_LOOKBACK, today,
                spans={a: (t - PRICE_LOOKBACK, today) for a, t in first.items()})
    out = []
    for c in calls:
        df, res = bars.get(c["asset"], datetime.fromisoformat(c["date"]), c["market"])
        out.append({**c, **simulate(c, df, res).as_dict()})
    return out


def is_closed(g: dict) -> bool:
    return g.get("status") == "filled" and g.get("exit_reason") in CLOSED


def board(graded: list[dict], now: datetime, days: int) -> list[dict]:
    """Per-trader totals over calls that closed in the last `days`, best first."""
    since = (now - timedelta(days=days)).isoformat()
    by: dict[str, list[float]] = {}
    for g in graded:
        if is_closed(g) and g["exit_time"] >= since:
            by.setdefault(g["trader_label"], []).append(g["r_net"])
    rows = [{"label": k, "total_r": sum(v), "n": len(v), "win": sum(r > 0 for r in v) / len(v)}
            for k, v in by.items()]
    return sorted(rows, key=lambda r: r["total_r"], reverse=True)
