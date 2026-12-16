#!/usr/bin/env python3.11
"""
Trader council: rank the followed traders by graded track record x style match.

  1. extract  posts (history.jsonl) -> structured calls via claude -p   -> calls.jsonl
  2. grade    replay each call on hourly candles (yfinance)             -> graded.jsonl
  3. score    expectancy (R), Bayesian-shrunk, x style match x prior    -> council.json

Calls are graded against real prices, never the trader's own "TP hit" posts:
traders announce wins and go quiet on losses.

  python3.11 -m trader_watch.council all        # sync + extract + grade + score
  python3.11 -m trader_watch.council score      # re-score only
"""

import json
import logging
import math
import os
import statistics
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from trader_watch.brief import DATA_DIR, ORACLE, SNAPSHOT_FILE, SSH_KEY, TRADERS_FILE

HISTORY_FILE = DATA_DIR / "history.jsonl"
CALLS_FILE = DATA_DIR / "calls.jsonl"
GRADED_FILE = DATA_DIR / "graded.jsonl"
COUNCIL_FILE = DATA_DIR / "council.json"

BATCH_POSTS = 40
PARALLEL = 6
EXTRACT_TIMEOUT = 900
BATCH_CACHE = DATA_DIR / "extract_cache"   # one file per batch, so reruns resume
EXTRACT_MODEL = os.environ.get("COUNCIL_EXTRACT_MODEL", "sonnet")
MAX_HOLD = timedelta(days=14)        # ungraded after this → marked to market
SHRINK_K = 15                        # pseudo-calls pulling expectancy toward 0R
RECENCY_HALF_LIFE_DAYS = 60
PRIORITY_TRADER = "Dr. Profit (VIP)"
PRIORITY_FLOOR = 0.30
MIN_GRADED = 8                       # below this, track record is unknown → neutral factor
IMPLIED_STOP_ATR = 2.0               # no stop given → stop at 2x average daily range
NEUTRAL_PERF, NEUTRAL_MATCH = 0.15, 0.5

log = logging.getLogger("council")

# ── 1. extract ─────────────────────────────────────────────────────────────

EXTRACT_PROMPT = """Extract every NEW trade call from these Telegram posts by {trader}.
A call = the trader opening or recommending a position with a direction. Skip \
commentary, promos, results recaps ("TP hit", "+2R") and updates to existing \
calls, unless the update is a brand-new entry.

For each call output one JSON object per line (JSONL), nothing else:
{{"post_id": <int>, "date": "<iso from the post>", "asset": "<ticker, e.g. BTC, ETH, SOL, XAU, WTI, SPX, NVDA>", \
"side": "long"|"short", "entry": <number or null if 'market/cmp/now'>, \
"entry_high": <upper bound if a range, else null>, "stop": <number or null>, \
"targets": [<numbers>], "horizon": "scalp"|"swing"|"position", "confidence": <0-1 how clearly this is a call>}}

Use the midpoint rule yourself only via entry/entry_high; never invent prices \
that aren't in the text. If there are no calls, output nothing.

POSTS:
{posts}
"""


def _batches(posts: list[dict]) -> list[tuple[str, list[dict]]]:
    by = defaultdict(list)
    for p in posts:
        by[p["trader"]].append(p)
    out = []
    for trader, ps in by.items():
        ps.sort(key=lambda p: p["date"])
        out += [(trader, ps[i:i + BATCH_POSTS]) for i in range(0, len(ps), BATCH_POSTS)]
    return out


def parse_jsonl(raw: str) -> list[dict]:
    calls = []
    for line in raw.splitlines():
        line = line.strip().strip(",")
        if not line.startswith("{"):
            continue
        try:
            calls.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return calls


def _batch_key(trader: str, posts: list[dict]) -> Path:
    return BATCH_CACHE / f"{posts[0]['chat_id']}_{posts[0]['id']}_{posts[-1]['id']}.jsonl"


def _extract_batch(item: tuple[str, list[dict]]) -> list[dict]:
    trader, posts = item
    cache = _batch_key(trader, posts)
    if cache.exists():
        return [json.loads(l) for l in cache.read_text().splitlines() if l.strip()]
    body = "\n\n".join(f"[post {p['id']} · {p['date']}]\n{p['text'][:1500]}" for p in posts)
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    try:
        r = subprocess.run(["claude", "-p", "--model", EXTRACT_MODEL],
                           input=EXTRACT_PROMPT.format(trader=trader, posts=body),
                           capture_output=True, text=True, timeout=EXTRACT_TIMEOUT, env=env)
    except subprocess.TimeoutExpired:
        log.error("extract timed out for %s batch %s (retried next run)", trader, cache.name)
        return []
    if r.returncode != 0:
        log.error("extract failed for %s: %s", trader, r.stderr[:300])
        return []
    calls = parse_jsonl(r.stdout)
    for c in calls:
        c["trader"] = trader
    cache.write_text("".join(json.dumps(c, ensure_ascii=False) + "\n" for c in calls))
    log.info("%s: %d posts -> %d calls", trader, len(posts), len(calls))
    return calls


def load_posts() -> list[dict]:
    """One-off deep history plus everything the live watcher has collected since."""
    seen, posts = set(), []
    for f in (HISTORY_FILE, DATA_DIR / "posts.jsonl"):
        lines = f.read_text().splitlines() if f.exists() else []
        for line in lines:
            p = json.loads(line)
            key = (p["chat_id"], p["id"])
            if p.get("text") and key not in seen:
                seen.add(key)
                posts.append(p)
    return posts


def extract() -> list[dict]:
    posts = load_posts()
    BATCH_CACHE.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(PARALLEL) as ex:
        calls = [c for batch in ex.map(_extract_batch, _batches(posts)) for c in batch]
    CALLS_FILE.write_text("".join(json.dumps(c, ensure_ascii=False) + "\n" for c in calls))
    return calls


# ── 2. grade ───────────────────────────────────────────────────────────────

from trader_watch.assets import ALIASES, STOCKS, asset_class, yf_symbol  # noqa: E402,F401  (re-exported)


def grade_call(call: dict, bars) -> dict | None:
    """Walk hourly bars from the call time. Stop-first when a bar hits both (conservative)."""
    start = datetime.fromisoformat(call["date"])
    window = bars[(bars.index >= start) & (bars.index <= start + MAX_HOLD)]
    if window.empty:
        return None
    entry = call.get("entry")
    if entry and call.get("entry_high"):
        entry = (entry + call["entry_high"]) / 2
    entry = entry or float(window["Open"].iloc[0])
    stop, targets, long = call.get("stop"), sorted(call.get("targets") or []), call["side"] == "long"
    implied = not stop or (long and stop >= entry) or (not long and stop <= entry)
    if implied:
        # Narrative traders rarely give stops; judge them against a volatility stop instead.
        atr = daily_range(bars, start)
        if not atr:
            return {**call, "graded_entry": entry, "outcome": "no_stop", "r": None}
        stop = entry - IMPLIED_STOP_ATR * atr if long else entry + IMPLIED_STOP_ATR * atr
    risk = abs(entry - stop)
    tp = (targets[0] if long else targets[-1]) if targets else None
    if tp and ((long and tp <= entry) or (not long and tp >= entry)):
        tp = None
    for ts, b in window.iterrows():
        hit_stop = b["Low"] <= stop if long else b["High"] >= stop
        hit_tp = tp and (b["High"] >= tp if long else b["Low"] <= tp)
        if hit_stop:
            return {**call, "graded_entry": entry, "outcome": "stop", "r": -1.0, "closed": ts.isoformat(),
                    "implied_stop": implied}
        if hit_tp:
            return {**call, "graded_entry": entry, "outcome": "target", "implied_stop": implied,
                    "r": round(abs(tp - entry) / risk, 2), "closed": ts.isoformat()}
    last = float(window["Close"].iloc[-1])
    r = (last - entry) / risk if long else (entry - last) / risk
    still_open = window.index[-1] < start + MAX_HOLD - timedelta(hours=2)
    return {**call, "graded_entry": entry, "outcome": "open" if still_open else "timeout",
            "r": round(max(-1.0, r), 2), "implied_stop": implied}


def daily_range(bars, before) -> float | None:
    """Average daily high-low over the 14 days before the call."""
    hist = bars[(bars.index < before) & (bars.index >= before - timedelta(days=14))]
    if hist.empty:
        return None
    daily = hist.resample("1D").agg({"High": "max", "Low": "min"}).dropna()
    return float((daily["High"] - daily["Low"]).mean()) if len(daily) >= 3 else None


def grade(calls: list[dict]) -> list[dict]:
    import yfinance as yf
    by_sym = defaultdict(list)
    for c in calls:
        if c.get("asset") and c.get("side") in ("long", "short") and c.get("date"):
            by_sym[yf_symbol(c["asset"])].append(c)
    graded = []
    for sym, cs in by_sym.items():
        try:
            bars = yf.Ticker(sym).history(period="730d", interval="1h")
            bars.index = bars.index.tz_convert("UTC")
        except Exception as e:
            log.warning("no prices for %s: %s", sym, e)
            bars = None
        for c in cs:
            g = grade_call(c, bars) if bars is not None and not bars.empty else None
            graded.append(g or {**c, "outcome": "no_prices", "r": None})
    GRADED_FILE.write_text("".join(json.dumps(g, ensure_ascii=False, default=str) + "\n" for g in graded))
    return graded


# ── 3. score ───────────────────────────────────────────────────────────────

def style_profile(closed: list[dict]) -> dict:
    classes = Counter(t.get("asset_class", "crypto") for t in closed)
    total = sum(classes.values()) or 1
    holds = [(datetime.fromisoformat(t["closed_at"]) - datetime.fromisoformat(t["opened_at"])).total_seconds() / 3600
             for t in closed if t.get("opened_at") and t.get("closed_at")]
    return {"mix": {k: v / total for k, v in classes.items()},
            "median_hold_h": statistics.median(holds) if holds else 24,
            "long_ratio": sum(t["side"] == "long" for t in closed) / (len(closed) or 1)}


HORIZON_HOURS = {"scalp": 6, "swing": 48, "position": 24 * 21}


def style_match(calls: list[dict], me: dict) -> float:
    if not calls:
        return 0.0
    mix = Counter(asset_class(c["asset"]) for c in calls)
    n = sum(mix.values())
    overlap = sum(min(me["mix"].get(k, 0), v / n) for k, v in mix.items())          # 0..1
    hold = statistics.median(HORIZON_HOURS.get(c.get("horizon"), 48) for c in calls)
    hold_sim = math.exp(-abs(math.log(hold / me["median_hold_h"])) / 2)            # 1 = same
    long_sim = 1 - abs(sum(c["side"] == "long" for c in calls) / len(calls) - me["long_ratio"])
    return round(0.5 * overlap + 0.3 * hold_sim + 0.2 * long_sim, 3)


def trader_stats(graded: list[dict], now: datetime) -> dict:
    rs = [g for g in graded if g.get("r") is not None]
    if not rs:
        return {"calls": len(graded), "graded": 0, "win": 0, "avg_r": 0, "expectancy": 0, "shrunk": 0,
                "no_stop_pct": 1.0}
    wts = [0.5 ** ((now - datetime.fromisoformat(g["date"])).days / RECENCY_HALF_LIFE_DAYS) for g in rs]
    exp_w = sum(w * g["r"] for w, g in zip(wts, rs)) / sum(wts)
    n = len(rs)
    return {"calls": len(graded), "graded": n,
            "win": round(sum(g["r"] > 0 for g in rs) / n, 3),
            "avg_r": round(statistics.mean(g["r"] for g in rs), 2),
            "expectancy": round(exp_w, 3),
            "shrunk": round(exp_w * n / (n + SHRINK_K), 3),
            "no_stop_pct": round(sum(g.get("outcome") == "no_stop" for g in graded) / len(graded), 2),
            "equity": [round(x, 2) for x in _cumsum([g["r"] for g in sorted(rs, key=lambda g: g["date"])])]}


def _cumsum(xs):
    total, out = 0.0, []
    for x in xs:
        total += x
        out.append(total)
    return out


def compute_weights(rows: list[dict]) -> list[dict]:
    """w = prior x (shrunk expectancy, floored) x style match; then the priority floor."""
    def factors(r):
        known = r.get("graded", MIN_GRADED) >= MIN_GRADED
        perf = max(0.02, r["shrunk"] + 0.15) if known else NEUTRAL_PERF
        match = max(0.05, r["match"]) if r.get("calls", MIN_GRADED) >= MIN_GRADED else NEUTRAL_MATCH
        return perf * match
    raw = [r["prior"] * factors(r) for r in rows]
    total = sum(raw)
    w = [x / total for x in raw]
    idx = next((i for i, r in enumerate(rows) if r["name"] == PRIORITY_TRADER), None)
    if idx is not None and w[idx] < PRIORITY_FLOOR:
        rest = 1 - w[idx]
        w = [PRIORITY_FLOOR if i == idx else x / rest * (1 - PRIORITY_FLOOR) for i, x in enumerate(w)]
    return [{**r, "weight": round(x, 3)} for r, x in zip(rows, w)]


def my_r(trade: dict, bars) -> float | None:
    """R for one of Taran's closed trades, on the traders' scale: risk = 2x daily range at entry."""
    opened = datetime.fromisoformat(trade["opened_at"].replace("Z", "+00:00"))
    atr = daily_range(bars, opened)
    if not atr:
        return None
    move = trade["exit"] - trade["entry"] if trade["side"] == "long" else trade["entry"] - trade["exit"]
    return round(move / (IMPLIED_STOP_ATR * atr), 2)


def grade_mine(closed: list[dict]) -> list[dict]:
    import yfinance as yf
    out, cache = [], {}
    for t in closed:
        if not (t.get("opened_at") and t.get("exit")):
            continue
        sym = yf_symbol(t["symbol"])
        if sym not in cache:
            try:
                bars = yf.Ticker(sym).history(period="730d", interval="1h")
                bars.index = bars.index.tz_convert("UTC")
                cache[sym] = bars if not bars.empty else None
            except Exception as e:   # one bad ticker must not drop the whole row
                log.warning("no prices for %s: %s", sym, e)
                cache[sym] = None
        r = my_r(t, cache[sym]) if cache[sym] is not None else None
        if r is not None:
            out.append({"trader": "You", "date": t["opened_at"].replace("Z", "+00:00"), "r": r,
                        "asset": t["symbol"], "side": t["side"]})
    return out


def score(graded: list[dict]) -> dict:
    snapshot = json.loads(SNAPSHOT_FILE.read_text())
    closed = snapshot["fund"]["closed_trades"]
    me = style_profile(closed)
    roster = json.loads(TRADERS_FILE.read_text())
    now = datetime.now(timezone.utc)
    by = defaultdict(list)
    for g in graded:
        by[g["trader"]].append(g)
    rows = [{"name": t["name"], "prior": t.get("weight", 1), **trader_stats(by[t["name"]], now),
             "match": style_match(by[t["name"]], me)} for t in roster]
    ranked = sorted(compute_weights(rows), key=lambda r: r["weight"], reverse=True)
    mine = grade_mine(closed)
    you = {"name": "You (Yubit)", **trader_stats(mine, now), "calls": len(closed), "match": 1.0}
    council = {"generated_at": now.isoformat(timespec="seconds"), "my_style": me, "traders": ranked, "me": you}
    COUNCIL_FILE.write_text(json.dumps(council, indent=1, ensure_ascii=False))
    return council


def format_board(council: dict) -> str:
    lines = ["🏆 COUNCIL RANKING (graded on real prices, last 120d)"]
    for i, r in enumerate(council["traders"], 1):
        lines.append(f"{i}. {r['name']}: weight {r['weight']:.0%} · {r['graded']} graded · "
                     f"win {r['win']:.0%} · exp {r['expectancy']:+.2f}R · style {r['match']:.0%}")
    return "\n".join(lines)


def sync_history() -> None:
    for name in ("history.jsonl", "posts.jsonl"):
        r = subprocess.run(["rsync", "-az", "-e", f"ssh -i {SSH_KEY}",
                            f"{ORACLE}:/home/ubuntu/agentic-os/data/trader_watch/{name}", f"{DATA_DIR}/"],
                           capture_output=True, text=True, timeout=180)
        if r.returncode != 0:
            raise RuntimeError(f"rsync {name} failed: {r.stderr.strip()}")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    step = sys.argv[1] if len(sys.argv) > 1 else "all"
    if step in ("all", "extract"):
        sync_history()
        extract()
    calls = [json.loads(l) for l in CALLS_FILE.read_text().splitlines() if l.strip()]
    if step in ("all", "extract", "grade"):
        grade(calls)
    graded = [json.loads(l) for l in GRADED_FILE.read_text().splitlines() if l.strip()]
    print(format_board(score(graded)))
